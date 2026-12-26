/**
 * Doblajes (ver docs/doblaje-y-voces.md): idiomas disponibles, nombres en castellano, estado de cada
 * frase en un idioma, recuentos por idioma y por episodio, y el encaje de duración de la toma doblada.
 * Funciones puras: las usan el panel «Doblajes», el reproductor y el montaje.
 */
import { isActiveJobStatus, type DialogueLine, type Job, type LineTranslation, type SeriesDub, type SeriesGraph, type SeriesLanguage, type StoryNode, type Translation, type TranslationEntity, type TranslationField } from "@/lib/types";
import type { ToolOutcome } from "@/lib/tools-client";
import { dubLanguages, seriesLanguages } from "@/lib/i18n/languages";
import type { Tone } from "@/components/ui/primitives";

// ───────────────────────── Idiomas ─────────────────────────

/** Idiomas que XTTS-v2 sabe hablar, con el BCP-47 con el que se crea el doblaje. Los más pedidos primero. */
export const DUB_LANGUAGES: { code: string; name: string }[] = [
  { code: "en-US", name: "Inglés" },
  { code: "es-ES", name: "Español" },
  { code: "fr-FR", name: "Francés" },
  { code: "de-DE", name: "Alemán" },
  { code: "it-IT", name: "Italiano" },
  { code: "pt-BR", name: "Portugués" },
  { code: "ar-SA", name: "Árabe" },
  { code: "cs-CZ", name: "Checo" },
  { code: "zh-CN", name: "Chino" },
  { code: "ko-KR", name: "Coreano" },
  { code: "hi-IN", name: "Hindi" },
  { code: "hu-HU", name: "Húngaro" },
  { code: "ja-JP", name: "Japonés" },
  { code: "nl-NL", name: "Neerlandés" },
  { code: "pl-PL", name: "Polaco" },
  { code: "ru-RU", name: "Ruso" },
  { code: "tr-TR", name: "Turco" },
];

/** «fr-FR» → «fr». */
export function primaryTag(code: string | null | undefined): string {
  return (code ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

/** ¿Mismo idioma? (fr-FR y fr-CA, sí; el chino se compara entero). */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return primaryTag(a) === primaryTag(b);
}

/** Nombre del idioma en castellano («fr-FR» → «Francés»). */
export function languageName(code: string | null | undefined): string {
  if (!code) return "Idioma";
  const known = DUB_LANGUAGES.find((l) => l.code.toLowerCase() === code.toLowerCase()) ?? DUB_LANGUAGES.find((l) => sameLanguage(l.code, code));
  if (known) return known.name;
  try {
    const name = new Intl.DisplayNames(["es"], { type: "language" }).of(code);
    if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    /* código raro: se enseña tal cual */
  }
  return code;
}

/** Etiqueta corta del idioma («fr-FR» → «FR»). */
export function languageShort(code: string | null | undefined): string {
  return primaryTag(code).toUpperCase() || "—";
}

/** Idiomas que se pueden añadir: los de XTTS-v2 menos el original de la serie y los ya creados. */
export function availableLanguages(original: string | null | undefined, dubs: Pick<SeriesDub, "lang">[]): { code: string; name: string }[] {
  return DUB_LANGUAGES.filter((l) => !sameLanguage(l.code, original) && !dubs.some((d) => sameLanguage(d.lang, l.code)));
}

// ───────────────────────── Estado de una frase ─────────────────────────

export type LineDubStateId = "untranslated" | "text" | "voicing" | "voiced" | "check" | "stale" | "failed";

export const LINE_DUB_STATE: Record<LineDubStateId, { label: string; tone: Tone }> = {
  untranslated: { label: "Sin traducir", tone: "neutral" },
  text: { label: "Sin voz", tone: "neutral" },
  voicing: { label: "Generando voz", tone: "info" },
  voiced: { label: "Con voz", tone: "success" },
  check: { label: "Revisar", tone: "warning" },
  stale: { label: "Texto cambiado", tone: "warning" },
  failed: { label: "Ha fallado", tone: "danger" },
};

/** Trabajo de voz en marcha de una frase en un idioma (`target: { entity: "line_dub", id, slot: lang }`). */
export function activeLineDubJob(jobs: Job[], lineId: string, lang: string): Job | undefined {
  return jobs.find((j) => j.target?.entity === "line_dub" && j.target.id === lineId && j.target.slot === lang && isActiveJobStatus(j.status));
}

export function lineDubState(line: DialogueLine, lang: string, jobs: Job[]): LineDubStateId {
  const t = line.translations?.[lang];
  if (!t?.text?.trim()) return "untranslated";
  if (t.status === "voicing" || activeLineDubJob(jobs, line.id, lang)) return "voicing";
  if (t.status === "failed") return "failed";
  if (t.audio_url) {
    if (t.voiced_text != null && t.voiced_text.trim() !== t.text.trim()) return "stale";
    if (t.qa && t.qa.ok === false) return "check";
    return "voiced";
  }
  return "text";
}

/** ¿Hay que (re)generar su voz? Traducida y sin toma buena: sin voz, fallida o con el texto cambiado. */
export function needsVoice(state: LineDubStateId): boolean {
  return state === "text" || state === "failed" || state === "stale";
}

// ───────────────────────── Encaje de duración ─────────────────────────

/** La toma doblada se acelera hasta 1,15×; si dura más que eso respecto a la original, hay que avisar. */
export const DUB_MAX_STRETCH = 1.15;

export interface DubFit {
  /** Duración de la frase original (s), medida en la voz aislada. null = aún no se ha medido. */
  original: number | null;
  /** Duración de la toma doblada (s). null = aún sin voz. */
  dubbed: number | null;
  ratio: number | null;
  /** La doblada dura más de 1,15× la original. */
  tooLong: boolean;
  /** La original se estimó por el guion (no se oyó): el encaje es orientativo. */
  estimated: boolean;
}

export function dubFit(line: DialogueLine, t: LineTranslation | null | undefined): DubFit {
  const timing = line.timing;
  const original = timing && timing.end > timing.start ? timing.end - timing.start : null;
  const dubbed = t?.audio_url && t.duration && t.duration > 0 ? t.duration : null;
  const ratio = original && dubbed ? dubbed / original : null;
  return { original, dubbed, ratio, tooLong: ratio != null && ratio > DUB_MAX_STRETCH, estimated: timing?.source === "estimate" };
}

/** 2.43 → «2,4 s». */
export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  return `${sec.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
}

// ───────────────────────── Recuentos ─────────────────────────

export interface DubCounts {
  lines: number;
  translated: number;
  /** Con una toma buena (al día y comprobada). */
  voiced: number;
  voicing: number;
  /** Ha fallado o la comprobación no coincide. */
  failed: number;
  /** Traducidas que necesitan voz (sin voz, fallidas o con el texto cambiado). */
  pendingVoice: number;
  /** Tomas que duran más de 1,15× la original. */
  tooLong: number;
}

export function dubCounts(lines: DialogueLine[], lang: string, jobs: Job[]): DubCounts {
  const c: DubCounts = { lines: lines.length, translated: 0, voiced: 0, voicing: 0, failed: 0, pendingVoice: 0, tooLong: 0 };
  for (const l of lines) {
    const s = lineDubState(l, lang, jobs);
    if (s !== "untranslated") c.translated++;
    if (s === "voiced") c.voiced++;
    if (s === "voicing") c.voicing++;
    if (s === "failed" || s === "check") c.failed++;
    if (needsVoice(s)) c.pendingVoice++;
    if (dubFit(l, l.translations?.[lang]).tooLong) c.tooLong++;
  }
  return c;
}

/** Frases de un episodio en orden. */
export function episodeLines(graph: SeriesGraph, nodeId: string): DialogueLine[] {
  return graph.lines.filter((l) => l.node_id === nodeId).sort((a, b) => a.order_index - b.order_index);
}

/** Render del episodio en ese idioma (null si aún no se ha montado). */
export function dubOutput(node: StoryNode, lang: string) {
  const out = node.montage?.outputs?.[lang];
  return out?.url ? out : null;
}

/** ¿El episodio tiene montaje final en el original? (sin él no se puede montar el doblaje). */
export function hasOriginalMontage(node: StoryNode): boolean {
  const out = node.montage?.output;
  return !!out?.url && out.mode === "final";
}

/** Render final en marcha del episodio en ese idioma (`merge` con `payload.lang`). Sin `lang`, el original. */
export function activeRenderJob(jobs: Job[], nodeId: string, lang: string | null): Job | undefined {
  return jobs.find((j) => {
    if (j.node_id !== nodeId || j.kind !== "merge" || !isActiveJobStatus(j.status)) return false;
    const p = (j.payload ?? {}) as { mode?: string; lang?: string | null };
    return p.mode === "final" && (lang ? p.lang === lang : !p.lang);
  });
}

/** Idiomas con algún episodio montado (para los selectores del reproductor y del montaje). */
export function dubbedLanguages(graph: SeriesGraph): string[] {
  const set = new Set<string>();
  for (const n of graph.nodes) for (const [lang, out] of Object.entries(n.montage?.outputs ?? {})) if (out?.url) set.add(lang);
  const order = seriesDubs(graph).map((d) => d.lang);
  return [...set].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || languageName(a).localeCompare(languageName(b), "es"));
}

// ───────────────────────── Estado del idioma ─────────────────────────

// ───────────────────────── Idiomas de la serie ─────────────────────────

/** Doblajes de la serie (`graph.languages` con `role: "dub"`), en orden de creación. */
export function seriesDubs(graph: Pick<SeriesGraph, "languages">): SeriesDub[] {
  return dubLanguages(graph.languages ?? []);
}

/** Idioma original (si la serie es anterior al multidioma, una fila virtual desde `series.language`). */
export function originalLanguage(graph: Pick<SeriesGraph, "series" | "languages">): SeriesLanguage {
  return seriesLanguages(graph.series, graph.languages ?? []).find((l) => l.role === "original")!;
}

/** Traducción de un texto de cara al espectador (ficha, temporada, episodio) en un idioma. */
export function findTranslation(graph: Pick<SeriesGraph, "translations">, lang: string, entity: TranslationEntity, entityId: string, field: TranslationField): Translation | null {
  return (graph.translations ?? []).find((t) => t.lang === lang && t.entity === entity && t.entity_id === entityId && t.field === field) ?? null;
}

export type TextTranslationState = "ok" | "edited" | "stale" | "missing";

/** Falta · desactualizada (el original cambió y no se editó a mano) · corregida · al día. */
export function textTranslationState(t: Translation | null, original: string): TextTranslationState {
  if (!t?.text?.trim()) return "missing";
  if (t.edited) return "edited";
  if ((t.source_text ?? "").trim() !== original.trim()) return "stale";
  return "ok";
}

export type DubStatusId = NonNullable<SeriesLanguage["status"]>;

export const DUB_STATUS: Record<DubStatusId, { label: string; tone: Tone; pulse?: boolean }> = {
  translating: { label: "Traduciendo", tone: "info", pulse: true },
  text: { label: "Texto listo para revisar", tone: "primary" },
  voicing: { label: "Generando voces", tone: "info", pulse: true },
  voiced: { label: "Voces listas", tone: "success" },
  failed: { label: "Ha fallado", tone: "danger" },
};

// ───────────────────────── Errores de las herramientas ─────────────────────────

/** ¿La herramienta aún no existe o no está habilitada para la interfaz? */
export function toolUnavailable(out: Pick<ToolOutcome, "status" | "message">): boolean {
  return out.status === "error" && /no (existe|disponible desde la UI)/i.test(out.message ?? "");
}

/** Mensaje humano para un fallo de herramienta (Sencillo) o el del servidor tal cual (Avanzado). */
export function toolErrorText(out: ToolOutcome, fallback: string, advanced: boolean): string {
  if (toolUnavailable(out)) return "Esta función aún no está disponible. Vuelve a intentarlo en un rato.";
  if (advanced && out.message) return out.message;
  return out.status === "blocked" && out.message ? out.message : fallback;
}
