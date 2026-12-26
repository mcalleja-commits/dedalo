/**
 * La serie COMPLETA en un idioma, tal cual la ve el espectador (portal, export): ficha, portada, temporadas,
 * episodios (con su vídeo en ese idioma y sus subtítulos) y opciones de un film interactivo. Puro: recibe el
 * grafo (`repo.getGraph`). Lo que no está en ese idioma sale en el original y se apunta en `missing`, para
 * que el portal decida (no mezclar idiomas sin saberlo).
 *
 * Dónde está cada cosa de un idioma: ver el comentario de `SeriesLanguage` en lib/types.ts.
 */
import { finalMontageUrl } from "@/lib/playback";
import type { SeriesGraph, SeriesLanguage, Translation, TranslationEntity, TranslationField } from "@/lib/types";
import { coverIsStale, seriesLanguages } from "./languages";
import { episodeVideo, subtitleCues, subtitleLanguages } from "./subtitles";

export interface LocalizedSubtitle {
  from: number;
  to: number;
  text: string;
  speaker?: string | null;
}

export interface LocalizedEpisode {
  id: string;
  code: string;
  season_id: string | null;
  episode_number: number | null;
  title: string | null;
  summary: string | null;
  decision_prompt: string | null;
  ending_label: string | null;
  is_start: boolean;
  is_ending: boolean;
  /** Vídeo del episodio en este idioma (null si no está montado en él). */
  video_url: string | null;
  duration_seconds: number | null;
  /** Idioma del audio de `video_url` (el del doblaje, o el original si se cae a él). */
  video_lang: string | null;
  /** Subtítulos del vídeo EN ESTE IDIOMA (tiempos del vídeo que se ve; el original subtitulado si no hay doblaje). */
  subtitles: LocalizedSubtitle[];
  /** Pistas de subtítulos disponibles para este vídeo (idioma → URL WebVTT), la de este idioma primero. */
  subtitle_tracks: { lang: string; url: string }[];
  /** Los subtítulos van ya dibujados en el vídeo (montajes antiguos; los nuevos van limpios con pistas). */
  subtitles_burned: boolean;
  choices: { id: string; to_node_id: string; label: string }[];
}

export interface LocalizedSeries {
  series_id: string;
  lang: string;
  role: SeriesLanguage["role"];
  original_lang: string;
  published: boolean;
  /** Todos los idiomas de la serie (para el selector del portal). */
  languages: { lang: string; role: SeriesLanguage["role"]; published: boolean }[];
  title: string;
  logline: string | null;
  synopsis: string | null;
  genre: string | null;
  cover_url: string | null;
  age_rating: string | null;
  aspect_ratio: string;
  seasons: { id: string; kind: string; number: number; title: string | null; logline: string | null; cover_url: string | null }[];
  episodes: LocalizedEpisode[];
  /** Lo que se muestra en el idioma original por no estar en este (p. ej. «episode:E3:title», «video:E3», «cover»). */
  missing: string[];
  /** Avisos de calidad (traducción vieja, portada de una original anterior…). */
  warnings: string[];
}

export interface LocalizeOptions {
  /** Si falta el vídeo doblado de un episodio, dar el original (true, por defecto) o null. */
  fallbackVideo?: boolean;
  /** Prefijo absoluto de las URLs de las pistas de subtítulos (p. ej. https://dedalo.x); por defecto, relativas. */
  baseUrl?: string;
}

/** null si la serie no tiene ese idioma. */
export function localizeSeries(graph: SeriesGraph, lang: string, opts: LocalizeOptions = {}): LocalizedSeries | null {
  const { series } = graph;
  const langs = seriesLanguages(series, graph.languages ?? []);
  const row = langs.find((l) => l.lang === lang);
  if (!row) return null;
  const isOriginal = row.role === "original";
  const fallbackVideo = opts.fallbackVideo ?? true;
  const missing: string[] = [];
  const warnings: string[] = [];
  const tr = new Map<string, Translation>();
  if (!isOriginal) for (const t of graph.translations ?? []) if (t.lang === lang) tr.set(`${t.entity}:${t.entity_id}:${t.field}`, t);

  /** Texto en el idioma: traducción, o el original (apuntando la falta si el original no está vacío). */
  const text = (entity: TranslationEntity, id: string, field: TranslationField, original: string | null | undefined, label: string): string | null => {
    const orig = original?.trim() ? original : null;
    if (isOriginal || !orig) return orig;
    const t = tr.get(`${entity}:${id}:${field}`);
    if (!t?.text.trim()) {
      missing.push(`${label}:${field}`);
      return orig;
    }
    if (!t.edited && (t.source_text ?? "").trim() !== orig.trim()) warnings.push(`${label}:${field}: la traducción es de un texto original anterior`);
    return t.text;
  };

  let cover: string | null = series.cover_url ?? null;
  if (!isOriginal) {
    if (row.cover_url) {
      cover = row.cover_url;
      if (coverIsStale(row, series.cover_url)) warnings.push("cover: es de una portada original anterior");
    } else if (series.cover_url) missing.push("cover");
  }

  const nodes = graph.nodes
    .slice()
    .sort((a, b) => (a.episode_number ?? 1e9) - (b.episode_number ?? 1e9) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const episodes: LocalizedEpisode[] = nodes.map((n) => {
    const label = `episode:${n.code}`;
    const m = n.montage ?? null;
    const video = episodeVideo(n, lang, series.language, fallbackVideo);
    if (!isOriginal && video.source !== "dub" && finalMontageUrl(n)) missing.push(`video:${n.code}`);
    const nodeLines = graph.lines.filter((l) => l.node_id === n.id);
    const videoLang = video.lang ?? series.language;
    const sub = video.url ? subtitleCues(n, nodeLines, { videoLang, subLang: lang, originalLang: series.language }) : { cues: [], missing: 0 };
    if (sub.missing) missing.push(`subtitles:${n.code}`);
    const trackLangs = video.url ? subtitleLanguages(n, nodeLines, videoLang, series.language, langs.map((l) => l.lang)) : [];
    // La pista de este idioma primero (si está completa; si no, `subtitles` ya la da con lo que falte en el original).
    const ordered = trackLangs.includes(lang) ? [lang, ...trackLangs.filter((l) => l !== lang)] : trackLangs;
    const subtitle_tracks = ordered.map((l) => ({
      lang: l,
      url: `${opts.baseUrl ?? ""}/api/series/${series.id}/episodes/${n.id}/subtitles?video=${encodeURIComponent(videoLang)}&lang=${encodeURIComponent(l)}`,
    }));
    return {
      id: n.id,
      code: n.code,
      season_id: n.season_id ?? null,
      episode_number: n.episode_number ?? null,
      title: text("episode", n.id, "title", n.title, label),
      summary: text("episode", n.id, "summary", n.summary, label),
      decision_prompt: text("episode", n.id, "decision_prompt", n.decision_prompt, label),
      ending_label: text("episode", n.id, "ending_label", n.ending_label, label),
      is_start: n.is_start,
      is_ending: n.is_ending,
      video_url: video.url,
      duration_seconds: video.duration_seconds,
      video_lang: video.lang,
      subtitles: sub.cues,
      subtitle_tracks,
      subtitles_burned: m?.mix?.burn_subtitles === true,
      choices: graph.choices
        .filter((c) => c.from_node_id === n.id)
        .map((c) => ({ id: c.id, to_node_id: c.to_node_id, label: text("choice", c.id, "label", c.label, `choice:${n.code}`) ?? c.label })),
    };
  });

  return {
    series_id: series.id,
    lang,
    role: row.role,
    original_lang: series.language,
    published: !!row.published,
    languages: langs.map((l) => ({ lang: l.lang, role: l.role, published: !!l.published })),
    title: text("series", series.id, "title", series.title, "series") ?? series.title,
    logline: text("series", series.id, "logline", series.logline, "series"),
    synopsis: text("series", series.id, "synopsis", series.synopsis, "series"),
    genre: text("series", series.id, "genre", series.genre, "series"),
    cover_url: cover,
    age_rating: series.age_rating ?? null,
    aspect_ratio: series.aspect_ratio,
    seasons: (graph.seasons ?? []).map((s) => ({
      id: s.id,
      kind: s.kind,
      number: s.number,
      title: text("season", s.id, "title", s.title, `season:${s.number}`),
      logline: text("season", s.id, "logline", s.logline, `season:${s.number}`),
      cover_url: s.cover_url ?? null,
    })),
    episodes,
    missing,
    warnings,
  };
}
