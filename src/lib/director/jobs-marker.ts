/**
 * Marca oculta que anexamos al texto de resultado de una tool cuando esta encola jobs/lotes, para que
 * el chat pinte una TARJETA de seguimiento en vivo (en vez de solo un paso con texto) y esa tarjeta
 * sobreviva a recargar la página (ver `references/13-seguimiento-trabajos.md`).
 *
 * No es un bloque que el modelo deba leer ni el usuario deba ver: nunca aparece en el `detail` de un
 * paso (se retira antes) ni se expone en el system prompt. Solo lo consumen `runner.ts` (en vivo, emite
 * el evento `jobs`) y `api/series/[id]/chat/route.ts` (al reconstruir el historial).
 */
export interface JobsMarker {
  job_ids: string[];
  batch_id?: string | null;
}

const MARKER_RE = /\n?<!--jobs:(\{[\s\S]*?\})-->/;

/** Añade la marca al final de un texto de resultado. No añade nada si no hay jobs que seguir. */
export function appendJobsMarker(text: string, data: JobsMarker): string {
  if (!data.job_ids?.length) return text;
  return `${text}\n<!--jobs:${JSON.stringify({ job_ids: data.job_ids, batch_id: data.batch_id ?? null })}-->`;
}

/** Separa el texto "limpio" (para mostrar) de la marca de jobs (si la hay). */
export function extractJobsMarker(text: string): { text: string; jobs: JobsMarker | null } {
  const m = text.match(MARKER_RE);
  if (!m) return { text, jobs: null };
  try {
    const jobs = JSON.parse(m[1]) as JobsMarker;
    if (!Array.isArray(jobs.job_ids)) return { text, jobs: null };
    return { text: text.replace(MARKER_RE, ""), jobs };
  } catch {
    return { text, jobs: null };
  }
}
