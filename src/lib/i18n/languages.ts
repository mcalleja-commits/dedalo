/**
 * Idiomas de una serie (multidioma, 24-12-2026): orden y resolución del original. Puro (sin repo).
 * El modelo está explicado en `SeriesLanguage` (lib/types.ts) y en docs/doblaje-y-voces.md § Modelo multidioma.
 */
import type { Series, SeriesLanguage } from "@/lib/types";

/** Original primero; luego los doblajes por fecha de creación. */
export function sortLanguages(rows: SeriesLanguage[]): SeriesLanguage[] {
  return rows
    .slice()
    .sort((a, b) => (a.role === b.role ? a.created_at.localeCompare(b.created_at) : a.role === "original" ? -1 : 1));
}

/**
 * Todos los idiomas de la serie con el original SIEMPRE presente: si la serie es anterior al multidioma y
 * no tiene fila del original, se completa con una virtual (id vacío, publicada según `series.status`).
 */
export function seriesLanguages(series: Pick<Series, "id" | "language" | "status" | "created_at">, rows: SeriesLanguage[]): SeriesLanguage[] {
  const own = rows.filter((r) => r.series_id === series.id);
  if (own.some((r) => r.role === "original")) return sortLanguages(own);
  const original: SeriesLanguage = {
    id: "",
    series_id: series.id,
    lang: series.language,
    role: "original",
    status: null,
    published: series.status === "published",
    created_at: series.created_at,
  };
  return sortLanguages([original, ...own.filter((r) => r.lang !== series.language)]);
}

/** Solo los doblajes. */
export function dubLanguages(rows: SeriesLanguage[]): SeriesLanguage[] {
  return sortLanguages(rows.filter((r) => r.role === "dub"));
}

/** ¿La portada del idioma está vieja (la original cambió desde que se hizo)? */
export function coverIsStale(lang: Pick<SeriesLanguage, "cover_url" | "cover_source_url">, seriesCoverUrl: string | null | undefined): boolean {
  return !!lang.cover_url && (lang.cover_source_url ?? null) !== (seriesCoverUrl ?? null);
}

/**
 * Segmento de URL de un idioma (`/<locale>/…`): la base en minúsculas («fr», «en») si la serie solo tiene
 * una variante de esa lengua; si tiene varias, la etiqueta completa en minúsculas («pt-br», «pt-pt»).
 */
export function localeSegment(lang: string, allLangs: string[]): string {
  const base = lang.split("-")[0].toLowerCase();
  const sameBase = allLangs.filter((l) => l.split("-")[0].toLowerCase() === base);
  return sameBase.length <= 1 ? base : lang.toLowerCase();
}

/** Idioma de la serie que corresponde a un segmento de URL (inverso de `localeSegment`), o null. */
export function langFromSegment(segment: string, allLangs: string[]): string | null {
  const seg = segment.toLowerCase();
  return allLangs.find((l) => localeSegment(l, allLangs) === seg) ?? allLangs.find((l) => l.toLowerCase() === seg) ?? null;
}
