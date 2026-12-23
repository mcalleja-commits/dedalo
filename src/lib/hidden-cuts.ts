/**
 * Detector GRATUITO de cortes escondidos en un clip (sin IA): FFmpeg `scdet` da, fotograma a
 * fotograma, cuánto cambia la imagen respecto al anterior. En una toma continua ese valor se mueve en
 * décimas; un corte que el modelo mete por su cuenta (y recompone el plano) da un pico aislado muy por
 * encima. Caso real: clip 1 de «Puño de Tormenta» E1 (Muse, 14 s, 23-12-2026): base ~0,05-0,15 y un
 * pico de 4,7 a los 8,83 s, donde la roca partida volvía a estar entera. El `scdet` normal (umbral 10)
 * no lo ve porque el encuadre es casi el mismo: por eso se mide el pico RELATIVO a sus vecinos. Un
 * destello o un golpe también da un pico, pero con los fotogramas de al lado moviéndose (el puñetazo
 * del mismo clip: 3,6 con vecinos de hasta 0,92); en el corte, antes y después están quietos (≤ 0,14).
 *
 * Nunca rompe el job: cualquier fallo devuelve `null` (sin comprobar).
 */
import { exec } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, readFile, rm } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

const execAsync = promisify(exec);

export interface SceneScore {
  t: number;
  score: number;
}

/** Pico absoluto mínimo (escala de `scdet`, 0-100) y cuántas veces el mayor de sus vecinos. */
export const CUT_MIN_SCORE = 2.5;
export const CUT_MIN_RATIO = 8;
/** Fotogramas vecinos a cada lado y márgenes del principio y el final (s) que no cuentan. */
const NEIGHBORS = 2;
const EDGE_S = 0.2;

/** Segundos donde hay un salto aislado (posible corte). Pura: la prueban los tests. */
export function findHiddenCuts(scores: SceneScore[]): number[] {
  if (scores.length < 10) return [];
  const end = scores[scores.length - 1].t;
  const cuts: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    const { t, score } = scores[i];
    if (t < EDGE_S || t > end - EDGE_S || score < CUT_MIN_SCORE) continue;
    const around = [...scores.slice(Math.max(0, i - NEIGHBORS), i), ...scores.slice(i + 1, i + 1 + NEIGHBORS)].map((s) => s.score);
    const base = Math.max(...around, 0.02); // suelo: un clip casi quieto no dispara por ruido.
    if (score / base >= CUT_MIN_RATIO && !cuts.some((c) => Math.abs(c - t) < 0.5)) cuts.push(Math.round(t * 100) / 100);
  }
  return cuts;
}

/** Lee el fichero de `metadata=mode=print` de FFmpeg con `lavfi.scd.score`. */
export function parseSceneScores(text: string): SceneScore[] {
  const out: SceneScore[] = [];
  let t: number | null = null;
  for (const line of text.split("\n")) {
    const mt = /pts_time:([0-9.]+)/.exec(line);
    if (mt) t = Number(mt[1]);
    const ms = /lavfi\.scd\.score=([0-9.]+)/.exec(line);
    if (ms && t != null) out.push({ t, score: Number(ms[1]) });
  }
  return out;
}

/** Descarga el clip y devuelve los segundos con posible corte ([] = toma continua; null = sin comprobar). */
export async function detectHiddenCuts(clipUrl: string): Promise<number[] | null> {
  if (!clipUrl) return null;
  const tmpDir = path.join(process.cwd(), ".tmp", `cuts-${Date.now()}-${randomUUID()}`);
  await mkdir(tmpDir, { recursive: true });
  const inputPath = path.join(tmpDir, "clip.mp4");
  const scoresPath = path.join(tmpDir, "scores.txt");
  try {
    const res = await fetch(clipUrl);
    if (!res.ok) throw new Error(`descarga del clip devolvió ${res.status}`);
    await writeFile(inputPath, Buffer.from(await res.arrayBuffer()));
    await execAsync(
      `ffmpeg -nostdin -v error -i "${inputPath}" -an -vf "scdet=threshold=100:sc_pass=0,metadata=mode=print:file=${scoresPath}" -f null -`,
      { timeout: 120_000 },
    );
    return findHiddenCuts(parseSceneScores(await readFile(scoresPath, "utf8")));
  } catch (e) {
    console.error(`[hidden-cuts] No se pudo analizar ${clipUrl}:`, e);
    return null;
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
