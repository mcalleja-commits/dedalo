/**
 * Medición del audio real de un clip con ffmpeg (sin red ni coste): si trae pista de audio y en qué
 * ventanas hay voz. La voz se detecta en la banda vocal (250-3500 Hz) con una envolvente RMS; también
 * entran efectos fuertes en esa banda, por eso solo se usa en los clips que tienen diálogo (ver
 * `voice-sync.ts`). Y la sonoridad integrada (LUFS) para igualar niveles en la mezcla.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import type { ClipAudioAnalysis } from "./voice-sync";

const execFileAsync = promisify(execFile);
const BUF = { maxBuffer: 64 * 1024 * 1024 };

/** Tramo de análisis de la envolvente (s). */
const FRAME_S = 0.1;

async function duration(file: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], BUF);
  return Number(stdout.trim()) || 0;
}

export async function hasAudioStream(file: string): Promise<boolean> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file],
    BUF,
  );
  return stdout.trim().length > 0;
}

/**
 * Ventanas con voz a partir de la envolvente RMS (dBFS por tramo de `frameS` s) en la banda vocal.
 * El umbral se adapta a cada clip: el mayor entre «suelo de ruido (percentil 20) + 8 dB» y «pico − 15
 * dB». Con un umbral fijo, el fondo de un clip (−40 dB) contaba como voz y el subtítulo de «¿Madre?»
 * duraba 6 s (E1, 22-12-2026). Se unen huecos < 0,3 s y se descartan ventanas < 0,15 s.
 */
export function speechFromEnvelope(levels: number[], frameS: number = FRAME_S): [number, number][] {
  const finite = levels.filter((v) => Number.isFinite(v) && v > -90).sort((a, b) => a - b);
  if (!finite.length) return [];
  const p20 = finite[Math.floor(finite.length * 0.2)];
  const peak = finite[finite.length - 1];
  const thr = Math.max(p20 + 8, peak - 15);
  const raw: [number, number][] = [];
  levels.forEach((v, i) => {
    if (!(v >= thr)) return;
    const s = i * frameS;
    const last = raw[raw.length - 1];
    if (last && s - last[1] < 0.3) last[1] = s + frameS;
    else raw.push([s, s + frameS]);
  });
  return raw
    .filter(([s, e]) => e - s >= 0.15)
    .map(([s, e]) => [Math.round(s * 1000) / 1000, Math.round(e * 1000) / 1000]);
}

export async function analyzeClipAudio(file: string): Promise<ClipAudioAnalysis> {
  if (!(await hasAudioStream(file))) return { has_audio: false, speech: [] };
  const dur = await duration(file);
  const sr = 16000;
  const { stderr } = await execFileAsync(
    "ffmpeg",
    [
      "-hide_banner", "-nostats", "-i", file, "-vn",
      "-af",
      `aresample=${sr},highpass=f=250,lowpass=f=3500,asetnsamples=n=${Math.round(sr * FRAME_S)},astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level`,
      "-f", "null", "-",
    ],
    BUF,
  );
  const levels = [...stderr.matchAll(/RMS_level=(-?[0-9.]+|-?inf)/g)].map((m) => (m[1].includes("inf") ? -120 : Number(m[1])));
  const speech = speechFromEnvelope(levels).map(([s, e]) => [s, Math.min(e, dur)] as [number, number]);
  return { has_audio: true, speech };
}

/** Sonoridad integrada (LUFS) de un fichero de audio; null si no se puede medir (silencio). */
export async function measureLufs(file: string): Promise<number | null> {
  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "loudnorm=print_format=json", "-f", "null", "-"],
      BUF,
    );
    const json = stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1);
    const v = Number(JSON.parse(json).input_i);
    return Number.isFinite(v) && v > -70 ? v : null;
  } catch {
    return null;
  }
}

/**
 * Ganancia (dB) para llevar un stem a `target` LUFS, acotada para no subir ruido: como mucho +12 dB
 * de subida y -20 dB de bajada. Sin medida (silencio) → 0.
 */
export function gainToTarget(measured: number | null, target: number): number {
  if (measured === null) return 0;
  return Math.max(-20, Math.min(12, target - measured));
}

/**
 * Impactos visibles de un clip (s dentro del clip): subidas bruscas de brillo medio entre fotogramas,
 * que es lo que deja un golpe con chispas, un fogonazo o un relámpago. En el plano 1 del E1 marca los
 * dos martillazos (0,29 y 0,88 s). Pura: recibe el brillo medio (0-255) por fotograma y los fps.
 * Umbral: subida de al menos 2,5 y por encima de media + 3σ de las subidas; separación mínima 0,35 s.
 */
export function impactsFromLuma(luma: number[], fps: number, max = 6): number[] {
  if (luma.length < 3 || !(fps > 0)) return [];
  const d = luma.map((v, i) => (i === 0 ? 0 : v - luma[i - 1]));
  const ups = d.filter((x) => x > 0);
  const mean = ups.reduce((a, b) => a + b, 0) / Math.max(1, ups.length);
  const sd = Math.sqrt(ups.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, ups.length));
  const thr = Math.max(2.5, mean + 3 * sd);
  // Subida acumulada en 3 fotogramas (un destello tarda 2-3 en llegar a su máximo).
  const rise = luma.map((v, i) => v - Math.min(...luma.slice(Math.max(0, i - 3), i + 1)));
  const cands = rise
    .map((r, i) => ({ t: i / fps, r, i }))
    .filter((c) => c.r >= thr && (c.i === 0 || d[c.i] > 0) && (c.i + 1 >= luma.length || rise[c.i + 1] <= c.r));
  const out: number[] = [];
  for (const c of cands.sort((a, b) => b.r - a.r)) {
    // Momento del impacto = el fotograma del salto más brusco dentro de la subida (cuando aparecen las
    // chispas); el brillo sube un poco antes por el movimiento y no marca el golpe.
    let j = c.i;
    for (let k = Math.max(1, c.i - 3); k <= c.i; k++) if (d[k] > d[j]) j = k;
    const t = Math.round((j / fps) * 100) / 100;
    if (out.every((o) => Math.abs(o - t) >= 0.35)) out.push(t);
    if (out.length >= max) break;
  }
  return out.sort((a, b) => a - b);
}

/** Impactos visibles de un clip de vídeo (ver `impactsFromLuma`). */
export async function detectImpacts(file: string): Promise<number[]> {
  const { stdout: fpsOut } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "csv=p=0", file],
    BUF,
  );
  const [n, dd] = fpsOut.trim().split("/").map(Number);
  const fps = dd ? n / dd : n || 24;
  const { stderr } = await execFileAsync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-f", "null", "-"],
    BUF,
  );
  const luma = [...stderr.matchAll(/YAVG=([0-9.]+)/g)].map((m) => Number(m[1]));
  return impactsFromLuma(luma, fps);
}
