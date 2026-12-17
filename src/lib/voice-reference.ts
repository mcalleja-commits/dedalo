/**
 * Recorte de la muestra de voz para usarla como REFERENCIA de audio en vídeo (R2V).
 *
 * Seedance 2.5 admite como mucho ~30 s de audio de referencia SUMANDO todas las voces del plano
 * (OpenRouter lo rechaza: «audio total duration … must be less than or equal to 30.2», probado el
 * 15-12-2026 con tres muestras de ~18 s). Las muestras de Voice Design duran 9-20 s, así que cada
 * personaje guarda, además de su `sample_url` completa (la de la ficha, para escuchar), un recorte de
 * como mucho {@link MAX_REFERENCE_SECONDS} s en `voice.reference_url`: tres voces caben en 24 s.
 *
 * El corte se hace en el último silencio antes del máximo (para no partir una palabra) con un fundido
 * corto, y se sube a S3 junto a la muestra. `reference_source_url` recuerda de qué muestra salió: si el
 * usuario elige otra muestra, el recorte se rehace.
 *
 * Nunca rompe nada: si falta ffmpeg o falla la descarga/subida, devuelve la voz tal cual y el compilador
 * usa la muestra completa (como antes).
 */
import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile, readFile, rm, mkdir } from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import { buildAssetKey, putPublicObject } from "@/lib/storage";
import type { Character, CharacterVoice } from "@/lib/types";

const execFileAsync = promisify(execFile);

/** Duración máxima del recorte de referencia (decidido por el usuario el 15-12-2026). */
export const MAX_REFERENCE_SECONDS = 8;
/** No se corta antes de esto aunque haya un silencio (un recorte de 2 s no da timbre suficiente). */
const MIN_CUT_SECONDS = 4;

async function probeDuration(file: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    const d = parseFloat(stdout.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

/** Inicios de silencio (s) detectados por ffmpeg `silencedetect`. */
async function silenceStarts(file: string): Promise<number[]> {
  try {
    // silencedetect escribe en stderr; ffmpeg sale con 0 aunque `-f null`.
    const { stderr } = await execFileAsync("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=n=-35dB:d=0.2", "-f", "null", "-"]);
    return [...stderr.matchAll(/silence_start: ([0-9.]+)/g)].map((m) => parseFloat(m[1])).filter(Number.isFinite);
  } catch {
    return [];
  }
}

/** Punto de corte: el último silencio entre MIN y MAX; si no hay, MAX. Exportado para tests. */
export function chooseCutPoint(duration: number, silences: number[], max = MAX_REFERENCE_SECONDS, min = MIN_CUT_SECONDS): number {
  if (duration <= max) return duration;
  const inRange = silences.filter((s) => s >= min && s <= max);
  return inRange.length ? Math.max(...inRange) : max;
}

/**
 * Recorta un audio a ≤ {@link MAX_REFERENCE_SECONDS} s. Devuelve el MP3 recortado y su duración real.
 * Si el audio ya es corto, se devuelve tal cual (re-codificado no hace falta).
 */
export async function trimVoiceForReference(input: Buffer, maxSeconds: number = MAX_REFERENCE_SECONDS): Promise<{ buf: Buffer; duration: number }> {
  const dir = path.join(os.tmpdir(), `dedalo-voiceref-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  const src = path.join(dir, "in.audio");
  const out = path.join(dir, "out.mp3");
  try {
    await writeFile(src, input);
    const duration = await probeDuration(src);
    if (duration == null) throw new Error("no se pudo medir la muestra");
    if (duration <= maxSeconds) return { buf: input, duration };
    const cut = chooseCutPoint(duration, await silenceStarts(src), maxSeconds, Math.min(MIN_CUT_SECONDS, maxSeconds));
    const fade = Math.min(0.3, cut / 10);
    await execFileAsync("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error", "-i", src, "-t", cut.toFixed(3),
      "-af", `afade=t=out:st=${(cut - fade).toFixed(3)}:d=${fade.toFixed(3)}`,
      "-codec:a", "libmp3lame", "-q:a", "3", out,
    ]);
    const buf = await readFile(out);
    return { buf, duration: (await probeDuration(out)) ?? cut };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** ¿Tiene ya un recorte válido para su muestra actual? */
export function hasFreshReference(voice: CharacterVoice | null | undefined): boolean {
  return !!(voice?.sample_url && voice.reference_url && voice.reference_source_url === voice.sample_url);
}

/**
 * Crea (o rehace) el recorte de referencia a partir de un audio ya descargado y lo sube a S3. Devuelve
 * los campos a fusionar en `voice`. Lanza si algo falla: quien llama decide si es grave.
 */
export async function buildVoiceReference(
  seriesId: string,
  sampleUrl: string,
  sampleBuf: Buffer,
  maxSeconds: number = MAX_REFERENCE_SECONDS,
): Promise<Pick<CharacterVoice, "reference_url" | "reference_duration_secs" | "reference_source_url">> {
  const { buf, duration } = await trimVoiceForReference(sampleBuf, maxSeconds);
  const url =
    buf === sampleBuf
      ? sampleUrl // ya era corta: la propia muestra sirve de referencia
      : await putPublicObject(buildAssetKey(seriesId, "voices", `${randomUUID()}-ref.mp3`), buf, "audio/mpeg");
  return { reference_url: url, reference_duration_secs: Math.round(duration * 100) / 100, reference_source_url: sampleUrl };
}

/**
 * Máximo de segundos por voz para que las referencias de un plano quepan en el total del modelo
 * (`R2VRefRule.maxTotalSeconds`): MiniMax H3 y Wan 3.0 admiten 15 s SUMANDO todas, así que con tres
 * voces cada recorte debe quedarse en ~4,9 s. Sin límite total (o si caben), los 8 s de siempre.
 */
export function perVoiceReferenceSeconds(maxTotalSeconds: number | null | undefined, speakers: number): number {
  if (!maxTotalSeconds || speakers <= 0) return MAX_REFERENCE_SECONDS;
  // 0,1 s de margen por voz: el MP3 recortado puede durar unas centésimas más que el corte.
  const each = Math.floor((maxTotalSeconds / speakers) * 10) / 10 - 0.1;
  return Math.max(2, Math.min(MAX_REFERENCE_SECONDS, each));
}

/**
 * Asegura el recorte de referencia de un personaje (relleno perezoso para los que eligieron su voz antes
 * de existir el recorte). Descarga la muestra, la recorta, la sube y guarda la voz con `updateCharacter`
 * si se da. Nunca lanza: ante cualquier fallo devuelve el personaje sin cambios.
 *
 * `maxSeconds` (por defecto {@link MAX_REFERENCE_SECONDS}): si el modelo del plano pide recortes más
 * cortos (ver {@link perVoiceReferenceSeconds}) y el guardado no cabe, se hace uno más corto SOLO para
 * este envío (no se guarda en la ficha: el de 8 s sigue siendo el de todos los demás modelos).
 */
export async function ensureVoiceReference(
  seriesId: string,
  character: Character,
  updateCharacter?: (id: string, patch: Partial<Character>) => Promise<unknown>,
  maxSeconds: number = MAX_REFERENCE_SECONDS,
): Promise<Character> {
  const voice = character.voice;
  if (!voice?.sample_url) return character;
  const fresh = hasFreshReference(voice);
  const short = maxSeconds < MAX_REFERENCE_SECONDS;
  if (fresh && (!short || (voice.reference_duration_secs != null && voice.reference_duration_secs <= maxSeconds))) return character;
  try {
    const res = await fetch(voice.sample_url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!fresh) {
      // Primero el recorte estándar de la ficha (8 s), como siempre.
      const ref = await buildVoiceReference(seriesId, voice.sample_url, buf);
      const saved: Character = { ...character, voice: { ...voice, ...ref } };
      if (updateCharacter) await updateCharacter(character.id, { voice: saved.voice });
      if (!short || (ref.reference_duration_secs ?? Infinity) <= maxSeconds) return saved;
      character = saved;
    }
    const shortRef = await buildVoiceReference(seriesId, voice.sample_url, buf, maxSeconds);
    return { ...character, voice: { ...character.voice!, ...shortRef } };
  } catch (err) {
    console.error(`[voice-reference] no se pudo recortar la muestra de ${character.name}:`, err);
    return character;
  }
}
