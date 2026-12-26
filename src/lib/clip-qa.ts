/**
 * Revisión de rodaje: QA del clip GENERADO frente al guion del plano (departamento «Revisión de rodaje»
 * del estudio cinematográfico). Extrae fotogramas, detecta defectos de movimiento (port del script Python
 * de video-motion) y compara el resultado con el guion mediante un modelo de visión.
 *
 * El flujo:
 * 1. Extrae fotogramas del clip (inicio, cada tramo de la timeline, final) con ffmpeg.
 * 2. Detecta defectos de movimiento (congelaciones, saltos, parpadeos) con métricas de diferencia entre
 *    fotogramas consecutivos (ffmpeg + signalstats).
 * 3. Revisa el clip con un modelo de visión: fotogramas + guion del plano → hallazgos.
 * 4. Devuelve TakeReview: "ok" (todo bien), "retake" (hay que regenerar) o "accept_with_notes" (aceptable
 *    con advertencias). Al 3.º intento fallido, diagnóstico y decisión del usuario.
 *
 * Ver docs/estudio-cinematografico.md, skills/micro-series/references/18-revision-de-rodaje.md,
 * ~/.claude/plugins/.../skills/video-motion/scripts/detectar-defectos-movimiento.py.
 */
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawn } from "child_process";
import type { TakeReview, TakeFinding, Shot, DialogueLine, SeriesGraph, ProductionSettings } from "@/lib/types";
import { runOneShot, type OneShotBlock } from "@/lib/director/llm";
import { previousShotInNode } from "@/lib/continuity-check";
import { alignLineTimings } from "@/lib/r2v/compiler";
import { characterLookSheet, characterRefImage, shotLooksFor } from "@/lib/production";
import { sceneSetupFor, stateChecklist, storyboardActive, type ChecklistItem } from "@/lib/storyboard/state";

/**
 * Extrae fotogramas del clip en los momentos clave: inicio (0 s), cada punto de entrada de un tramo de la
 * timeline y el final. Los guarda en un directorio temporal y devuelve las rutas.
 */
export async function extractKeyFrames(clipUrl: string, beats: { from: number; to: number; action: string }[] | null | undefined, durationSeconds: number): Promise<{ at_seconds: number; path: string }[]> {
  const tmpDir = join(tmpdir(), `dedalo-qa-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(tmpDir, { recursive: true });

  const times = [0];
  if (beats?.length) {
    for (const b of beats) {
      if (b.from > 0.1 && !times.includes(b.from)) times.push(b.from);
    }
  }
  if (durationSeconds > 0.5 && !times.includes(durationSeconds - 0.1)) {
    times.push(durationSeconds - 0.1);
  }

  const frames: { at_seconds: number; path: string }[] = [];
  for (const t of times) {
    const path = join(tmpDir, `frame_${t.toFixed(1).replace(".", "_")}.jpg`);
    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn("ffmpeg", [
          "-v", "error",
          "-ss", String(t),
          "-i", clipUrl,
          "-frames:v", "1",
          "-q:v", "2",
          path,
        ]);
        proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
        proc.on("error", reject);
      });
      frames.push({ at_seconds: t, path });
    } catch {
      // Si falla un fotograma (p. ej. tiempo fuera del clip), sigue con los demás.
    }
  }
  return frames;
}

/**
 * Detecta defectos temporales de movimiento que una hoja de fotogramas no enseña (port de
 * detectar-defectos-movimiento.py): saltos aislados, saltos periódicos (costuras del generador) y tramos
 * congelados. Devuelve hallazgos con el segundo exacto. No bloquea: devuelve array vacío si falla.
 */
/**
 * Nivel (dB RMS) de la banda de voz (250-3400 Hz) en los últimos `seconds` del clip, o null si no se pudo
 * medir (sin pista de audio, ffmpeg falla).
 */
export async function voiceBandLevelAtEnd(clipUrl: string, seconds = 0.4): Promise<number | null> {
  const w = await voiceBandWindowsAtEnd(clipUrl, seconds);
  return w ? Math.max(...w) : null;
}

/** Nivel (dB RMS) en la banda de voz de cada ventana de 50 ms de las últimas `seconds` s. null si falla. */
export async function voiceBandWindowsAtEnd(clipUrl: string, seconds = 0.4): Promise<number[] | null> {
  // El MÁXIMO de ventanas de 50 ms, no la media del tramo: una palabra que empieza en las últimas
  // décimas (el «vie…» de un «viene» cortado) dura 0,15 s y la media de 0,35 s la escondía.
  return new Promise((resolve) => {
    let stderr = "";
    const proc = spawn("ffmpeg", [
      "-hide_banner", "-nostats",
      "-sseof", `-${seconds}`,
      "-i", clipUrl,
      "-vn",
      "-af",
      "aresample=16000,highpass=f=250,lowpass=f=3400,asetnsamples=n=800:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,ametadata=print:key=lavfi.astats.Overall.RMS_level",
      "-f", "null", "-",
    ]);
    proc.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    proc.on("close", () => {
      const vals = [...stderr.matchAll(/lavfi\.astats\.Overall\.RMS_level=(-?[0-9.]+|-inf)/g)].map((m) => (m[1] === "-inf" ? -120 : parseFloat(m[1])));
      if (!vals.length) return resolve(null);
      resolve(vals);
    });
    proc.on("error", () => resolve(null));
  });
}

/**
 * Por encima de esto, en alguna ventana de 50 ms de las últimas 0,4 s suena algo en la banda de voz (dB RMS).
 * Calibrado con el E1 de «El arca de los creadores» (24-12-2026): las frases cortadas acababan entre −12 y
 * −28 dB (el «vie…» de 0,15 s del plano 11, −27,9); los clips con frases que terminan en silencio, lluvia o
 * zumbido, por debajo de −34 dB.
 */
export const SPEECH_AT_END_DB = -31;

/**
 * La voz sube y baja: en las frases cortadas, las ventanas de 50 ms del final varían 14 dB o más; un zumbido
 * continuo (el del guante encendido, −31/−34 dB) apenas 3 dB. Por debajo de esta variación y de
 * SPEECH_LOUD_DB no se toma como voz.
 */
export const SPEECH_RANGE_DB = 6;
export const SPEECH_LOUD_DB = -22;

/**
 * Comprobación FIJA (gratis, sin IA): la voz sigue sonando en el último instante del clip, así que la
 * última frase se corta. Solo en clips con frases que se dicen DENTRO del clip (la narración que va en el
 * montaje no cuenta).
 */
export async function detectSpeechCutAtEnd(clipUrl: string, lines: DialogueLine[], graph: SeriesGraph, durationSeconds: number): Promise<TakeFinding | null> {
  const narrationInClip = graph.series.production_settings?.narration_mode === "clip";
  const spoken = lines.filter((l) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    const narration = l.kind === "narration" || c?.kind === "narrator";
    return l.text.trim() && (narrationInClip || !narration);
  });
  if (!spoken.length) return null;
  const windows = await voiceBandWindowsAtEnd(clipUrl);
  if (!windows) return null;
  const level = Math.max(...windows);
  if (level < SPEECH_AT_END_DB) return null;
  if (level < SPEECH_LOUD_DB && level - Math.min(...windows) < SPEECH_RANGE_DB) return null; // zumbido continuo, no voz
  const last = spoken[spoken.length - 1];
  return {
    severity: "blocker",
    kind: "speech_cut",
    message:
      `La voz sigue sonando en el último instante del clip (${level.toFixed(0)} dB en la banda de voz): la última frase ` +
      `(«${last.text.slice(0, 50)}${last.text.length > 50 ? "…" : ""}») probablemente se corta. Deja ~1 s de silencio al final: ` +
      `alarga el clip, adelanta el tramo de la frase o acórtala.`,
    at_seconds: Math.max(0, durationSeconds - 0.2),
  };
}

/** PCM mono 16 kHz (s16le) de un tramo de un audio o vídeo (URL o ruta). */
function pcmWindow(src: string, from?: number, to?: number): Promise<Float32Array | null> {
  return new Promise((resolve) => {
    const args = ["-hide_banner", "-loglevel", "error"];
    if (from !== undefined) args.push("-ss", String(Math.max(0, from)));
    if (from !== undefined && to !== undefined) args.push("-t", String(Math.max(0.1, to - from)));
    args.push("-i", src, "-vn", "-ac", "1", "-ar", "16000", "-af", "highpass=f=60,lowpass=f=1000", "-f", "s16le", "-");
    const proc = spawn("ffmpeg", args);
    const chunks: Buffer[] = [];
    proc.stdout.on("data", (c: Buffer) => chunks.push(c));
    proc.on("close", () => {
      const buf = Buffer.concat(chunks);
      if (buf.length < 3200) return resolve(null);
      const x = new Float32Array(buf.length >> 1);
      for (let i = 0; i < x.length; i++) x[i] = buf.readInt16LE(i * 2) / 32768;
      resolve(x);
    });
    proc.on("error", () => resolve(null));
  });
}

/**
 * Tono medio (mediana de F0, Hz) de la voz en un tramo, por autocorrelación en ventanas de 40 ms. Solo las
 * ventanas con voz clara (energía ≥ 10 % de la máxima y periodicidad ≥ 0,6). null si hay menos de 8.
 * Calibrado 24-12-2026 (E1 «El arca de los creadores»): Adrián ≈ 107-113 Hz, MATER ≈ 213-232 Hz.
 */
export async function medianPitchHz(src: string, from?: number, to?: number): Promise<number | null> {
  const x = await pcmWindow(src, from, to);
  if (!x) return null;
  const N = 640, hop = 160, energies: number[] = [];
  for (let s = 0; s + N < x.length; s += hop) {
    let e = 0;
    for (let i = 0; i < N; i++) e += x[s + i] * x[s + i];
    energies.push(e);
  }
  const maxE = Math.max(0, ...energies);
  const f0: number[] = [];
  energies.forEach((e, k) => {
    if (e < maxE * 0.1) return;
    const s = k * hop;
    const rs: number[] = [];
    let best = 0;
    for (let L = 40; L <= 228; L++) { // 70-400 Hz
      let c = 0, n1 = 0, n2 = 0;
      for (let i = 0; i < N - L; i++) { c += x[s + i] * x[s + i + L]; n1 += x[s + i] * x[s + i]; n2 += x[s + i + L] * x[s + i + L]; }
      const r = c / Math.sqrt(n1 * n2 + 1e-12);
      rs.push(r);
      if (r > best) best = r;
    }
    if (best <= 0.6) return;
    // El PRIMER pico casi tan bueno como el mejor: el doble del periodo correlaciona igual (error de octava).
    let lag = 0;
    for (let k = 0; k < rs.length; k++) {
      if (rs[k] >= best * 0.9 && (k === 0 || rs[k] >= rs[k - 1]) && (k === rs.length - 1 || rs[k] >= rs[k + 1])) { lag = k + 40; break; }
    }
    if (lag) f0.push(16000 / lag);
  });
  if (f0.length < 8) return null;
  f0.sort((a, b) => a - b);
  return f0[f0.length >> 1];
}

const refPitchCache = new Map<string, Promise<number | null>>();

/**
 * Comprobación FIJA (gratis, sin IA): una frase dicha con la voz de OTRO personaje del clip (el modelo da la
 * frase de MATER, que habla por un altavoz fuera de cuadro, a Adrián, que está en cuadro). Compara el tono de
 * cada frase con el de la muestra de voz de su personaje y con el de los demás que hablan en el clip. Solo
 * cuando sus muestras se distinguen bien (≥ 35 % de diferencia de tono) y la frase está claramente más cerca
 * de otra voz que de la suya.
 */
export async function detectVoiceMismatch(clipUrl: string, shot: Shot, lines: DialogueLine[], graph: SeriesGraph): Promise<TakeFinding[]> {
  const narrationInClip = graph.series.production_settings?.narration_mode === "clip";
  const spoken = lines.filter((l) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.text.trim() && (narrationInClip || !(l.kind === "narration" || c?.kind === "narrator"));
  });
  const speakers = [...new Set(spoken.map((l) => l.character_id).filter((x): x is string => !!x))];
  if (speakers.length < 2) return [];
  const refPitch = new Map<string, number>();
  for (const id of speakers) {
    const c = graph.characters.find((x) => x.id === id);
    const url = c?.voice?.reference_url || c?.voice?.sample_url;
    if (!url) continue;
    if (!refPitchCache.has(url)) refPitchCache.set(url, medianPitchHz(url, 0, 8).catch(() => null));
    const p = await refPitchCache.get(url)!;
    if (p) refPitch.set(id, p);
  }
  if (refPitch.size < 2) return [];
  const timings = alignLineTimings(spoken, shot.timeline, shot.duration_seconds, graph);
  if (!timings) return [];
  const name = (id: string) => graph.characters.find((c) => c.id === id)?.name ?? "otro personaje";
  const out: TakeFinding[] = [];
  for (let i = 0; i < spoken.length; i++) {
    const own = spoken[i].character_id ? refPitch.get(spoken[i].character_id!) : undefined;
    if (!own) continue;
    const { start, end } = timings[i];
    const p = await medianPitchHz(clipUrl, start, end).catch(() => null);
    if (!p) continue;
    const dOwn = Math.abs(Math.log(p / own));
    let other: { id: string; ref: number; d: number } | null = null;
    for (const [id, ref] of refPitch) {
      if (id === spoken[i].character_id || Math.abs(Math.log(ref / own)) < Math.log(1.35)) continue;
      const d = Math.abs(Math.log(p / ref));
      if (!other || d < other.d) other = { id, ref, d };
    }
    if (!other || other.d + Math.log(1.15) >= dOwn) continue;
    const who = name(spoken[i].character_id!);
    out.push({
      severity: "blocker",
      kind: "voice_mismatch",
      message:
        `La frase de ${who} («${spoken[i].text.slice(0, 50)}${spoken[i].text.length > 50 ? "…" : ""}», ${start.toFixed(1)}-${end.toFixed(1)} s) ` +
        `suena con la voz de ${name(other.id)} (tono ${Math.round(p)} Hz; la muestra de ${who} ronda ${Math.round(own)} Hz y la de ${name(other.id)} ${Math.round(other.ref)} Hz). ` +
        `En el tramo, di quién habla y cómo suena su voz (p. ej. «se oye la voz de mujer de ${who} por el altavoz; ${name(other.id)} calla»).`,
      at_seconds: start,
    });
  }
  return out;
}

export async function detectMotionDefects(clipUrl: string, options?: {
  thresholdMultiplier?: number;
  floorValue?: number;
  frozenSeconds?: number;
}): Promise<TakeFinding[]> {
  const opts = {
    thresholdMultiplier: options?.thresholdMultiplier ?? 1.4,
    floorValue: options?.floorValue ?? 1.0,
    frozenSeconds: options?.frozenSeconds ?? 0.4,
  };

  try {
    // 1. Extrae las diferencias de luminancia entre fotogramas consecutivos.
    const deltas = await new Promise<number[]>((resolve, reject) => {
      let stdout = "";
      const proc = spawn("ffmpeg", [
        "-v", "error",
        "-i", clipUrl,
        "-an",
        "-vf", "tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
        "-f", "null",
        "-",
      ]);
      proc.stdout.on("data", (chunk) => (stdout += chunk.toString()));
      proc.on("close", (code) => {
        if (code !== 0) return reject(new Error(`ffmpeg exit ${code}`));
        const values = Array.from(stdout.matchAll(/YAVG=([0-9.]+)/g)).map((m) => parseFloat(m[1]));
        resolve(values);
      });
      proc.on("error", reject);
    });

    if (deltas.length < 12) return [];

    // 2. FPS del clip (para convertir índices de fotograma a segundos).
    const fps = await new Promise<number>((resolve) => {
      let stdout = "";
      const proc = spawn("ffprobe", [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=avg_frame_rate",
        "-of", "csv=p=0",
        clipUrl,
      ]);
      proc.stdout.on("data", (chunk) => (stdout += chunk.toString()));
      proc.on("close", () => {
        try {
          const [num, den] = stdout.trim().split("/");
          resolve(parseFloat(num) / parseFloat(den));
        } catch {
          resolve(24.0);
        }
      });
      proc.on("error", () => resolve(24.0));
    });

    // 3. Detecta tramos congelados (fotogramas con cambio < 0.02 seguidos).
    const quietos = deltas.map((v) => v < 0.02);
    for (let i = 1; i < deltas.length - 1; i++) {
      for (const hueco of [1, 2]) {
        if (!quietos[i] && quietos[i - 1] && i + hueco < deltas.length && quietos[i + hueco] && deltas[i] < 3 * opts.floorValue) {
          for (let k = i; k < i + hueco; k++) quietos[k] = true;
          break;
        }
      }
    }
    const congelados: Array<[number, number]> = [];
    const minimo = Math.max(3, Math.round(opts.frozenSeconds * fps));
    let ini: number | null = null;
    for (let i = 1; i <= deltas.length; i++) {
      const quieto = i < deltas.length && quietos[i];
      if (quieto && ini === null) ini = i;
      else if (!quieto && ini !== null) {
        if (i - ini >= minimo) congelados.push([ini, i - 1]);
        ini = null;
      }
    }

    const cercaDeCongelado = new Set<number>();
    for (const [x, y] of congelados) {
      for (let i = x - 3; i <= y + 3; i++) cercaDeCongelado.add(i);
    }

    // 4. Detecta saltos aislados (un fotograma cambia mucho más que sus vecinos).
    const saltos: Array<[number, number, number]> = [];
    for (let i = 2; i < deltas.length; i++) {
      if (cercaDeCongelado.has(i)) continue;
      const vecinos = [];
      for (let j = Math.max(2, i - 4); j < Math.min(deltas.length, i + 5); j++) {
        if (j !== i) vecinos.push(deltas[j]);
      }
      if (vecinos.length === 0) continue;
      const base = vecinos.sort((a, b) => a - b)[Math.floor(vecinos.length / 2)];
      if (deltas[i] - base >= opts.floorValue && deltas[i] > base * opts.thresholdMultiplier) {
        if (saltos.length > 0 && i - saltos[saltos.length - 1][0] <= 2) continue;
        saltos.push([i, deltas[i], base]);
      }
    }

    // 5. Detecta saltos periódicos (cada N fotogramas: costuras del generador).
    let periodo: number | null = null;
    if (saltos.length >= 3) {
      const pasos = [];
      for (let k = 0; k < saltos.length - 1; k++) {
        pasos.push(saltos[k + 1][0] - saltos[k][0]);
      }
      const media = pasos.reduce((a, b) => a + b, 0) / pasos.length;
      const varianza = pasos.reduce((a, b) => a + Math.pow(b - media, 2), 0) / pasos.length;
      const desv = Math.sqrt(varianza);
      if (media >= 3 && desv <= 0.15 * media) periodo = media;
    }

    // 6. Convierte a TakeFinding.
    const findings: TakeFinding[] = [];
    for (const [i, v, b] of saltos) {
      findings.push({
        severity: "warning",
        kind: "motion_defect",
        message: `Salto brusco: fotograma ${i} cambia ${v.toFixed(1)} frente a ${b.toFixed(1)} de sus vecinos.`,
        at_seconds: i / fps,
      });
    }
    if (periodo) {
      findings.push({
        severity: "blocker",
        kind: "motion_defect",
        message: `Saltos periódicos cada ${periodo.toFixed(1)} fotogramas (${(periodo / fps).toFixed(2)} s): costuras del generador.`,
      });
    }
    for (const [x, y] of congelados) {
      findings.push({
        severity: "blocker",
        kind: "motion_defect",
        message: `Imagen congelada del fotograma ${x} al ${y} (${(x / fps).toFixed(2)} s a ${(y / fps).toFixed(2)} s).`,
        at_seconds: x / fps,
      });
    }
    return findings;
  } catch {
    return [];
  }
}

/**
 * Revisa el clip generado con un modelo de visión: fotogramas + guion del plano → hallazgos. Comprueba:
 * - Identidad de los personajes (cara, pelo, ropa) frente a sus hojas de referencia.
 * - Acción del guion vs. lo que se ve en cada fotograma.
 * - Estados de objetos/personajes (coronas puestas, armas envainadas…) según continuity_states.
 * - Texto visible que no debería aparecer.
 * - Duplicados de personas u objetos.
 *
 * Con storyboard visual (`storyboardReviewPlan`), en la MISMA llamada: la lista de comprobación punto por
 * punto y el fotograma aprobado del plano (frente al primer fotograma del clip).
 *
 * Devuelve hallazgos o null si falla (nunca bloquea la generación por un fallo del revisor).
 */
export async function reviewClipWithVision(opts: {
  frames: Array<{ at_seconds: number; path: string }>;
  shot: Shot;
  lines: DialogueLine[];
  graph: SeriesGraph;
  /** Inyectable en tests (por defecto, `runOneShot`; con él no se mira DEDALO_LLM). */
  llm?: typeof runOneShot;
  /** Inyectable en tests (por defecto, descarga/lee la imagen). */
  loadImage?: ImageLoader;
}): Promise<VisionResult | null> {
  if (!opts.llm && !["bedrock", "anthropic"].includes((process.env.DEDALO_LLM || "demo").toLowerCase())) return null;
  const llm = opts.llm ?? runOneShot;

  try {
    const plan = storyboardReviewPlan(opts.shot, opts.graph);
    const req = await buildVisionRequest({ ...opts, plan }, opts.loadImage ?? imageBlock);
    const result = await llm({ system: req.system, content: req.content, maxTokens: req.maxTokens, effort: "low" });
    if (!result) return null;
    const parsed = parseVisionAnswer(result.text, plan);
    if (!parsed) return null;
    // El veredicto final lo decide `reviewTake` con TODOS los hallazgos (movimiento + visión).
    return { ...parsed, model: result.model, costUsd: result.costUsd };
  } catch {
    return null;
  }
}

/** Carga una imagen (URL o ruta local) como bloque para el modelo; null si no se puede. */
export type ImageLoader = (urlOrPath: string, isLocal?: boolean) => Promise<OneShotBlock | null>;

/**
 * Petición al modelo de visión (system + contenido). Sin storyboard es exactamente la de siempre; con él
 * añade el fotograma aprobado (en lugar del último fotograma del clip anterior: el plan manda), la lista de
 * comprobación y su formato de respuesta.
 */
export async function buildVisionRequest(
  opts: {
    frames: Array<{ at_seconds: number; path: string }>;
    shot: Shot;
    lines: DialogueLine[];
    graph: SeriesGraph;
    plan: StoryboardReviewPlan | null;
  },
  loadImage: ImageLoader = imageBlock,
): Promise<{ system: string; content: OneShotBlock[]; maxTokens: number }> {
  const { frames, shot, lines, graph, plan } = opts;
  {
    const content: OneShotBlock[] = [];

    // 1. Hojas de referencia de los personajes que aparecen (como mucho 6).
    const chars = (shot.character_ids ?? [])
      .map((id) => graph.characters.find((c) => c.id === id))
      .filter((c) => c && c.kind !== "narrator")
      .slice(0, 6);
    for (const c of chars) {
      // La hoja del vestuario de ESTE plano (la que recibió el modelo de vídeo), o la de siempre.
      const look = shotLooksFor(shot, c!.id)[0] ?? null;
      const sheet = (look ? characterLookSheet(c!, look) : null) ?? characterRefImage(c!) ?? c!.portrait_url ?? c!.base_image_url;
      if (sheet) {
        const img = await loadImage(sheet);
        if (img) content.push({ type: "text", text: `[Character reference] ${c!.name}:` }, img);
      }
    }

    // 1b. Objetos del plano (como mucho 3): sin ellos el revisor juzgaba el objeto por cómo sale, pequeño,
    // en la hoja del personaje que lo lleva (21-12-2026: el medallón «parece un gancho»).
    const props = (shot.prop_ids ?? [])
      .map((id) => graph.props?.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .slice(0, 3);
    for (const p of props) {
      const ref = p.image_url || p.sheet_url;
      if (!ref) continue;
      const img = await loadImage(ref);
      const notes = [p.shape_size, p.distinctive_trait].filter(Boolean).join(" ");
      if (img) content.push({ type: "text", text: `[Prop reference] ${p.name}${notes ? ` — ${notes}` : ""}:` }, img);
    }

    // 1c. Storyboard visual (casos B/C): el fotograma APROBADO del plano, contra el que se mide el primer
    // fotograma del clip. Sustituye al último del clip anterior (el plan manda, no el clip vecino): misma
    // cantidad de imágenes, mismo coste.
    let keyframeShown = false;
    if (plan?.keyframeUrl) {
      const img = await loadImage(plan.keyframeUrl);
      if (img) {
        content.push({ type: "text", text: "[Approved storyboard frame] (the clip's FIRST frame must match this composition: framing, positions, set layout, wardrobe, accessories):" }, img);
        keyframeShown = true;
      }
    }

    // 1d. Último fotograma del clip anterior de la MISMA escena (o encadenado): el corte cambia la cámara,
    // no el estado (vestuario, gafas, objetos en la mano). 23-12-2026: las gafas cambiaban de clip a clip.
    const prev = keyframeShown ? null : previousShotInNode(shot, graph.shots);
    const sameScene = !!prev && ((shot.transition ?? "continue") === "continue" || (!!shot.scene_id && prev.scene_id === shot.scene_id));
    if (prev && sameScene && prev.last_frame_url) {
      const img = await loadImage(prev.last_frame_url);
      if (img) {
        const how = (shot.transition ?? "continue") === "continue" ? "continuous: this clip should open on it" : "a camera cut within the same scene";
        content.push({ type: "text", text: `[Previous clip, last frame] (${how}):` }, img);
      }
    }

    // 2. Fotogramas del clip.
    for (const f of frames) {
      const img = await loadImage(f.path, true);
      if (img) content.push({ type: "text", text: `[Clip frame at ${f.at_seconds.toFixed(1)} s]:` }, img);
    }

    // 3. Guion del plano (descripción + timeline + líneas).
    const scriptLines: string[] = [];
    scriptLines.push(`**Scene description:** ${shot.description ?? "No description."}`);
    if (shot.camera_motion) scriptLines.push(`**Camera move:** ${shot.camera_motion}`);
    if (shot.continuity_states?.length) {
      const states = shot.continuity_states.map((s) => `${s.ref}: ${s.state}`).join("; ");
      scriptLines.push(`**Initial states (must be visible at the start):** ${states}.`);
    }
    if (shot.timeline?.length) {
      scriptLines.push("**Timeline:**");
      for (const b of shot.timeline) {
        scriptLines.push(`- ${b.from.toFixed(1)}-${b.to.toFixed(1)} s: ${b.action}`);
      }
    }
    if (lines.length) {
      scriptLines.push("**Dialogue:**");
      for (const l of lines) {
        const who = graph.characters.find((c) => c.id === l.character_id)?.name ?? l.speaker ?? "Narrator";
        scriptLines.push(`- ${who}: "${l.text}"`);
      }
    }
    content.push({ type: "text", text: scriptLines.join("\n") });

    // 3b. Storyboard visual: lista de comprobación punto por punto (clave + qué tiene que verse).
    const items = plan ? plan.items.filter((i) => i.check !== "keyframe" || keyframeShown) : [];
    if (items.length) {
      content.push({
        type: "text",
        text: ["**Storyboard checklist** (answer EVERY check by its key, in the \"checklist\" array):", ...items.map((i) => `- \`${i.check}\`: ${i.expected}`)].join("\n"),
      });
    }

    // 4. Revisión con LLM.
    const system = `You review the generated video clip against its script. The clip is shown as extracted frames at key moments (start, timeline beats, end). Check:
- Character identity (face, hair, outfit) vs. reference sheets.
- Plot objects vs. their [Prop reference] images (shape, material, engraving). Judge an object ONLY against its own prop reference, never against how it looks small in a character sheet.
- Action: does each frame match what the script says happens at that time? Timing is approximate: if the action happens but up to about 1.5 s early or late, it is a warning, not a blocker. It is a blocker when the action does not happen, happens in a different way, or breaks the story (someone who should come in is already there, the wrong person does it).
- Initial states (crown worn, sword sheathed…): are they visible at the start as stated?
- Visible text artifacts (logos, watermarks, unreadable text that should not be there).
- Duplicated characters or objects (the same person appears twice, two crowns when there should be one).
- Extra people not in the script, and stray hands or arms that do not clearly belong to a visible character (they suggest someone hidden behind or beside them): blocker, kind "extra_people".
- Removable accessories (goggles over the eyes / pushed up / hanging at the neck, masks, helmets, hats): their position must stay the same in every frame unless the timeline has a hand move them. A change without that action is a blocker, kind "continuity". Look at the eyes: if eyes and eyebrows are uncovered, the goggles are not over the eyes.
- Objects and set pieces that vanish or appear: anything clearly visible in one frame that is gone in a later frame while that part of the set is still in view, or that pops up from nowhere, with no action in the timeline moving it, kind "continuity". Say what it is and between which seconds it goes. It is a blocker only for a prop the script names, anything in a character's hands, or a big piece of the set (a window, a door, a wall, a piece of furniture); small set dressing (a magnifier, a cup, a loose tool) is a warning.
- Hidden cuts: the script is one continuous shot; if the camera angle or framing jumps between consecutive frames (not a smooth camera move), it is a blocker, kind "continuity". The frames are seconds apart: when the script has a **Camera move** (dolly in, pull back, crane), the framing tightening or widening along that move is expected, not a cut. Only report a hidden cut when the camera side, the angle or the layout of the set changes in a way that move cannot explain.
- If a [Previous clip, last frame] is given: the first frame must keep the same wardrobe and accessory state (and, for a continuous clip, the same pose and framing). Any mismatch is a blocker, kind "continuity". The script text may be wrong: judge what the images show.

Answer ONLY with one JSON object, no prose, no code fences:
{"verdict": "ok" | "retake" | "accept_with_notes", "findings": [{severity: "blocker"|"warning", kind: string, message: string, at_seconds?: number}]}
- verdict: "ok" if everything matches; "retake" if there are blockers; "accept_with_notes" if there are warnings but the clip is usable.
- findings (Spanish, one short sentence each): only real issues. Examples: "Max's hair is brown in the reference but black in the clip", "At 2.3 s the script says Max enters but he is already seated", "Two copies of the crown visible when there should be one", "Logo «ACME» visible at bottom right corner".
- kind: "identity", "duplicate_object", "extra_people", "script_mismatch", "continuity", "text_artifact".
- at_seconds: frame time where the issue is visible (optional).
Return [] when there are no issues.`;

    if (!items.length) return { system, content, maxTokens: 2000 };
    return { system: system + STORYBOARD_CHECKLIST_SYSTEM, content, maxTokens: 3500 };
  }
}

/** Instrucciones de la lista de comprobación del storyboard (se añaden al system de la revisión). */
const STORYBOARD_CHECKLIST_SYSTEM = `

STORYBOARD CHECKLIST. This shot has an approved plan: the user message ends with a **Storyboard checklist**, one check per line as \`key\`: what must be seen. Judge EVERY check against the images:
- \`keyframe\`: compare the [Approved storyboard frame] with the [Clip frame at 0.0 s]: same framing, camera side, character positions and set layout. Small differences in pose or expression are fine.
- identity, wardrobe (look), accessories, injuries, hands, props: as stated, in EVERY frame (not just the first) unless the timeline has an action that changes it.
- \`layout\` and \`lighting\`: the set pieces stay where the plan puts them, nothing that is not in the plan appears (no extra furniture or objects), and the light does not change.
- \`view\`: judge it on the [Clip frame at 0.0 s] (and that nobody swaps sides without moving on screen): what is in front, in the middle and at the back as seen from the camera, and the left-to-right order of the people. A piece of furniture in front of the characters when the plan puts it behind them is a failure.
- \`forbidden:N\`: the forbidden change must NOT happen in any frame.
Add a "checklist" key to the same JSON object:
"checklist": [{"check": "<key exactly as given>", "ok": true|false, "at_seconds"?: number, "note"?: string, "severe"?: true}]
- One entry per check, ALL of them, in the given order. If a check cannot be judged from the frames (the character is off screen, the hand is not visible), set ok to true only if nothing contradicts it, and say so in note.
- at_seconds: the first frame time where the failure is visible. note (Spanish, a few words): what is seen instead, e.g. "desaparecen", "en la mano izquierda", "la ventana pasa a la izquierda".
- severe: only for a hands, prop, lighting, layout or keyframe failure that is gross (another object, another set, night turned into day, a window or door that moves to another wall or vanishes). A small missing object of the set is not severe.
- Do NOT repeat a checklist failure in "findings": "findings" is only for issues the checklist does not cover.`;

/** Resultado de la revisión con visión: hallazgos y lo que costó de verdad. */
export interface VisionResult {
  findings: TakeFinding[];
  /** Storyboard visual: resultado punto por punto (solo los puntos que el revisor contestó). */
  checklist?: NonNullable<TakeReview["checklist"]>;
  model: string;
  costUsd: number;
}

/**
 * Plan de la revisión por puntos: la lista de `stateChecklist` del plano (estado, decorado, cámara y qué queda
 * delante y detrás) y, solo con storyboard visual, su fotograma aprobado. null = plano sin `state`.
 */
export interface StoryboardReviewPlan {
  items: ChecklistItem[];
  keyframeUrl: string | null;
}

export function storyboardReviewPlan(shot: Shot, graph: Pick<SeriesGraph, "series" | "nodes">): StoryboardReviewPlan | null {
  // Desde el 26-12-2026 va siempre que el plano tenga estado (la disposición de la escena se fija por texto);
  // el punto `keyframe` solo sale con el storyboard visual (fotograma aprobado).
  if (!shot.state) return null;
  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
  const sbOn = storyboardActive(graph.series.production_settings);
  const items = stateChecklist(shot, sceneSetupFor(node, shot.scene_id)).filter((i) => sbOn || i.check !== "keyframe");
  if (!items.length) return null;
  const keyframeUrl = items.some((i) => i.check === "keyframe") ? shot.keyframe?.url ?? null : null;
  return { items, keyframeUrl };
}

/** Categoría de un punto: "accessory:@elian:0" → "accessory". */
function checkCategory(check: string): string {
  const c = check.split(":")[0];
  return c === "accessories" ? "accessory" : c === "injuries" ? "injury" : c;
}

/** Identidad, vestuario, accesorios, heridas, prohibiciones y vista (quién y qué a cada lado): fallo = rehacer. Lo demás, aviso. */
// «layout» (distribución del decorado) es aviso salvo fallo grave (`severe`): una lupa que falta no es motivo de
// rehacer la toma (prueba del 26-12-2026); una ventana que cambia de pared sí.
const BLOCKER_CHECKS = new Set(["identity", "look", "accessory", "injury", "forbidden", "view"]);

export function checkSeverity(check: string, severe = false): "blocker" | "warning" {
  return BLOCKER_CHECKS.has(checkCategory(check)) || severe ? "blocker" : "warning";
}

const secs = (n: number) => n.toFixed(1).replace(".", ",");

/** Mensaje del hallazgo de un punto fallido: «@elian: gafas negras, puestas — desaparecen». */
function checkFindingMessage(label: string, note: string | null | undefined): string {
  return `${label} — ${note?.trim() || "no se cumple"}`;
}

/**
 * Convierte la respuesta del revisor a la lista de comprobación en `checklist` + hallazgos. Tolera respuestas
 * incompletas o mal formadas: un punto que no vuelve (o vuelve sin `ok` booleano) queda SIN COMPROBAR, nunca
 * «ok», y se avisa de ellos en un único hallazgo (kind "unchecked").
 */
export function parseChecklistAnswer(raw: unknown, items: ChecklistItem[]): {
  checklist: NonNullable<TakeReview["checklist"]>;
  findings: TakeFinding[];
  unchecked: ChecklistItem[];
} {
  const byKey = new Map<string, Record<string, unknown>>();
  const keyOf = (s: string) => s.trim().replace(/^`|`$/g, "").toLowerCase();
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!e || typeof e !== "object" || typeof (e as Record<string, unknown>).check !== "string") continue;
    const k = keyOf((e as Record<string, string>).check);
    if (!byKey.has(k)) byKey.set(k, e as Record<string, unknown>);
  }
  const checklist: NonNullable<TakeReview["checklist"]> = [];
  const findings: TakeFinding[] = [];
  const unchecked: ChecklistItem[] = [];
  for (const item of items) {
    const e = byKey.get(keyOf(item.check));
    const ok = e?.ok === true || e?.ok === "true" ? true : e?.ok === false || e?.ok === "false" ? false : null;
    if (!e || ok === null) {
      unchecked.push(item);
      continue;
    }
    const at = typeof e.at_seconds === "number" ? e.at_seconds : typeof e.at_seconds === "string" ? parseFloat(e.at_seconds) : NaN;
    const at_seconds = Number.isFinite(at) && at >= 0 ? Math.round(at * 10) / 10 : null;
    const note = typeof e.note === "string" && e.note.trim() ? e.note.trim().slice(0, 200) : null;
    checklist.push({ check: item.check, label: item.label, ok, at_seconds, note });
    if (!ok) {
      findings.push({
        severity: checkSeverity(item.check, e.severe === true),
        check: item.check,
        kind: checkCategory(item.check) === "identity" ? "identity" : "continuity",
        message: checkFindingMessage(item.label, note),
        at_seconds,
      });
    }
  }
  if (unchecked.length) {
    findings.push({
      severity: "warning",
      check: null,
      kind: "unchecked",
      message: `El revisor no comprobó ${unchecked.length} punto(s) del storyboard: ${unchecked.map((i) => i.label).join("; ")}. Míralos en el clip.`,
    });
  }
  return { checklist, findings, unchecked };
}

/** Hallazgos generales de la respuesta del revisor (null si `findings` no es una lista). */
function parseFindings(raw: unknown): TakeFinding[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  return (raw as Array<Record<string, unknown>>).filter((f) => f && typeof f === "object").map((f) => ({
    severity: (f.severity === "blocker" || f.severity === "warning") ? f.severity as "blocker" | "warning" : "warning",
    kind: (f.kind as string) ?? "script_mismatch",
    message: (f.message as string) ?? "Unknown issue.",
    at_seconds: typeof f.at_seconds === "number" ? f.at_seconds : undefined,
  }));
}

/**
 * Respuesta del revisor → hallazgos (y `checklist` con storyboard). null si no se puede leer (la revisión
 * sigue solo con las comprobaciones fijas). Con storyboard, si el JSON llega cortado (se acabaron los
 * tokens), se rescatan los objetos sueltos que sí se leen.
 */
export function parseVisionAnswer(text: string, plan: StoryboardReviewPlan | null): Omit<VisionResult, "model" | "costUsd"> | null {
  const json = parseJsonObject(text);
  if (!plan) {
    if (!json) return null;
    const findings = parseFindings(json.findings);
    return findings ? { findings } : null;
  }
  let rawFindings: unknown;
  let rawChecklist: unknown;
  if (json) {
    rawFindings = json.findings;
    rawChecklist = json.checklist;
  } else {
    // Rescate: objetos planos `{…}` del texto (los de la lista llevan "check" y "ok"; los hallazgos, "message").
    const objs = [...text.matchAll(/\{[^{}]*\}/g)]
      .map((m) => { try { return JSON.parse(m[0]) as unknown; } catch { return null; } })
      .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o));
    if (!objs.length) return null;
    rawChecklist = objs.filter((o) => typeof o.check === "string" && "ok" in o);
    rawFindings = objs.filter((o) => !("ok" in o) && typeof o.message === "string");
  }
  // Un hallazgo general que el modelo ata a un punto de la lista ya va como punto: no se duplica.
  const keys = new Set(plan.items.map((i) => i.check));
  const generalRaw = Array.isArray(rawFindings)
    ? rawFindings.filter((f) => !(f && typeof f === "object" && typeof (f as Record<string, unknown>).check === "string" && keys.has((f as Record<string, string>).check)))
    : rawFindings;
  const general = parseFindings(generalRaw) ?? [];
  const parsed = parseChecklistAnswer(rawChecklist, plan.items);
  return { findings: [...parsed.findings, ...general], checklist: parsed.checklist };
}

/** Descarga una imagen (URL o path local) y la devuelve como bloque base64 (null si falla). */
export async function imageBlock(urlOrPath: string, isLocal = false): Promise<OneShotBlock | null> {
  try {
    let buf: Buffer;
    if (isLocal) {
      buf = await fs.readFile(urlOrPath);
    } else {
      const res = await fetch(urlOrPath);
      if (!res.ok) return null;
      buf = Buffer.from(await res.arrayBuffer());
    }
    if (buf.length > 4.5 * 1024 * 1024) return null;
    // Detecta el tipo por extensión o por cabecera.
    const ext = urlOrPath.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
    const media = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    return { type: "image", source: { type: "base64", media_type: media, data: buf.toString("base64") } };
  } catch {
    return null;
  }
}

/** Saca el primer objeto JSON del texto (tolera vallas de código o texto alrededor). */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Revisa una toma (clip generado) completa: defectos de movimiento + revisión con visión. Devuelve
 * TakeReview (aún sin guardar). `attempt` es el nº de intento (1, 2, 3…); al 3.º fallido, añade diagnóstico.
 */
export async function reviewTake(opts: {
  clipUrl: string;
  shot: Shot;
  lines: DialogueLine[];
  graph: SeriesGraph;
  attempt: number;
  /** Inyectable en tests (por defecto, `reviewClipWithVision`). */
  vision?: typeof reviewClipWithVision;
}): Promise<TakeReview> {
  const { clipUrl, shot, lines, graph, attempt } = opts;
  const vision = opts.vision ?? reviewClipWithVision;
  const findings: TakeFinding[] = [];

  // 1. Extrae fotogramas (shot.timeline son ShotBeat[], tienen from/to).
  const frames = await extractKeyFrames(clipUrl, shot.timeline as Array<{ from: number; to: number; action: string }> | null, shot.duration_seconds);

  // 2. Detecta defectos de movimiento.
  const motionDefects = await detectMotionDefects(clipUrl);
  findings.push(...motionDefects);
  // 2b. Voz cortada al final (gratis).
  const speechCut = await detectSpeechCutAtEnd(clipUrl, lines, graph, shot.duration_seconds).catch(() => null);
  if (speechCut) findings.push(speechCut);
  // 2c. Una frase con la voz de otro personaje del clip (gratis).
  findings.push(...(await detectVoiceMismatch(clipUrl, shot, lines, graph).catch(() => [])));

  // 3. Revisión con visión.
  const visionResult = await vision({ frames, shot, lines, graph }).finally(() => cleanupFrames(frames));
  if (visionResult) findings.push(...visionResult.findings);

  // 4. Veredicto: "ok" si no hay bloqueadores, "retake" si los hay, "accept_with_notes" si solo warnings.
  const verdict = takeVerdict(findings);

  // 5. Diagnóstico en el 3.º intento fallido.
  let diagnosis: string | null = null;
  if (attempt >= 3 && verdict === "retake") {
    diagnosis = generateDiagnosis(findings);
  }


  return {
    clip_url: clipUrl,
    attempt,
    verdict,
    findings,
    diagnosis,
    frames: frames.map((f) => ({ at_seconds: f.at_seconds, url: undefined })), // No guardamos las rutas locales.
    // Storyboard visual: el resultado punto por punto (solo si el revisor lo contestó).
    ...(visionResult?.checklist ? { checklist: visionResult.checklist } : {}),
    // Sin visión (LLM en modo demo o fallo), la revisión es solo de movimiento: sin modelo ni coste.
    model: visionResult?.model ?? null,
    cost_usd: visionResult?.costUsd ?? 0,
    checked_at: new Date().toISOString(),
  };
}

/** Veredicto de una toma: algún bloqueo → "retake"; solo avisos → "accept_with_notes"; nada → "ok". */
export function takeVerdict(findings: TakeFinding[]): TakeReview["verdict"] {
  if (findings.some((f) => f.severity === "blocker")) return "retake";
  return findings.length === 0 ? "ok" : "accept_with_notes";
}

const VERDICT_REPORT: Record<TakeReview["verdict"], string> = {
  ok: "OK",
  retake: "RECHAZADO",
  accept_with_notes: "ACEPTABLE CON NOTAS",
};

/** Corrección propuesta para un punto fallido (qué tocar en el plano antes de repetirlo). */
function checkFix(check: string, label: string): string {
  const ref = check.split(":")[1] ?? "";
  switch (checkCategory(check)) {
    case "keyframe":
      return "No arranca como el fotograma aprobado: comprueba que la descripción y el movimiento de cámara no piden otro encuadre; si el fotograma ya no vale, rehazlo en el storyboard.";
    case "identity":
      return `Identidad de ${ref}: que su ficha vaya como referencia y sea neutra; si se repite, prueba otro modelo.`;
    case "look":
      return `Vestuario de ${ref}: adjunta la hoja de ese vestuario (wardrobe_looks del plano) y que el estado lo nombre.`;
    case "accessory":
    case "injury":
      return `${label} — déjalo en el estado del plano («durante todo el plano») y que ninguna acción del timeline lo toque.`;
    case "hand":
      return `${label} — di en el timeline qué lleva esa mano y no la cambies sin una acción que lo explique.`;
    case "prop":
      return `${label} — pon el objeto como referencia del plano y su estado en el estado del plano.`;
    case "layout":
      return "Distribución del decorado: que la descripción no recoloque el decorado; si el fotograma aprobado lo muestra bien, el clip debe arrancar de él.";
    case "lighting":
      return "Luz: repite la luz de la escena en la descripción y no pidas cambios de luz en el plano.";
    case "forbidden":
      return `${label} — quita de la descripción y del timeline lo que lleva a ello.`;
    default:
      return `${label} — revísalo en el plano.`;
  }
}

/**
 * Informe de la revisión por puntos del storyboard visual para el Director (review_take y el aviso
 * automático), p. ej.:
 *
 *   Clip 12 · RECHAZADO
 *   ✔ Identidad de @elian   ✔ Vestuario de @elian   ✘ @elian: gafas negras, puestas (desaparecen en 4,2 s)
 *
 * más los demás hallazgos y las correcciones propuestas. "" si la revisión no tiene lista de comprobación.
 */
export function takeReviewReport(review: Pick<TakeReview, "verdict" | "findings" | "checklist">, shot: Pick<Shot, "order_index">): string {
  const list = review.checklist ?? [];
  if (!list.length) return "";
  const mark = (c: (typeof list)[number]) => {
    if (c.ok) return `✔ ${c.label}`;
    const detail = [c.note, c.at_seconds != null ? `${c.note ? "en " : ""}${secs(c.at_seconds)} s` : null].filter(Boolean).join(" ");
    return `✘ ${c.label}${detail ? ` (${detail})` : ""}`;
  };
  // Una fila por sujeto: plano y decorado, cada personaje, objetos, prohibiciones.
  const groupOf = (check: string) => {
    const cat = checkCategory(check);
    if (["identity", "look", "accessory", "injury", "hand"].includes(cat)) return `char:${check.split(":")[1] ?? ""}`;
    return cat === "prop" || cat === "forbidden" ? cat : "set";
  };
  const groups = new Map<string, string[]>();
  for (const c of list) groups.set(groupOf(c.check), [...(groups.get(groupOf(c.check)) ?? []), mark(c)]);
  const rows = [...groups.values()].map((g) => g.join("   "));
  const out = [`Clip ${shot.order_index + 1} · ${VERDICT_REPORT[review.verdict]}`, ...rows];
  const others = review.findings.filter((f) => !f.check);
  if (others.length) {
    out.push("", "Otros hallazgos:");
    for (const f of others) out.push(`${f.severity === "blocker" ? "🔴" : "⚠️"} ${f.message}${f.at_seconds ? ` (${secs(f.at_seconds)} s)` : ""}`);
  }
  const fixes = [...new Set(list.filter((c) => !c.ok).map((c) => checkFix(c.check, c.label)))];
  if (fixes.length) {
    out.push("", "Correcciones propuestas:", ...fixes.map((f) => `- ${f}`));
    if (review.verdict === "retake") out.push("- Repite solo este plano: los demás no dependen de él, salvo los que lo continúan sin corte.");
  }
  return out.join("\n");
}

/**
 * Genera un diagnóstico al 3.º intento fallido: causa probable y qué cambiar. Basado en la tabla de
 * diagnóstico de skills/micro-series/references/18-revision-de-rodaje.md.
 */
function generateDiagnosis(findings: TakeFinding[]): string {
  const kinds = new Set(findings.map((f) => f.kind));
  const parts: string[] = [];

  if (kinds.has("motion_defect")) {
    parts.push("Defectos de movimiento (saltos/congelaciones): el modelo o la duración no son adecuados para esta acción. Prueba con otro modelo, acorta el clip o simplifica la acción.");
  }
  if (kinds.has("identity")) {
    parts.push("Identidad del personaje cambia: la hoja de referencia no es suficiente o el modelo no la respeta. Regenera la hoja (neutra, sin objetos) o cambia de modelo.");
  }
  if (kinds.has("duplicate_object") || kinds.has("extra_people")) {
    parts.push("Objetos/personas duplicados: la descripción o las hojas de referencia piden el objeto/persona que se duplica. Simplifica la descripción, haz la hoja neutra (sin objetos) o separa el plano en dos.");
  }
  if (kinds.has("script_mismatch")) {
    parts.push("Acción no cumplida: la imagen de partida no es adecuada (personaje ya sentado cuando debe entrar) o la acción es demasiado compleja. Ajusta el fotograma inicial, simplifica la acción o divide el plano.");
  }
  if (kinds.has("continuity")) {
    parts.push("Estados de continuidad no respetados: el modelo no interpreta los estados iniciales o el fotograma del anterior no coincide. Verifica la comprobación de continuidad o regenera el plano anterior.");
  }
  if (kinds.has("text_artifact")) {
    parts.push("Texto visible que no debería: el modelo añade logotipos o texto ilegible. Prueba con otro modelo o añade «no logos, no text» al negative_prompt.");
  }

  if (parts.length === 0) {
    parts.push("No se pudo determinar la causa. Revisa el prompt, las referencias y la duración del clip.");
  }

  return `Diagnóstico tras 3 intentos: ${parts.join(" ")}`;
}

/**
 * Borra el directorio temporal con los fotogramas extraídos de un clip (tras guardarse la revisión).
 * No falla si el directorio ya no existe o si no se puede borrar.
 */
export async function cleanupFrames(frames: Array<{ path: string }>): Promise<void> {
  if (frames.length === 0) return;
  const dir = frames[0].path.split("/").slice(0, -1).join("/");
  // Solo el directorio temporal propio de extractKeyFrames: nunca otro.
  if (!/\/dedalo-qa-[^/]+$/.test(dir)) return;
  try {
    await fs.rm(dir, { recursive: true, force: true });
  } catch {
    // Ignorar errores al limpiar.
  }
}

/**
 * Revisión AUTOMÁTICA de cada toma al terminar de generarse (punto 1 del plan del 24-12-2026: los fallos se
 * descubrían al ver el episodio montado). `production_settings.auto_take_review`: "vision" (por defecto:
 * comprobaciones fijas + modelo de visión, ~0,14 $ por clip), "free" (solo las fijas: movimiento, voz
 * cortada) u "off". Si el veredicto es "retake", el plano siguiente de la MISMA escena no se envía hasta
 * que este se rehaga o se apruebe (ver `sceneStopFor`).
 */
export type AutoTakeReviewMode = "vision" | "free" | "off";

export function autoTakeReviewMode(graph: Pick<SeriesGraph, "series">): AutoTakeReviewMode {
  const env = (process.env.DEDALO_AUTO_TAKE_REVIEW ?? "").toLowerCase();
  if (env === "off" || env === "free" || env === "vision") return env;
  const v = graph.series.production_settings?.auto_take_review;
  return v === "off" || v === "free" ? v : "vision";
}

/** Revisa el clip ACTUAL del plano y guarda la revisión en `Shot.take_reviews` (la del mismo clip se sustituye). */
export async function reviewAndStoreTake(opts: {
  graph: SeriesGraph;
  shot: Shot;
  updateShot: (id: string, patch: Partial<Shot>) => Promise<unknown>;
  /** "free": sin modelo de visión. */
  mode?: "vision" | "free";
}): Promise<TakeReview | null> {
  const { graph, shot } = opts;
  if (!shot.clip_video_url) return null;
  const prevReviews = (shot.take_reviews ?? []).filter((r) => r.clip_url !== shot.clip_video_url);
  const attempt = new Set(prevReviews.map((r) => r.clip_url)).size + 1;
  const lines = graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  const review = await reviewTake({
    clipUrl: shot.clip_video_url,
    shot,
    lines,
    graph,
    attempt,
    ...(opts.mode === "free" ? { vision: async () => null } : {}),
  });
  await opts.updateShot(shot.id, { take_reviews: [...prevReviews, review] });
  return review;
}

/** ¿Se generan los clips en orden estricto (1 → 2 → … también entre escenas)? Por defecto sí. */
export function strictGenerationOrder(ps: Pick<ProductionSettings, "generation_order"> | null | undefined): boolean {
  return ps?.generation_order !== "by_scene";
}

/**
 * ¿Está parada la escena antes de este plano? Sí si el plano ANTERIOR (de la misma escena; con orden estricto,
 * el anterior del episodio aunque sea de otra) tiene clip, su última revisión (de ese mismo clip) pide
 * rehacerlo y nadie lo ha aprobado. También si el anterior está pendiente de rehacer (`clip_stale`): su clip
 * viejo y su revisión vieja no sirven para juzgar (25-12-2026: el plano 3 se paró por la revisión de ayer del
 * plano 2, que se estaba rehaciendo). Devuelve el mensaje de bloqueo o null.
 */
export function sceneStopFor(shot: Shot, graph: Pick<SeriesGraph, "shots">, opts: { strict?: boolean } = {}): string | null {
  const prev = previousShotInNode(shot, graph.shots as Shot[]);
  if (!prev) return null;
  if (!prev.clip_video_url) {
    // Orden estricto: no se rueda un plano si el anterior no tiene clip todavía (falló o no se ha lanzado).
    return opts.strict
      ? `Rodaje parado: el plano ${prev.order_index + 1} aún no tiene clip y los clips se generan en orden. Genera antes el plano ${prev.order_index + 1}.`
      : null;
  }
  if (!opts.strict && shot.scene_id && prev.scene_id && shot.scene_id !== prev.scene_id) return null;
  if (prev.approved_at) return null;
  if (prev.clip_stale) {
    return (
      `Escena parada: el plano ${prev.order_index + 1} está pendiente de rehacer y este parte de él. ` +
      `Genera antes el plano ${prev.order_index + 1} (o apruébalo tal cual con approve_shots) y vuelve a generar este.`
    );
  }
  const review = (prev.take_reviews ?? []).filter((r) => r.clip_url === prev.clip_video_url).pop();
  if (!review || review.verdict !== "retake") return null;
  const blockers = review.findings.filter((f) => f.severity === "blocker").map((f) => f.message);
  return (
    `Escena parada: el plano ${prev.order_index + 1} no pasó la revisión de toma (${blockers.join(" ") || "hay que rehacerlo"}). ` +
    `Este plano parte de él, así que no se genera encima. Rehaz el plano ${prev.order_index + 1} o, si la toma vale, apruébalo (approve_shots) y vuelve a generar este.`
  );
}
