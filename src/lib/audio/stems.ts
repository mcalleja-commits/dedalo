/**
 * Separación del audio de cada clip en VOZ y FONDO (ver `docs/doblaje-y-voces.md`), una vez por clip:
 *
 * 1. El audio del clip se sube a nuestro S3 y la voz se aísla con ElevenLabs Audio Isolation (Wiro, por
 *    Vulcano: misma ruta que XTTS-v2, `model/TextToVideo` + `router_model` + `reference_audios`). 0,02 $
 *    por clip (medido el 24-12-2026).
 * 2. La voz aislada se copia a nuestro S3 (la URL del proveedor caduca).
 * 3. En local (gratis, < 1 s por clip): tramos con habla medidos en la voz aislada → subtítulos exactos
 *    del original; fondo sin voz y golpes bajo la voz → doblajes (`separate.ts`).
 *
 * Todo queda en `shot.audio_stems`; vale mientras el clip sea el mismo (`clip_url`).
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { readFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import type { AudioStems, Shot, ProductionSettings } from "@/lib/types";
import { VULCANO_URL, withVulcanoConfig } from "@/lib/providers/vulcano";
import { buildAssetKey, putPublicObject } from "@/lib/storage";
import { decodePcm, separateBackground, writeWav } from "./separate";

const execFileAsync = promisify(execFile);
const BIG = { maxBuffer: 256 * 1024 * 1024 };

export const VOICE_ISOLATION_MODEL = "elevenlabs/audio-isolation";
/** Coste medido por clip (≤ 12 s) el 24-12-2026. */
export const VOICE_ISOLATION_COST_USD = 0.02;
/** Espera máxima del aislamiento (la prueba tardó ~10-20 s por clip). */
const ISOLATION_TIMEOUT_MS = 4 * 60 * 1000;

/** ¿Está activada la separación en la serie? Por defecto sí. */
export function voiceStemsOn(ps: ProductionSettings | null | undefined): boolean {
  return ps?.voice_stems !== "off";
}

/** ¿La separación guardada es del clip actual del plano? */
export function stemsValid(shot: Pick<Shot, "clip_video_url" | "audio_stems">): boolean {
  return !!shot.clip_video_url && shot.audio_stems?.clip_url === shot.clip_video_url && !!shot.audio_stems.voice_url;
}

async function callVulcano(route: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!VULCANO_URL) throw new Error("Vulcano no configurado");
  const res = await fetch(`${VULCANO_URL}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(withVulcanoConfig(body)),
  });
  const text = await res.text();
  const brace = text.indexOf("{");
  if (brace < 0) throw new Error(`Vulcano devolvió una respuesta no-JSON (${res.status})`);
  const d = JSON.parse(text.slice(brace)) as { success?: boolean; error?: unknown; result?: Record<string, unknown> };
  if (d.success === false || d.error) throw new Error("Vulcano no pudo: " + JSON.stringify(d.result?.errors ?? d.error ?? d).slice(0, 300));
  return d.result ?? {};
}

/** Aísla la voz de un audio (URL https). Devuelve la URL TEMPORAL del proveedor y el coste real. */
export async function isolateVoice(audioUrl: string): Promise<{ url: string; cost: number }> {
  const start = await callVulcano("model/TextToVideo", {
    config: { provider: "wiroai", model: "wiroai_dynamic" },
    asynchronous_method: true,
    router_model: VOICE_ISOLATION_MODEL,
    model: VOICE_ISOLATION_MODEL,
    prompt: "isolate voice",
    reference_audios: [audioUrl],
  });
  const id = (start.async_job_struct as { id?: unknown } | undefined)?.id;
  if (!id) throw new Error("El aislamiento de voz no devolvió id de tarea");
  const t0 = Date.now();
  while (Date.now() - t0 < ISOLATION_TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, 4000));
    const r = await callVulcano("tool/get_async_response", { result: { async_job_struct: { id } } });
    if (r.status === "error") throw new Error(`Aislamiento de voz: ${String(r.reason ?? r.detail ?? "error")}`);
    const content = r.content;
    const url = typeof content === "string" && content.startsWith("http") ? content : null;
    if (url) {
      const usage = r.usage as { total_cost?: number } | undefined;
      return { url, cost: typeof usage?.total_cost === "number" ? usage.total_cost : VOICE_ISOLATION_COST_USD };
    }
  }
  throw new Error("El aislamiento de voz no terminó a tiempo");
}

async function download(url: string, dest: string): Promise<void> {
  await execFileAsync("curl", ["-fsSL", "--retry", "4", "--retry-all-errors", "--retry-delay", "3", "--connect-timeout", "20", "-o", dest, url], BIG);
}

async function toMp3(src: string, dest: string, channels: 1 | 2): Promise<void> {
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", src, "-vn", "-ac", String(channels), "-ar", "44100", "-b:a", "192k", dest], BIG);
}

/**
 * Separa el audio del clip actual del plano (si no lo está ya) y devuelve la separación. `clipFile`: el
 * clip ya descargado, si lo hay. Lanza si algo falla: el llamador decide (el render sigue sin separación,
 * con aviso).
 */
export async function ensureClipStems(
  shot: Shot,
  seriesId: string,
  opts: { workDir: string; clipFile?: string | null; updateShot: (id: string, patch: Partial<Shot>) => Promise<unknown> },
): Promise<{ stems: AudioStems; costUsd: number }> {
  if (stemsValid(shot)) return { stems: shot.audio_stems!, costUsd: 0 };
  if (!shot.clip_video_url) throw new Error("el plano no tiene clip");
  const dir = path.join(opts.workDir, `stems_${shot.id}`);
  await mkdir(dir, { recursive: true });
  const clip = opts.clipFile && existsSync(opts.clipFile) ? opts.clipFile : path.join(dir, "clip.mp4");
  if (clip !== opts.clipFile) await download(shot.clip_video_url, clip);

  const stamp = Date.now();
  const origWav = path.join(dir, "orig.wav");
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", clip, "-vn", "-ac", "2", "-ar", "44100", "-acodec", "pcm_s16le", origWav], BIG);
  const origMp3 = path.join(dir, "orig.mp3");
  await toMp3(origWav, origMp3, 2);
  const origUrl = await putPublicObject(buildAssetKey(seriesId, "voices", `stems-${shot.id}-${stamp}-mix.mp3`), await readFile(origMp3), "audio/mpeg");

  const iso = await isolateVoice(origUrl);
  const voiceTmp = path.join(dir, "voice-src.mp3");
  await download(iso.url, voiceTmp);
  const voiceMp3 = path.join(dir, "voice.mp3");
  await toMp3(voiceTmp, voiceMp3, 1);
  const voiceUrl = await putPublicObject(buildAssetKey(seriesId, "voices", `stems-${shot.id}-${stamp}-voice.mp3`), await readFile(voiceMp3), "audio/mpeg");

  const mix = await decodePcm(origWav, 2);
  const [voice] = await decodePcm(voiceMp3, 1);
  const sep = separateBackground(mix, voice);
  const bgWav = path.join(dir, "background.wav");
  await writeWav(bgWav, sep.background);
  const bgMp3 = path.join(dir, "background.mp3");
  await toMp3(bgWav, bgMp3, 2);
  const bgUrl = await putPublicObject(buildAssetKey(seriesId, "voices", `stems-${shot.id}-${stamp}-background.mp3`), await readFile(bgMp3), "audio/mpeg");

  const stems: AudioStems = {
    clip_url: shot.clip_video_url,
    voice_url: voiceUrl,
    speech: sep.speechWindows,
    background_url: bgUrl,
    under_voice_events: sep.events,
    cost_usd: iso.cost,
    built_at: new Date().toISOString(),
  };
  await opts.updateShot(shot.id, { audio_stems: stems });
  return { stems, costUsd: iso.cost };
}

/**
 * Separa los clips con diálogo que lo necesiten (3 a la vez). Devuelve los planos con su separación al día,
 * el coste y avisos (un clip que falle sigue sin separación: su subtítulo se mide como antes).
 */
export async function ensureStemsForShots(
  shots: Shot[],
  seriesId: string,
  opts: { workDir: string; needs: (s: Shot) => boolean; updateShot: (id: string, patch: Partial<Shot>) => Promise<unknown> },
): Promise<{ shots: Shot[]; costUsd: number; warnings: string[]; separated: number }> {
  const out = shots.slice();
  const warnings: string[] = [];
  let costUsd = 0;
  let separated = 0;
  const todo = out.map((s, i) => ({ s, i })).filter(({ s }) => s.clip_video_url && opts.needs(s) && !stemsValid(s));
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { s, i } = todo[next++];
      try {
        const r = await ensureClipStems(s, seriesId, { workDir: opts.workDir, updateShot: opts.updateShot });
        out[i] = { ...s, audio_stems: r.stems };
        costUsd += r.costUsd;
        separated++;
      } catch (e) {
        warnings.push(`Plano ${s.order_index + 1}: no se pudo separar la voz (${String((e as Error).message ?? e).slice(0, 100)}); sus subtítulos se miden sobre el audio mezclado.`);
      }
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
  return { shots: out, costUsd, warnings, separated };
}

/** Coste de separar los planos que aún no lo están (para avisar antes de montar). */
export function stemsCostFor(shots: Shot[], needs: (s: Shot) => boolean): { clips: number; costUsd: number } {
  const clips = shots.filter((s) => s.clip_video_url && needs(s) && !stemsValid(s)).length;
  return { clips, costUsd: Math.round(clips * VOICE_ISOLATION_COST_USD * 1000) / 1000 };
}
