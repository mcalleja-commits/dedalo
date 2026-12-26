/**
 * Vídeo y subtítulos de un episodio por idioma (24-12-2026). Puro.
 *
 * El vídeo maestro va LIMPIO (sin subtítulos dibujados, ver `burn_subtitles`) y los subtítulos son pistas:
 * el espectador ve la serie en un idioma (audio) con los subtítulos en ese idioma, o en otro.
 * - Vídeo del idioma: el doblaje montado (`montage.outputs[lang]`) o, si no hay, el original (`montage.output`).
 * - Tiempos de los subtítulos: los del vídeo que se ve (original → `montage.subtitles`, medidos en su voz;
 *   doblaje → `outputs[lang].subtitles`, medidos en sus tomas).
 * - Texto: en el idioma pedido, por frase (`line_id`): el original (`line.text` / el del subtítulo), o la
 *   traducción de la frase (`line.translations[lang].text`). Original con subtítulos en francés = los
 *   tiempos del original con el texto francés de cada frase.
 */
import type { DialogueLine, MontageSubtitle, StoryNode } from "@/lib/types";
import { finalMontageUrl } from "@/lib/playback";

export interface Cue {
  from: number;
  to: number;
  text: string;
  speaker?: string | null;
}

export interface EpisodeVideo {
  url: string | null;
  /** Idioma del audio de `url` (null si no hay vídeo). */
  lang: string | null;
  /** "dub" = doblaje montado; "original" = el original (también cuando se cae a él). */
  source: "dub" | "original" | null;
  duration_seconds: number | null;
}

/** Vídeo del episodio para ver la serie en `lang`. `fallback`: sin doblaje montado, el original. */
export function episodeVideo(node: Pick<StoryNode, "montage">, lang: string, originalLang: string, fallback = true): EpisodeVideo {
  if (lang !== originalLang) {
    const out = node.montage?.outputs?.[lang];
    if (out?.url) return { url: out.url, lang, source: "dub", duration_seconds: out.duration_seconds ?? null };
    if (!fallback) return { url: null, lang: null, source: null, duration_seconds: null };
  }
  const url = finalMontageUrl(node);
  const out = node.montage?.output;
  return url
    ? { url, lang: originalLang, source: "original", duration_seconds: out?.duration_seconds ?? null }
    : { url: null, lang: null, source: null, duration_seconds: null };
}

/** Subtítulos (con sus tiempos) del vídeo que se ve en `videoLang`. */
function timedSubtitles(node: Pick<StoryNode, "montage">, videoLang: string, originalLang: string): MontageSubtitle[] {
  const m = node.montage;
  if (!m) return [];
  if (videoLang === originalLang) return m.subtitles ?? [];
  return m.outputs?.[videoLang]?.subtitles ?? [];
}

/**
 * Subtítulos del vídeo en `videoLang` escritos en `subLang`. `missing` = frases sin texto en ese idioma (van
 * en el idioma del vídeo, para no dejar el hueco; el portal puede avisar o no ofrecer la pista).
 */
export function subtitleCues(
  node: Pick<StoryNode, "montage">,
  lines: Pick<DialogueLine, "id" | "text" | "translations">[],
  opts: { videoLang: string; subLang: string; originalLang: string },
): { cues: Cue[]; missing: number } {
  const subs = timedSubtitles(node, opts.videoLang, opts.originalLang).slice().sort((a, b) => a.from - b.from);
  const byId = new Map(lines.map((l) => [l.id, l]));
  let missing = 0;
  const cues = subs.map((s) => {
    let text = s.text;
    if (opts.subLang !== opts.videoLang) {
      const line = s.line_id ? byId.get(s.line_id) : undefined;
      const want = opts.subLang === opts.originalLang ? line?.text : line?.translations?.[opts.subLang]?.text;
      if (want?.trim()) text = want;
      else missing++;
    }
    return { from: s.from, to: s.to, text, speaker: s.speaker ?? null };
  });
  return { cues, missing };
}

/**
 * Idiomas en que se pueden ofrecer subtítulos para el vídeo en `videoLang`: el del vídeo siempre (si tiene
 * subtítulos) y los demás de `langs` con TODAS las frases traducidas.
 */
export function subtitleLanguages(
  node: Pick<StoryNode, "montage">,
  lines: Pick<DialogueLine, "id" | "text" | "translations">[],
  videoLang: string,
  originalLang: string,
  langs: string[],
): string[] {
  const subs = timedSubtitles(node, videoLang, originalLang);
  if (!subs.length) return [];
  return [videoLang, ...langs.filter((l) => l !== videoLang)].filter(
    (l) => l === videoLang || subtitleCues(node, lines, { videoLang, subLang: l, originalLang }).missing === 0,
  );
}

const vttTime = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
};

/** WebVTT (pista `<track>` del navegador y de los portales). */
export function toWebVtt(cues: Cue[]): string {
  const body = cues
    .filter((c) => c.to > c.from && c.text.trim())
    .map((c, i) => `${i + 1}\n${vttTime(c.from)} --> ${vttTime(c.to)}\n${c.text.replace(/\r?\n+/g, "\n").replace(/-->/g, "→").trim()}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}
