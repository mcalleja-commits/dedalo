/**
 * Doblaje · escrituras en el repo, serializadas (`withDubLock`): la traducción y la toma de una frase en
 * un idioma (`line.translations[lang]`) y la fila del idioma en `series_languages`.
 */
import type { Repo } from "@/lib/repo";
import type { DialogueLine, LineTranslation, SeriesDub } from "@/lib/types";
import { withDubLock, lineLockKey, seriesDubsLockKey } from "./lock";
import { activeDubJobsByLine, countDub, dubStatusFromCounts } from "./text";
import { dubLanguages } from "@/lib/i18n/languages";

/**
 * Cambia la traducción de UNA frase en un idioma, leyendo la frase en el momento de escribir (no la copia
 * que tenía el llamador: otra toma pudo terminar entre medias). `fn` devuelve la nueva o `null` (quitarla).
 * Devuelve la frase guardada, o null si ya no existe.
 */
export async function patchLineTranslation(
  repo: Repo,
  seriesId: string,
  lineId: string,
  lang: string,
  fn: (prev: LineTranslation | undefined, line: DialogueLine) => LineTranslation | null,
): Promise<DialogueLine | null> {
  return withDubLock(lineLockKey(lineId), async () => {
    const line = (await repo.listLines(seriesId)).find((l) => l.id === lineId);
    if (!line) return null;
    const all = { ...(line.translations ?? {}) };
    const next = fn(all[lang], line);
    if (next) all[lang] = next;
    else delete all[lang];
    return repo.updateLine(lineId, { translations: Object.keys(all).length ? all : null });
  });
}

/**
 * Crea, cambia (`patch`) o quita (`null`) el doblaje de un idioma (`series_languages`, role "dub"). Al crear
 * el primero, deja también la fila del idioma ORIGINAL (para que el portal sepa todos los idiomas de la
 * serie). Devuelve los doblajes de la serie.
 */
export async function setSeriesDub(repo: Repo, seriesId: string, lang: string, patch: Partial<SeriesDub> | null): Promise<SeriesDub[]> {
  return withDubLock(seriesDubsLockKey(seriesId), async () => {
    const series = await repo.getSeries(seriesId);
    if (!series) return [];
    const rows = await repo.listSeriesLanguages(seriesId);
    const cur = rows.find((d) => d.lang === lang);
    if (patch === null) {
      if (cur?.role === "dub") await repo.deleteSeriesLanguage(seriesId, lang);
    } else {
      if (!rows.some((r) => r.role === "original") && series.language && series.language !== lang) {
        await repo.upsertSeriesLanguage(seriesId, series.language, { role: "original", status: null, published: series.status === "published" });
      }
      await repo.upsertSeriesLanguage(seriesId, lang, cur ? { ...patch, role: "dub" } : { status: "text", published: false, ...patch, role: "dub" });
    }
    return dubLanguages(await repo.listSeriesLanguages(seriesId));
  });
}

/** El doblaje de un idioma (o null). */
export async function getSeriesDub(repo: Repo, seriesId: string, lang: string): Promise<SeriesDub | null> {
  return (await repo.listSeriesLanguages(seriesId)).find((d) => d.lang === lang && d.role === "dub") ?? null;
}

/** Todos los doblajes de la serie. */
export async function listSeriesDubs(repo: Repo, seriesId: string): Promise<SeriesDub[]> {
  return dubLanguages(await repo.listSeriesLanguages(seriesId));
}

/**
 * Recalcula el estado del idioma en `series.dubs` con las frases y los jobs actuales (al terminar una toma
 * y al encargar voces): voicing mientras queden tomas en curso; voiced con todas vigentes; failed si alguna
 * falló (con el recuento en `error`); text en el resto. No toca el estado de un doblaje que se está
 * traduciendo. `addCostUsd` suma al coste acumulado del idioma (traducción + tomas, lo gastado de verdad).
 * `ignoreJobId`: el job que está terminando (sigue `persisting` mientras se guarda su toma y si no se
 * descontara, el doblaje se quedaría en «voicing» después de la última frase).
 */
export async function refreshDubStatus(
  repo: Repo,
  seriesId: string,
  lang: string,
  opts: { addCostUsd?: number; ignoreJobId?: string | null } = {},
): Promise<SeriesDub | null> {
  const addCostUsd = opts.addCostUsd ?? 0;
  const [lines, jobs] = await Promise.all([repo.listLines(seriesId), repo.listJobs(seriesId)]);
  const counts = countDub(lines, lang, activeDubJobsByLine(jobs.filter((j) => j.id !== opts.ignoreJobId), lang));
  return withDubLock(seriesDubsLockKey(seriesId), async () => {
    const dub = await getSeriesDub(repo, seriesId, lang);
    if (!dub) return null;
    const status = dub.status === "translating" ? dub.status : dubStatusFromCounts(counts);
    const error = status === "failed" ? `${counts.failed} frase(s) con la toma fallida: revisa su texto y vuelve a generar sus voces.` : null;
    const cost = Math.round(((dub.cost_usd ?? 0) + addCostUsd) * 10000) / 10000;
    return repo.upsertSeriesLanguage(seriesId, lang, { status, error, cost_usd: cost });
  });
}
