/**
 * Recuperación de jobs no terminales tras un reinicio (o una recarga de módulos en dev): se llama al
 * arrancar el motor y en cada tick. `running` con `ext_job_id` simplemente lo retoma el bucle normal
 * (vuelve a sondear, NUNCA reenvía); aquí solo hace falta resolver los que quedaron a medias:
 *   - `submitting` con lease caducado: no se sabe si Vulcano llegó a cobrar → `failed` / "uncertain".
 *   - `persisting` con lease caducado: reintenta la subida con `raw_result_url` ya guardado.
 *   - `queued`/`running` no necesitan nada especial aquí: el bucle normal los recoge.
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { PersistDeps } from "./types";
import { leaseExpired, nowIso } from "./lease";
import { persistJob } from "./persist";

export async function recoverOrphans(repo: Repo, deps: PersistDeps, activeJobs: Job[]): Promise<void> {
  const orphanSubmitting = activeJobs.filter((j) => j.status === "submitting" && leaseExpired(j));
  const orphanPersisting = activeJobs.filter((j) => j.status === "persisting" && leaseExpired(j));

  for (const job of orphanSubmitting) {
    console.warn(`[jobs] recuperación: ${job.id} quedó en 'submitting' (proceso caído) → uncertain`);
    await repo.updateJob(job.id, {
      status: "failed",
      error: "Resultado incierto: puede que se haya cobrado; reintenta si no aparece.",
      error_code: "uncertain",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
    if (job.kind === "video" && job.shot_id) {
      await repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
    }
  }

  for (const job of orphanPersisting) {
    console.warn(`[jobs] recuperación: ${job.id} quedó en 'persisting' (proceso caído) → reintenta con raw_result_url`);
    await persistJob(repo, deps, job);
  }
}
