#!/usr/bin/env node
/**
 * Regenera las previews de las 28 voces del catálogo de xAI TTS para UN idioma y recalcula su
 * análisis acústico (`scripts/voices/xai-<lang>-analysis.json`, mismo formato que
 * `xai-es-ES-analysis.json`, que alimenta `src/lib/voices-xai.ts`).
 *
 * 💰 COSTE REAL: TTS de xAI a $15 por 1M de caracteres. Con el texto fijo de este script (~150
 * caracteres) y 28 voces, una pasada completa cuesta ≈ 0,065 $ por idioma. NO es gratis.
 *
 * ⚠️ NO EJECUTAR sin autorización explícita del usuario para ESE idioma en concreto: llama a la API
 * real de xAI (gasto real) las 28 veces. Esta tarea (ver AGENTS.md / el encargo) prohíbe ejecutarlo.
 *
 * Qué hace:
 *   1. `GET https://api.x.ai/v1/tts/voices` — catálogo real (voice_id, name, gender), sin coste.
 *   2. Por cada voz: `POST https://api.x.ai/v1/tts` con `{text, voice_id, language}` → bytes MP3
 *      crudos (no JSON), guardados en `public/voices/xai/<lang>/<voice_id>.mp3`.
 *   3. Decodifica cada MP3 con ffmpeg a PCM f32le mono 16 kHz y mide su F0 por autocorrelación
 *      (60-400 Hz, ventanas de 40 ms, salto de 20 ms, voz detectada con correlación normalizada
 *      ≥ 0.45) para sacar `f0_median`, `f0_range` (p90-p10), `duration_s` y `energy` (RMS).
 *   4. Escribe `scripts/voices/xai-<lang>-analysis.json` (mismo formato que el de es-ES).
 *
 * Requisitos: `XAI_API_KEY` en `.env.local` (nunca se imprime), `ffmpeg` en el PATH.
 *
 * Uso (idempotente: puedes repetirlo si se corta a mitad, pero cada voz ya hecha se SALTA salvo
 * --force, así que repetirlo sin --force no vuelve a cobrar lo ya hecho):
 *   node --env-file=.env.local scripts/voices/xai-previews.mjs es-MX
 *   node --env-file=.env.local scripts/voices/xai-previews.mjs es-MX --force
 *   node --env-file=.env.local scripts/voices/xai-previews.mjs es-MX --yes   (confirma el gasto; sin esto, solo simula)
 */
import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");

const PRICE_PER_1M_CHARS_USD = 15;
// Mismo texto para las 28 voces (que la comparación de `duration_s` entre voces sea justa).
const SAMPLE_TEXT =
  "Hola, esta es una muestra de mi voz para que puedas escuchar cómo sueno, con mi tono y mi forma " +
  "particular de hablar en esta historia, tranquilo y cercano.";

const args = Object.fromEntries(
  process.argv.filter((a) => a.startsWith("--")).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);
const LANGUAGE = process.argv.slice(2).find((a) => !a.startsWith("--"));
const RUN = args.yes === true;
const FORCE = args.force === true;

if (!LANGUAGE) {
  console.error("Uso: node --env-file=.env.local scripts/voices/xai-previews.mjs <idioma, p. ej. es-MX> [--yes] [--force]");
  process.exit(1);
}

const OUT_DIR = path.join(ROOT, "public", "voices", "xai", LANGUAGE);
const ANALYSIS_PATH = path.join(ROOT, "scripts", "voices", `xai-${LANGUAGE}-analysis.json`);

// ── catálogo real de voces (sin coste) ──────────────────────────────────────────────────────────
async function fetchVoiceCatalog() {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("Falta XAI_API_KEY en .env.local");
  const res = await fetch("https://api.x.ai/v1/tts/voices", { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`xAI (${res.status}) al listar voces: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const voices = Array.isArray(data) ? data : (data.voices ?? data.data ?? []);
  if (!voices.length) throw new Error("xAI no devolvió ninguna voz");
  return voices.map((v) => ({ voice_id: v.voice_id ?? v.id, gender: v.gender ?? "unknown" }));
}

// ── TTS real (💰) ────────────────────────────────────────────────────────────────────────────────
async function synthesize(voiceId) {
  const apiKey = process.env.XAI_API_KEY;
  const res = await fetch("https://api.x.ai/v1/tts", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text: SAMPLE_TEXT, voice_id: voiceId, language: LANGUAGE }),
  });
  if (!res.ok) throw new Error(`xAI (${res.status}) TTS de "${voiceId}": ${(await res.text()).slice(0, 300)}`);
  return Buffer.from(await res.arrayBuffer()); // MP3 crudo, no JSON (ver doc-comment).
}

// ── análisis acústico (ffmpeg + autocorrelación F0) ────────────────────────────────────────────
const SAMPLE_RATE = 16000;
const FRAME_SIZE = Math.round(SAMPLE_RATE * 0.04); // 40 ms
const HOP_SIZE = Math.round(SAMPLE_RATE * 0.02); // 20 ms
const MIN_HZ = 60;
const MAX_HZ = 400;
const VOICED_THRESHOLD = 0.45;

async function decodeToPcm(mp3Path) {
  const { stdout } = await execFileAsync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-i", mp3Path, "-f", "f32le", "-ar", String(SAMPLE_RATE), "-ac", "1", "pipe:1"],
    { encoding: "buffer", maxBuffer: 1024 * 1024 * 64 },
  );
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4);
}

/** F0 de una ventana por autocorrelación normalizada; `null` si no hay voz clara (pico < umbral). */
function frameF0(frame) {
  const minLag = Math.floor(SAMPLE_RATE / MAX_HZ);
  const maxLag = Math.ceil(SAMPLE_RATE / MIN_HZ);
  let energy = 0;
  for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
  if (energy <= 1e-9) return null;

  let bestLag = -1;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag && lag < frame.length; lag++) {
    let sum = 0;
    for (let i = 0; i < frame.length - lag; i++) sum += frame[i] * frame[i + lag];
    const normalized = sum / energy;
    if (normalized > bestCorr) {
      bestCorr = normalized;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || bestCorr < VOICED_THRESHOLD) return null;
  return SAMPLE_RATE / bestLag;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function analyzePcm(samples) {
  const f0s = [];
  for (let start = 0; start + FRAME_SIZE <= samples.length; start += HOP_SIZE) {
    const f0 = frameF0(samples.subarray(start, start + FRAME_SIZE));
    if (f0 != null) f0s.push(f0);
  }
  if (!f0s.length) throw new Error("ninguna ventana con voz detectada (umbral de autocorrelación no alcanzado)");
  f0s.sort((a, b) => a - b);
  const median = percentile(f0s, 50);
  const p10 = percentile(f0s, 10);
  const p90 = percentile(f0s, 90);

  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
  const rms = Math.sqrt(sumSq / samples.length);

  return {
    f0_median: Math.round(median),
    f0_range: Math.round(p90 - p10),
    duration_s: Math.round((samples.length / SAMPLE_RATE) * 100) / 100,
    energy: Math.round(rms * 1000) / 1000,
  };
}

// ── principal ───────────────────────────────────────────────────────────────────────────────────
async function main() {
  const catalog = await fetchVoiceCatalog();
  const costUsd = (catalog.length * SAMPLE_TEXT.length * PRICE_PER_1M_CHARS_USD) / 1_000_000;
  console.log(`Catálogo de xAI: ${catalog.length} voces. Idioma: ${LANGUAGE}. Coste estimado: ~$${costUsd.toFixed(4)} (TTS real).`);

  if (!RUN) {
    console.log("SIMULACRO: no se ha llamado a xAI. Añade --yes para generar de verdad (gasta dinero real).");
    return;
  }

  await mkdir(OUT_DIR, { recursive: true });
  const previous = existsSync(ANALYSIS_PATH) ? JSON.parse(await readFile(ANALYSIS_PATH, "utf8")) : [];
  const byId = new Map(previous.map((e) => [e.voice_id, e]));

  for (const { voice_id, gender } of catalog) {
    const mp3Path = path.join(OUT_DIR, `${voice_id}.mp3`);
    try {
      if (FORCE || !existsSync(mp3Path)) {
        const audio = await synthesize(voice_id);
        await writeFile(mp3Path, audio);
      }
      const pcm = await decodeToPcm(mp3Path);
      const metrics = analyzePcm(pcm);
      byId.set(voice_id, { voice_id, gender, ...metrics });
      console.log(`✓ ${voice_id} (${gender}) → f0_median=${metrics.f0_median}Hz f0_range=${metrics.f0_range}Hz duration=${metrics.duration_s}s energy=${metrics.energy}`);
    } catch (err) {
      console.error(`✗ ${voice_id}: ${err.message}`);
    }
  }

  // Mismo orden que el catálogo real de xAI, no el de inserción del Map.
  const result = catalog.map((v) => byId.get(v.voice_id)).filter(Boolean);
  await writeFile(ANALYSIS_PATH, JSON.stringify(result, null, 1) + "\n");
  console.log(`\nAnálisis guardado en ${path.relative(ROOT, ANALYSIS_PATH)} (${result.length}/${catalog.length} voces).`);
  console.log("Copia estos valores a mano en RAW_ANALYSIS de src/lib/voices-xai.ts si quieres que el catálogo estático los recoja.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
