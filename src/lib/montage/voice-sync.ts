/**
 * Sincroniza las voces del montaje con el AUDIO REAL de los clips (QA de sonido, 22-12-2026).
 *
 * El diálogo en cuadro lo genera el modelo de vídeo DENTRO de cada clip, en un momento que el plan no
 * sabe: el montaje lo estimaba (subtítulo = plano entero, narración al empezar el plano con duración
 * calculada por texto) y la voz en off pisaba el diálogo y los subtítulos aparecían antes de la frase
 * y se quedaban en pantalla. Aquí, con las ventanas de voz MEDIDAS en cada clip:
 *
 * - Subtítulos: se ajustan a la voz detectada en su clip (de la primera a la última sílaba, con un
 *   pequeño margen). Varias frases en un clip se reparten por los silencios más largos.
 * - Narración: dura lo que dura su audio real (asset) y se coloca en el hueco libre más cercano a su
 *   sitio, sin pisar el diálogo y con una pausa natural antes y después. Si no cabe, se avisa.
 * - Avisos: clip sin pista de audio, frase cortada por el recorte, subtítulo sin voz detectada.
 *
 * Funciones puras (sin ffmpeg ni red): la medición está en `audio-analysis.ts`.
 */

import type { EpisodeMontage, MontageNarration, MontageSubtitle } from "@/lib/types";

/** Medición del audio de un clip, en segundos DENTRO del clip (antes del recorte). */
export interface ClipAudioAnalysis {
  has_audio: boolean;
  /** Ventanas con voz [inicio, fin]; vacío si no hay voz o no se midió. */
  speech: [number, number][];
  /**
   * Transcripción de cada ventana de `speech` (mismo orden; "" = sin palabras: ruido o efecto). Ausente si
   * no se transcribió: entonces se usa solo la envolvente. Ver `speech-transcribe.ts`.
   */
  texts?: string[];
}

export interface VoiceSyncResult {
  montage: EpisodeMontage;
  warnings: string[];
  /** Solapes que no se han podido resolver (narración sobre diálogo), para el QA. */
  conflicts: string[];
}

/** Pausa mínima entre la narración y el diálogo (s). */
export const VOICE_PAUSE_S = 0.35;
/**
 * Silencio mínimo entre el FINAL de una narración y el siguiente diálogo. Con 0,35 s, «Los guiaba
 * Aeron.» (E1) acababa y Aeron hablaba encima de la frase: sonaba a prisa y no se entendía (22-12-2026).
 */
export const NARRATION_TAIL_GAP_S = 0.8;
/** Velocidad de lectura para estimar una narración sin audio aún (caracteres por segundo). */
const NARRATION_CPS = 14;

const round = (n: number) => Math.round(n * 100) / 100;

interface ClipSpan {
  index: number;
  from: number;
  to: number;
}

/** Posición de cada clip en la línea de tiempo del episodio (tras recortes y velocidad). */
export function clipSpans(montage: EpisodeMontage): ClipSpan[] {
  let t = 0;
  return montage.clips.map((c, index) => {
    const speed = c.speed && c.speed > 0 ? c.speed : 1;
    const d = Math.max(0, (c.out - c.in) / speed);
    const span = { index, from: t, to: t + d };
    t += d;
    return span;
  });
}

/** Ventanas de voz de un clip llevadas a la línea de tiempo del episodio (recortadas al tramo usado). */
function absoluteSpeech(montage: EpisodeMontage, span: ClipSpan, a: ClipAudioAnalysis | undefined): [number, number][] {
  if (!a?.has_audio) return [];
  const c = montage.clips[span.index];
  const speed = c.speed && c.speed > 0 ? c.speed : 1;
  const out: [number, number][] = [];
  for (const [s, e] of a.speech) {
    const cs = Math.max(s, c.in);
    const ce = Math.min(e, c.out);
    if (ce - cs < 0.05) continue;
    out.push([span.from + (cs - c.in) / speed, span.from + (ce - c.in) / speed]);
  }
  return out;
}

/** Como `absoluteSpeech`, pero conservando el texto transcrito de cada ventana. */
function absoluteTagged(montage: EpisodeMontage, span: ClipSpan, a: ClipAudioAnalysis): { s: number; e: number; text: string }[] {
  const c = montage.clips[span.index];
  const speed = c.speed && c.speed > 0 ? c.speed : 1;
  const out: { s: number; e: number; text: string }[] = [];
  a.speech.forEach(([s, e], k) => {
    const cs = Math.max(s, c.in);
    const ce = Math.min(e, c.out);
    if (ce - cs < 0.05) return;
    out.push({ s: span.from + (cs - c.in) / speed, e: span.from + (ce - c.in) / speed, text: a.texts?.[k] ?? "" });
  });
  return out;
}

/** Palabras normalizadas (minúsculas, sin tildes ni signos). */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Parte de las palabras oídas en una ventana que están en la frase del subtítulo (0..1). */
export function textMatch(heard: string, line: string): number {
  const h = words(heard);
  if (!h.length) return 0;
  const l = words(line);
  const set = new Set(l);
  const hit = h.filter((w) => set.has(w) || (w.length >= 4 && l.some((x) => x.length >= 4 && (x.startsWith(w) || w.startsWith(x))))).length;
  return hit / h.length;
}

/**
 * Asigna las ventanas con palabras a las frases del clip, en orden: cada ventana va a la frase (la actual o
 * una de las dos siguientes) cuyo texto mejor contiene lo que se oye. Lo que no se parece a ninguna antes de
 * la primera frase se ignora (un «mm», una respiración); después, se suma a la frase en curso.
 */
export function assignByText(windows: { s: number; e: number; text: string }[], texts: string[]): ([number, number] | null)[] {
  const groups: ([number, number] | null)[] = texts.map(() => null);
  let cur = 0;
  let started = false;
  for (const w of windows) {
    let best = -1;
    let bestScore = 0;
    for (let j = cur; j < Math.min(texts.length, cur + 3); j++) {
      const sc = textMatch(w.text, texts[j]);
      if (sc > bestScore + 1e-9) {
        bestScore = sc;
        best = j;
      }
    }
    if (best < 0) {
      if (!started) continue;
      best = cur;
    }
    cur = best;
    started = true;
    const g = groups[cur];
    groups[cur] = g ? [Math.min(g[0], w.s), Math.max(g[1], w.e)] : [w.s, w.e];
  }
  return groups;
}

/** Une ventanas separadas por menos de `gap` segundos. */
export function mergeWindows(w: [number, number][], gap: number): [number, number][] {
  const sorted = w.slice().sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s - last[1] <= gap) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

function clipIndexAt(spans: ClipSpan[], t: number): number {
  const i = spans.findIndex((s) => t >= s.from - 1e-6 && t < s.to - 1e-6);
  return i >= 0 ? i : spans.length - 1;
}

/** Reparte `k` frases en las ventanas de voz de un clip: corta por los k-1 silencios más largos. */
function splitWindows(w: [number, number][], k: number, texts: string[]): [number, number][] {
  if (k <= 1) return [[w[0][0], w[w.length - 1][1]]];
  if (w.length >= k) {
    const gaps = w.slice(1).map((x, i) => ({ i, g: x[0] - w[i][1] }));
    const cuts = gaps.sort((a, b) => b.g - a.g).slice(0, k - 1).map((x) => x.i).sort((a, b) => a - b);
    const groups: [number, number][] = [];
    let start = 0;
    for (const c of cuts) {
      groups.push([w[start][0], w[c][1]]);
      start = c + 1;
    }
    groups.push([w[start][0], w[w.length - 1][1]]);
    return groups;
  }
  // Menos ventanas que frases: reparte el tramo con voz por nº de caracteres.
  const s = w[0][0];
  const e = w[w.length - 1][1];
  const total = texts.reduce((n, t) => n + Math.max(1, t.length), 0);
  let acc = s;
  return texts.map((t) => {
    const d = ((e - s) * Math.max(1, t.length)) / total;
    const seg: [number, number] = [acc, acc + d];
    acc += d;
    return seg;
  });
}

/**
 * Ajusta subtítulos y narración al audio real. `analyses[i]` corresponde a `montage.clips[i]`
 * (undefined = clip no medido: se deja como estaba).
 */
export function syncVoices(montage: EpisodeMontage, analyses: (ClipAudioAnalysis | undefined)[]): VoiceSyncResult {
  const warnings: string[] = [];
  const conflicts: string[] = [];
  const spans = clipSpans(montage);
  const total = spans.length ? spans[spans.length - 1].to : 0;

  // Clips sin pista de audio: ni diálogo ni efectos propios (Seedance a veces lo devuelve así).
  analyses.forEach((a, i) => {
    if (a && !a.has_audio) warnings.push(`Clip ${i + 1}: el vídeo no trae pista de audio (sin efectos ni sonido propio).`);
  });

  // 1. SUBTÍTULOS → voz real de su clip.
  const byClip = new Map<number, MontageSubtitle[]>();
  for (const s of montage.subtitles) {
    const own = s.shot_id ? montage.clips.findIndex((c) => c.shot_id === s.shot_id) : -1;
    const i = own >= 0 ? own : clipIndexAt(spans, s.from + 0.01);
    byClip.set(i, [...(byClip.get(i) ?? []), s]);
  }
  const dialogueWindows: [number, number][] = [];
  const subtitles: MontageSubtitle[] = [];
  for (const [i, subs] of [...byClip.entries()].sort((a, b) => a[0] - b[0])) {
    const ordered = subs.slice().sort((a, b) => a.from - b.from);
    const a = analyses[i];
    const span = spans[i];
    const voice = mergeWindows(absoluteSpeech(montage, span, a), 0.45);
    if (!a) {
      subtitles.push(...ordered);
      continue;
    }
    if (!voice.length) {
      warnings.push(`Clip ${i + 1}: tiene subtítulo pero no se detecta voz en su audio; se deja con su duración estimada.`);
      for (const s of ordered) {
        const est = Math.min(span.to - span.from, 0.8 + s.text.length / 15);
        subtitles.push({ ...s, from: round(span.from + 0.2), to: round(Math.min(span.to, span.from + 0.2 + est)) });
      }
      continue;
    }
    // Con transcripción: si se reconoce alguna frase del clip, cada una va donde se oye su texto y las
    // ventanas sin palabras (pitidos, estática, golpes) se descartan. Si no se reconoce ninguna, el clip
    // sigue como siempre (envolvente): una transcripción vacía no prueba que no haya voz (gpt_transcribe
    // devuelve a veces vacío con exclamaciones cortas como «¡Ha vuelto!»).
    if (a.texts) {
      // Cualquier letra cuenta (el transcriptor a veces devuelve un nombre corto en otro alfabeto).
      const spoken = absoluteTagged(montage, span, a).filter((w) => /\p{L}/u.test(w.text));
      const groups = spoken.length ? assignByText(spoken, ordered.map((s) => s.text)) : [];
      if (groups.some(Boolean)) {
        dialogueWindows.push(...mergeWindows(spoken.map((w) => [w.s, w.e] as [number, number]), 0.45));
        let prevEnd = span.from;
        ordered.forEach((s, k) => {
          const g = groups[k];
          if (!g) {
            // No se reconoce en el audio: va detrás de la frase anterior con su duración estimada.
            const est = 0.8 + s.text.length / 15;
            const from = Math.min(prevEnd + 0.1, Math.max(span.from, span.to - 1));
            const to = Math.min(span.to, from + est);
            warnings.push(`Clip ${i + 1}: no se reconoce «${s.text.slice(0, 40)}» en su audio; el subtítulo va estimado.`);
            subtitles.push({ ...s, from: round(from), to: round(to) });
            prevEnd = to;
            return;
          }
          const from = Math.max(span.from, g[0] - 0.1);
          const to = Math.min(span.to, Math.max(g[1] + 0.35, from + 1.0));
          subtitles.push({ ...s, from: round(from), to: round(to) });
          prevEnd = g[1];
        });
        continue;
      }
    }
    dialogueWindows.push(...voice);
    const groups = splitWindows(voice, ordered.length, ordered.map((s) => s.text));
    ordered.forEach((s, k) => {
      const [gs, ge] = groups[k];
      const from = Math.max(span.from, gs - 0.1);
      const to = Math.min(span.to, Math.max(ge + 0.35, from + 1.0));
      subtitles.push({ ...s, from: round(from), to: round(to) });
    });
    // Frase cortada: la voz llega al final del tramo usado del clip.
    const c = montage.clips[i];
    const lastEnd = voice[voice.length - 1][1];
    if (span.to - lastEnd < 0.08 && a.speech.some(([, e]) => e > c.out + 0.05)) {
      warnings.push(`Clip ${i + 1}: la frase sigue después del recorte (out ${c.out} s); puede oírse cortada.`);
    }
  }
  subtitles.sort((a, b) => a.from - b.from);
  // Sin solapes entre subtítulos seguidos.
  for (let k = 1; k < subtitles.length; k++) {
    if (subtitles[k].from < subtitles[k - 1].to) subtitles[k - 1] = { ...subtitles[k - 1], to: round(subtitles[k].from) };
  }

  // 2. NARRACIÓN → audio real, en hueco libre de diálogo y de otras narraciones.
  const blocked: [number, number][] = dialogueWindows.map(([s, e]) => [s - NARRATION_TAIL_GAP_S, e + VOICE_PAUSE_S]);
  const overlapOf = (s: number, e: number) =>
    blocked.reduce((n, [bs, be]) => n + Math.max(0, Math.min(e, be) - Math.max(s, bs)), 0);
  const narration: MontageNarration[] = [];
  for (const n of montage.narration.slice().sort((a, b) => a.from - b.from)) {
    const dur = n.asset?.duration_seconds && n.asset.duration_seconds > 0
      ? n.asset.duration_seconds
      : Math.max(1, n.text.length / NARRATION_CPS);
    const desired = n.from;
    // Hasta 6 s antes: «Los guiaba Aeron.» (E1) tenía hueco 3 s antes de su sitio y con 3 s de margen
    // se quedaba pisando a Aeron. El coste ya prefiere lo más cercano.
    const lo = Math.max(0, desired - 6);
    const hi = Math.max(lo, Math.min(total - dur, desired + 4));
    let best = desired;
    let bestCost = Infinity;
    for (let t = lo; t <= hi + 1e-6; t += 0.05) {
      // Primero que no pise nada; a igualdad, lo más cerca del sitio previsto (adelantar penaliza más).
      const ov = overlapOf(t, t + dur);
      const cost = ov * 100 + Math.abs(t - desired) * (t < desired ? 1.5 : 1);
      if (cost < bestCost) {
        bestCost = cost;
        best = t;
      }
    }
    const from = round(Math.max(0, best));
    const to = round(from + dur);
    const ov = overlapOf(from, to);
    if (ov > 0.05) {
      conflicts.push(
        `Narración «${n.text.slice(0, 40)}…» (${dur.toFixed(1)} s) no cabe sin pisar el diálogo cerca de ${desired.toFixed(1)} s (${ov.toFixed(1)} s de solape): acórtala, muévela a otro plano o alarga el plano.`,
      );
    }
    narration.push({ ...n, from, to });
    blocked.push([from - VOICE_PAUSE_S, to + VOICE_PAUSE_S]);
  }

  return { montage: { ...montage, subtitles, narration }, warnings, conflicts };
}
