/**
 * Portada (key art) de una serie.
 *
 * Se construye a partir del guion (título, logline, género, tono) y de los PERSONAJES,
 * haciendo hincapié en los protagonistas. Si ya hay assets de personaje (imágenes base),
 * la portada se genera por **ImageToImage** usando el asset del protagonista como referencia,
 * para que la cara/estética coincida con los personajes reales. Si no hay assets todavía,
 * cae a TextToImage (solo guion).
 *
 * Nota: Vulcano ImageToImage admite UNA sola imagen de entrada y exige URL `https://` pública,
 * así que usamos el asset del protagonista (los assets locales `/generated/*` no sirven para i2v).
 */
import type { Repo } from "@/lib/repo";
import type { Character, Series } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import { getEngine } from "@/lib/jobs/engine";

export const COVER_COST = 0.075;

const isLead = (c: Character) => /protagon|lead/i.test(c.role ?? "");
const isHttps = (u?: string | null): u is string => !!u && u.startsWith("https://");

/** Primer fragmento de la biblia física, para describir al personaje en una línea. */
function oneLine(desc?: string | null): string {
  return (desc ?? "").replace(/,/g, ".").split(".")[0]?.trim() ?? "";
}

export function buildCoverPrompt(
  series: Pick<Series, "title" | "logline" | "genre" | "tone">,
  characters: Character[],
  hasRef: boolean,
): string {
  const ordered = [...characters].sort((a, b) => (isLead(b) ? 1 : 0) - (isLead(a) ? 1 : 0));
  const leads = ordered.filter(isLead);
  const featured = (leads.length ? leads : ordered).slice(0, 3);
  const names = featured.map((c) => [c.name, c.role ?? undefined, oneLine(c.description) || undefined].filter(Boolean).join(", "));
  const cast = names.length ? ` Protagonists front and center: ${names.join("; ")}.` : "";
  const genre = series.genre ? `, a ${series.genre}` : "";
  const tone = series.tone ? ` (${series.tone})` : "";
  const hook = series.logline ? ` ${series.logline}` : "";
  const refNote = hasRef
    ? " Keep the exact face, features and wardrobe of the reference person as the protagonist; do not invent a different face."
    : "";
  return (
    `Vertical 9:16 cinematic key art poster for "${series.title}"${genre}${tone}.${hook}${cast}${refNote} ` +
    `Dramatic composition, bold cinematic lighting, rich color grading, photorealistic film still, ` +
    `strong focal subject, moody atmosphere, no text, no title, no watermark, 35mm`
  );
}

/**
 * Encola la portada de la serie si procede. Devuelve true si encoló una.
 * - No duplica (si ya hay portada —salvo force— o un job de portada activo, no hace nada).
 * - Si hay protagonistas definidos pero ninguno tiene aún imagen https, espera (salvo force),
 *   para que la portada se arme con el asset del protagonista y no de un secundario.
 */
export async function enqueueCover(repo: Repo, seriesId: string, opts?: { force?: boolean }): Promise<boolean> {
  const series = await repo.getSeries(seriesId);
  if (!series) return false;
  if (!opts?.force && series.cover_url) return false;

  const jobs = await repo.listJobs(seriesId);
  const hasActive = jobs.some(
    (j) => isActiveJobStatus(j.status) &&
      ((j.payload as { cover_series_id?: string })?.cover_series_id === seriesId || j.target?.entity === "cover"),
  );
  if (hasActive) return false;

  const characters = await repo.listCharacters(seriesId);
  const ordered = [...characters].sort((a, b) => (isLead(b) ? 1 : 0) - (isLead(a) ? 1 : 0));

  // Assets https priorizando protagonistas (los locales /assets/* no valen para i2v de Vulcano).
  const assetUrls = ordered.map((c) => c.base_image_url).filter(isHttps);
  const hasRef = assetUrls.length > 0;

  const leadsDefined = ordered.some(isLead);
  const leadHasAsset = ordered.some((c) => isLead(c) && isHttps(c.base_image_url));
  // Espera al protagonista SOLO si ya están llegando assets https pero el del líder aún no (así la
  // portada se arma con su cara por i2v). Si NO hay ningún asset https (p. ej. almacenamiento
  // local, sin permiso de S3 todavía), no bloquees: cae a TextToImage (solo guion) para que el
  // preview de «Mis creaciones» se cree igualmente. TODO: con S3 público, volverá a usar i2v.
  if (!opts?.force && leadsDefined && !leadHasAsset && hasRef) return false;

  const payload: Record<string, unknown> = {
    prompt: buildCoverPrompt(series, characters, hasRef),
    generation_mode: hasRef ? "i2v" : "t2v",
    aspect_ratio: "9:16",
    cover_series_id: seriesId,
  };
  if (hasRef) {
    payload.frame_image_url = assetUrls[0]; // Vulcano ImageToImage usa una sola imagen → el protagonista
    payload.reference_image_urls = assetUrls.slice(0, 4); // por si un proveedor soporta varias
  }

  await repo.createJob({
    series_id: seriesId,
    kind: "image",
    model: null,
    payload,
    label: `Portada de "${series.title}"`,
    target: { entity: "cover" },
  });
  getEngine().kick(); // acción directa: el motor la procesa de inmediato
  return true;
}
