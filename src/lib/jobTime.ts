import type { Job } from "@/lib/types";

/**
 * Tiempo real (segundos) que tardó un job en generarse: created_at → updated_at.
 * Solo tiene sentido en jobs terminados (done/failed); para activos usa created_at → ahora.
 * Devuelve null si no hay un delta positivo.
 */
export function jobDurationSecs(job: Pick<Job, "created_at" | "updated_at">): number | null {
  const secs = Math.round((new Date(job.updated_at).getTime() - new Date(job.created_at).getTime()) / 1000);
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
