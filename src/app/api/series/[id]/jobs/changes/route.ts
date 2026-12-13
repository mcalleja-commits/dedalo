/**
 * GET /api/series/[id]/jobs/changes?since=<ISO>
 *
 * Sustituye al polling antiguo basado en `/api/jobs` + `/api/jobs/tick` (`useJobsPolling.ts`): el
 * motor de jobs vive en el servidor (`src/lib/jobs/engine.ts`), así que el navegador solo necesita
 * preguntar "¿qué cambió?" para pintar el panel de producción y los overlays al instante.
 *
 * - Sin `since` (carga de página): devuelve el estado ACTIVO (jobs/lotes no terminales) más lo
 *   terminado en los últimos minutos (para que un lote que acabó justo antes de recargar se vea).
 * - Con `since`: devuelve los jobs/lotes con `updated_at` posterior (deltas).
 * - `now`: hora del servidor, para que el cliente la use como `since` de la siguiente llamada (evita
 *   depender de los relojes del navegador, que pueden estar desincronizados).
 *
 * También hace de "kick" del motor (red de seguridad: si algo olvidó despertarlo al encolar).
 */
import { getRepo } from "@/lib/repo";
import { getEngine } from "@/lib/jobs/engine";

export const dynamic = "force-dynamic";

const RECENT_MS = 5 * 60_000;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: seriesId } = await params;
  const url = new URL(req.url);
  const sinceParam = url.searchParams.get("since");
  const since = sinceParam ? new Date(sinceParam) : null;

  getEngine().kick();

  const repo = getRepo();
  const [allJobs, allBatches] = await Promise.all([repo.listJobs(seriesId), repo.listJobBatches(seriesId)]);
  const now = new Date();
  const recentCutoff = new Date(now.getTime() - RECENT_MS);

  const jobs = since
    ? allJobs.filter((j) => new Date(j.updated_at) > since)
    : allJobs.filter((j) => new Date(j.updated_at) > recentCutoff || j.status === "queued" || j.status === "submitting" || j.status === "running" || j.status === "persisting");

  const batches = since
    ? allBatches.filter((b) => new Date(b.updated_at) > since)
    : allBatches.filter((b) => b.status === "active" || new Date(b.updated_at) > recentCutoff);

  return Response.json({ jobs, batches, now: now.toISOString() });
}
