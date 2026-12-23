import type { Job } from "@/lib/types";

/**
 * Tiempo real (segundos) que tardó un job en generarse: desde que el motor lo lanzó (started_at, o
 * submitted_at) hasta que terminó (finished_at). Sin esas marcas (jobs antiguos), created_at → updated_at.
 * La espera en la cola NO cuenta: en un lote, el último clip sumaba la hora que pasó esperando turno.
 * Solo tiene sentido en jobs terminados (done/failed). Devuelve null si no hay un delta positivo.
 */
export function jobDurationSecs(job: Pick<Job, "created_at" | "updated_at"> & Partial<Pick<Job, "started_at" | "submitted_at" | "finished_at">>): number | null {
  const start = job.started_at ?? job.submitted_at ?? job.created_at;
  const end = job.finished_at ?? job.updated_at;
  const secs = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  return secs > 0 ? secs : null;
}

/**
 * Tiempo real acumulado de TODA la producción: suma de duraciones de los jobs terminados,
 * tanto los que salieron bien (done) como los que fallaron (failed) — el tiempo fallido
 * también es tiempo en el que la plataforma ha estado generando.
 * Incluye primera generación + regeneraciones.
 */
export function totalProductionSecs(jobs: Job[]): number {
  return jobs
    .filter((j) => j.status === "done" || j.status === "failed")
    .reduce((acc, j) => acc + (jobDurationSecs(j) ?? 0), 0);
}

/** Formatea segundos como "42s", "3m 05s" o "1h 04m". */
export function fmtSecs(total: number): string {
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/**
 * Reloj del job activo para la interfaz: en cola cuenta desde que se encoló; en curso, desde que el motor lo
 * lanzó (started_at, o submitted_at si aún no hay started_at). Devuelve ms epoch.
 */
export function activeJobClock(j: { status: string; created_at: string; started_at?: string | null; submitted_at?: string | null }): { since: number; queued: boolean } {
  const queued = j.status === "queued";
  const ref = queued ? j.created_at : (j.started_at ?? j.submitted_at ?? j.created_at);
  return { since: new Date(ref).getTime(), queued };
}
