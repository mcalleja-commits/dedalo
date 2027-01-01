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
  /**
   * Ventanas de voz SIN unir (la envolvente fina), para situar cada palabra de un tramo transcrito en los
   * momentos con voz y no en sus silencios. Ausente: se reparte el tramo entero.
   */
  voiced?: [number, number][];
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
/** El subtítulo se queda este tiempo tras la última palabra (skill video-motion: voz medida + 0,35 s). */
export const SUBTITLE_TAIL_S = 0.35;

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
function absoluteTagged(montage: EpisodeMontage, span: ClipSpan, a: ClipAudioAnalysis): TaggedWindow[] {
  const c = montage.clips[span.index];
  const speed = c.speed && c.speed > 0 ? c.speed : 1;
  const abs = (t: number) => span.from + (t - c.in) / speed;
  const out: TaggedWindow[] = [];
  a.speech.forEach(([s, e], k) => {
    const cs = Math.max(s, c.in);
    const ce = Math.min(e, c.out);
    if (ce - cs < 0.05) return;
    const voiced = (a.voiced ?? [])
      .map(([vs, ve]) => [Math.max(vs, cs), Math.min(ve, ce)] as [number, number])
      .filter(([vs, ve]) => ve - vs > 0.03)
      .map(([vs, ve]) => [abs(vs), abs(ve)] as [number, number]);
    out.push({ s: abs(cs), e: abs(ce), text: a.texts?.[k] ?? "", voiced: voiced.length ? voiced : undefined });
  });
  return out;
}

export interface TaggedWindow {
  s: number;
  e: number;
  text: string;
  /** Tramos con voz dentro de [s, e] (tiempo del episodio). */
  voiced?: [number, number][];
}

/** Dos palabras normalizadas «son la misma» (igual, o prefijo de ≥ 4 letras: «arconte»/«arcontes»). */
function sameWord(a: string, b: string): boolean {
  return a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
}

/**
 * Sitúa cada frase del clip en el audio, PALABRA A PALABRA (24-12-2026). Un tramo transcrito puede traer
 * varias frases («¡Baila! Ha vuelto a bailar. Ni una palabra del guante…»): asignar el tramo entero a la
 * frase que más se le parece dejaba la otra «sin reconocer» y su subtítulo, estimado, acababa aplastado.
 * Aquí cada palabra oída tiene un momento (su posición en el texto del tramo repartida sobre los tramos
 * con voz, sin contar silencios) y se alinean en orden las palabras del guion con las oídas (subsecuencia
 * común más larga). Cada frase va de su primera a su última palabra encontrada; las que no se encuentran,
 * a los tramos con voz que quedan libres entre la anterior y la siguiente (o null si no hay ninguno).
 */
export function alignLinesToWords(windows: TaggedWindow[], texts: string[]): ([number, number] | null)[] {
  // Palabras oídas con su momento.
  const heard: { w: string; s: number; e: number }[] = [];
  for (const win of windows) {
    const ws = words(win.text);
    if (!ws.length) continue;
    const parts = win.voiced?.length ? win.voiced : [[win.s, win.e] as [number, number]];
    const voicedTotal = parts.reduce((n, [a, b]) => n + (b - a), 0) || win.e - win.s;
    const at = (f: number) => {
      // f = fracción (0..1) del tiempo con voz → segundo del episodio.
      let left = f * voicedTotal;
      for (const [a, b] of parts) {
        if (left <= b - a + 1e-9) return a + left;
        left -= b - a;
      }
      return parts[parts.length - 1][1];
    };
    const chars = ws.reduce((n, w) => n + w.length + 1, 0);
    let acc = 0;
    for (const w of ws) {
      const f0 = acc / chars;
      acc += w.length + 1;
      heard.push({ w, s: at(f0), e: at(acc / chars) });
    }
  }
  const script: { w: string; line: number }[] = [];
  texts.forEach((t, line) => words(t).forEach((w) => script.push({ w, line })));
  // Subsecuencia común más larga (en orden).
  const n = script.length, m = heard.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = sameWord(script[i].w, heard[j].w) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const hits: { w: string; s: number; e: number }[][] = texts.map(() => []);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (sameWord(script[i].w, heard[j].w) && dp[i][j] === dp[i + 1][j + 1] + 1) { hits[script[i].line].push(heard[j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  // Una frase cuenta como encontrada con 2 palabras, o con 1 que no sea un monosílabo suelto («a», «de»).
  const groups: ([number, number] | null)[] = hits.map((h) =>
    h.length >= 2 || h.some((x) => x.w.length >= 3) ? [h[0].s, h[h.length - 1].e] : null,
  );
  snapToPauses(windows, groups, texts);
  // Las no encontradas: tramos con voz libres entre la anterior y la siguiente encontradas.
  const voicedAll = windows.flatMap((w) => (w.voiced?.length ? w.voiced : [[w.s, w.e] as [number, number]]));
  const lo = windows.length ? windows[0].s : 0;
  const hi = windows.length ? windows[windows.length - 1].e : 0;
  for (let k = 0; k < groups.length; k++) {
    if (groups[k]) continue;
    let prevEnd = lo;
    for (let p = k - 1; p >= 0; p--) if (groups[p]) { prevEnd = groups[p]![1]; break; }
    let nextStart = hi;
    for (let q = k + 1; q < groups.length; q++) if (groups[q]) { nextStart = groups[q]![0]; break; }
    const free = voicedAll
      .map(([a, b]) => [Math.max(a, prevEnd + 0.05), Math.min(b, nextStart - 0.05)] as [number, number])
      .filter(([a, b]) => b - a >= 0.25);
    groups[k] = free.length ? [free[0][0], free[free.length - 1][1]] : null;
  }
  return groups;
}

/**
 * Corta las frases por las PAUSAS reales (24-12-2026). El reparto por letras sitúa mal el corte entre dos
 * frases de un mismo tramo cuando una se dice despacio («¿Qué… soy?» se comía el arranque de «Eres nuestra
 * memoria»). Si un tramo transcrito contiene enteras ≥ 2 frases y tiene al menos tantos trozos con voz
 * como frases, los trozos se reparten ENTEROS y en orden (nunca se parte un trozo con voz), eligiendo el
 * reparto cuya duración por frase más se parece a la que le toca por su texto y que deja las pausas
 * largas entre frases, no dentro.
 */
function snapToPauses(windows: TaggedWindow[], groups: ([number, number] | null)[], texts: string[]): void {
  for (const win of windows) {
    const parts = win.voiced ?? [];
    if (parts.length < 2) continue;
    const inside = groups
      .map((g, k) => ({ g, k }))
      .filter((x): x is { g: [number, number]; k: number } => !!x.g && x.g[0] >= win.s - 1e-6 && x.g[1] <= win.e + 1e-6);
    if (inside.length < 2) continue;
    // Frases consecutivas (si hay un hueco sin encontrar en medio, no se toca).
    if (inside.some((x, i) => i > 0 && x.k !== inside[i - 1].k + 1)) continue;
    const lo = inside[0].g[0] - 0.3;
    const hi = inside[inside.length - 1].g[1] + 0.3;
    const own = parts.filter(([a, b]) => (a + b) / 2 >= lo && (a + b) / 2 <= hi);
    const L = inside.length;
    const P = own.length;
    if (P < L) continue;
    const dur = own.map(([a, b]) => b - a);
    const total = dur.reduce((n, d) => n + d, 0);
    const chars = inside.map((x) => Math.max(1, words(texts[x.k]).join("").length));
    const charSum = chars.reduce((n, c) => n + c, 0);
    const want = chars.map((c) => (total * c) / charSum);
    // best[l][p] = coste mínimo de repartir los p primeros trozos en las l primeras frases.
    const best: number[][] = Array.from({ length: L + 1 }, () => new Array(P + 1).fill(Infinity));
    const from: number[][] = Array.from({ length: L + 1 }, () => new Array(P + 1).fill(-1));
    best[0][0] = 0;
    for (let l = 1; l <= L; l++)
      for (let p = l; p <= P - (L - l); p++)
        for (let q = l - 1; q < p; q++) {
          if (best[l - 1][q] === Infinity) continue;
          let d = 0;
          let gaps = 0;
          for (let r = q; r < p; r++) {
            d += dur[r];
            if (r > q) gaps += (own[r][0] - own[r - 1][1]) ** 2;
          }
          // Las pausas DENTRO de una frase cuestan: entre turnos de una conversación suele haber más pausa.
          const c = best[l - 1][q] + (d - want[l - 1]) ** 2 + gaps;
          if (c < best[l][p]) { best[l][p] = c; from[l][p] = q; }
        }
    if (best[L][P] === Infinity) continue;
    let p = P;
    for (let l = L; l >= 1; l--) {
      const q = from[l][p];
      groups[inside[l - 1].k] = [own[q][0], own[p - 1][1]];
      p = q;
    }
  }
  // Extremos: una frase que empieza o acaba DENTRO de un trozo con voz se lleva el trozo entero
  // (salvo que la vecina también lo use).
  const voicedAll = windows.flatMap((w) => w.voiced ?? []);
  groups.forEach((g, k) => {
    if (!g) return;
    const prev = groups.slice(0, k).reverse().find(Boolean);
    const next = groups.slice(k + 1).find(Boolean);
    const sp = voicedAll.find(([a, b]) => g[0] > a + 1e-6 && g[0] < b);
    if (sp && (!prev || prev[1] <= sp[0] + 1e-6)) g[0] = sp[0];
    const ep = voicedAll.find(([a, b]) => g[1] > a && g[1] < b - 1e-6);
    if (ep && (!next || next[0] >= ep[1] - 1e-6)) g[1] = ep[1];
  });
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
  // Los subtítulos de las voces en off los rehace el render con su audio (`narrationSubtitles`).
  for (const s of montage.subtitles.filter((x) => !x.narration_id)) {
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
      const tagged = absoluteTagged(montage, span, a);
      const spoken = tagged.filter((w) => /\p{L}/u.test(w.text));
      const texts = ordered.map((s) => s.text);
      const hitAny = spoken.length ? alignLinesToWords(spoken, texts).some(Boolean) : false;
      if (hitAny) {
        // Con las ventanas sin palabras también: una exclamación que el transcriptor deja vacía
        // («¡Ha vuelto!») ocupa su hueco de voz entre las frases encontradas.
        const groups = alignLinesToWords(tagged, texts);
        // Solo los tramos donde de verdad suena voz dentro de cada ventana transcrita (30-12-2026): el
        // transcriptor estira la última palabra hasta el final del segmento («Gracias, Brooks.» ocupaba 8 s
        // con la foto en silencio), y la voz en off no encontraba hueco aunque lo había.
        dialogueWindows.push(...mergeWindows(spoken.flatMap((w) => (w.voiced?.length ? w.voiced : [[w.s, w.e] as [number, number]])), 0.45));
        const placed: { s: MontageSubtitle; from: number; to: number; speechEnd: number; voice: [number, number] | null }[] = [];
        let prevEnd = span.from;
        ordered.forEach((s, k) => {
          const g = groups[k];
          if (!g) {
            // Ni se oye ni queda voz libre (una voz muy baja, p. ej. por un altavoz): centrada en el hueco
            // entre la anterior y la siguiente encontradas, con su duración estimada.
            const est = 0.8 + s.text.length / 15;
            const nextG = groups.slice(k + 1).find(Boolean);
            const gapEnd = nextG ? nextG[0] : span.to;
            const centered = prevEnd + 0.1 + Math.max(0, (gapEnd - prevEnd - 0.1 - est) / 2);
            const from = Math.min(nextG ? centered : prevEnd + 0.1, Math.max(span.from, span.to - 1));
            const to = Math.min(span.to, from + est);
            warnings.push(`Clip ${i + 1}: no se reconoce «${s.text.slice(0, 40)}» en su audio; el subtítulo va estimado.`);
            placed.push({ s, from, to, speechEnd: to, voice: null });
            prevEnd = to;
            return;
          }
          const from = Math.max(span.from, g[0]);
          placed.push({ s, from, to: Math.min(span.to, g[1] + SUBTITLE_TAIL_S), speechEnd: g[1], voice: g });
          prevEnd = g[1];
        });
        // Como el skill video-motion (31-12-2026): el subtítulo está en pantalla MIENTRAS suena su voz, de su
        // primera a su última palabra + SUBTITLE_TAIL_S. Antes se alargaba hasta un tiempo mínimo de lectura y
        // se quedaba en pantalla con el personaje ya callado. Nunca dos a la vez.
        placed.forEach((p, k) => {
          const next = placed[k + 1];
          const to = next ? Math.max(Math.min(p.to, next.from - 0.04), Math.min(p.speechEnd, next.from)) : p.to;
          // Tramo EXACTO de la voz (el doblaje coloca ahí su toma). Sin voz reconocida, el estimado.
          const [vf, vt] = p.voice ?? [p.from, p.to];
          subtitles.push({ ...p.s, from: round(p.from), to: round(Math.max(to, p.from + 0.3)), voice_from: round(vf), voice_to: round(vt) });
        });
        continue;
      }
    }
    dialogueWindows.push(...voice);
    const groups = splitWindows(voice, ordered.length, ordered.map((s) => s.text));
    ordered.forEach((s, k) => {
      const [gs, ge] = groups[k];
      const from = Math.max(span.from, gs);
      const to = Math.min(span.to, ge + SUBTITLE_TAIL_S);
      subtitles.push({ ...s, from: round(from), to: round(to), voice_from: round(gs), voice_to: round(ge) });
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
