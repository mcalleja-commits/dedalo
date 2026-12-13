/**
 * Dependencias entre jobs (`Job.depends_on_job_ids`): frame→vídeo del mismo plano, cadena
 * "continue" entre planos, y clips→merge de episodio. Pequeñas consultas al repo, sin estado.
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";

/** ¿Todas las dependencias de este job ya están `done`? (sin dependencias → true). */
export async function depsSatisfied(repo: Repo, job: Job): Promise<boolean> {
  if (!job.depends_on_job_ids?.length) return true;
  const deps = await Promise.all(job.depends_on_job_ids.map((id) => repo.getJob(id)));
  return deps.every((d) => d?.status === "done");
}

/** ¿Alguna dependencia ya falló o se canceló? Devuelve la primera (para construir el mensaje). */
export async function failedDependency(repo: Repo, job: Job): Promise<Job | null> {
  if (!job.depends_on_job_ids?.length) return null;
  const deps = await Promise.all(job.depends_on_job_ids.map((id) => repo.getJob(id)));
  return deps.find((d) => d && (d.status === "failed" || d.status === "canceled")) ?? null;
}
