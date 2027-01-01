/**
 * Recorte automático del arranque de una CONTINUACIÓN (31-12-2026, E2 de «Fuera de su tiempo»).
 *
 * Un clip "continue" se genera con el último fotograma del anterior, pero Muse (y otros modelos de referencias)
 * no arranca EXACTAMENTE ahí: lo toma como una referencia y suele «rebobinar» un poco. El clip 8 acababa con Jack
 * empezando a abrir los ojos y el 9 volvía a cerrarlos y los abría otra vez: el gesto se veía dos veces.
 *
 * Como hace el skill video-motion (`clip_desde`), el montaje busca en el primer tramo del clip siguiente el
 * fotograma que más se parece al último que se ve del anterior y empieza ahí. Comparación barata y local:
 * fotogramas en gris a 48×(alto proporcional), diferencia media absoluta. Nunca corta una frase: el recorte se
 * queda antes de la primera voz del clip.
 */
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const BIG = { maxBuffer: 64 * 1024 * 1024 };

/** Tramo del arranque donde se busca (s). */
export const CONTINUE_SEARCH_S = 2.0;
/** Fotogramas por segundo de la búsqueda. */
const FPS = 12;
const W = 48;
/** Recorte mínimo que merece la pena (s). */
const MIN_TRIM_S = 0.2;
/** El mejor fotograma tiene que parecerse claramente más que el primero (diferencia ≤ 85 % de la del primero). */
const GAIN = 0.85;

async function grayFrames(file: string, from: number, dur: number, h: number, last: boolean): Promise<Buffer[]> {
  const args = last
    ? ["-v", "error", "-sseof", "-0.25", "-i", file, "-frames:v", "1"]
    : ["-v", "error", "-ss", String(from), "-t", String(dur), "-i", file, "-vf", `fps=${FPS}`];
  const vf = `scale=${W}:${h}:flags=area,format=gray`;
  const withScale = last ? [...args, "-vf", vf] : [...args.slice(0, -1), `${args[args.length - 1]},${vf}`];
  const { stdout } = await execFileAsync("ffmpeg", [...withScale, "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"], { ...BIG, encoding: "buffer" as BufferEncoding });
  const buf = stdout as unknown as Buffer;
  const size = W * h;
  const out: Buffer[] = [];
  for (let o = 0; o + size <= buf.length; o += size) out.push(buf.subarray(o, o + size));
  return last ? out.slice(-1) : out;
}

/** Último fotograma visible de un clip recortado en `out` (en vez del último del fichero). */
async function frameAt(file: string, at: number, h: number): Promise<Buffer | null> {
  const { stdout } = await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-ss", String(Math.max(0, at)), "-i", file, "-frames:v", "1", "-vf", `scale=${W}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"],
    { ...BIG, encoding: "buffer" as BufferEncoding },
  );
  const buf = stdout as unknown as Buffer;
  return buf.length >= W * h ? buf.subarray(0, W * h) : null;
}

function mad(a: Buffer, b: Buffer): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/**
 * Segundos que hay que saltar al principio de `nextFile` para que case con el final de `prevFile` (visto hasta
 * `prevOut`), o 0 si el arranque ya casa. `maxTrim`: tope (p. ej. antes de la primera voz del clip).
 */
export async function continueTrimSeconds(
  prevFile: string,
  prevOut: number | null,
  nextFile: string,
  opts: { aspect: number; maxTrim?: number } ,
): Promise<{ trim: number; score0: number; best: number }> {
  const h = Math.max(16, Math.round(W / opts.aspect));
  const ref = prevOut != null ? await frameAt(prevFile, prevOut - 1 / 24, h) : (await grayFrames(prevFile, 0, 0, h, true))[0] ?? null;
  if (!ref) return { trim: 0, score0: 0, best: 0 };
  const limit = Math.min(CONTINUE_SEARCH_S, opts.maxTrim ?? CONTINUE_SEARCH_S);
  const frames = await grayFrames(nextFile, 0, limit + 1 / FPS, h, false);
  if (!frames.length) return { trim: 0, score0: 0, best: 0 };
  const scores = frames.map((f) => mad(ref, f));
  let bi = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] < scores[bi]) bi = i;
  const t = bi / FPS;
  const ok = t >= MIN_TRIM_S && t <= limit && scores[bi] <= scores[0] * GAIN;
  return { trim: ok ? Math.round(t * 100) / 100 : 0, score0: scores[0], best: scores[bi] };
}
