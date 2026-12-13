/**
 * Recalcula los totales de un `JobBatch` a partir de sus jobs tras cada transición terminal, y
 * detecta cuándo el lote ACABA de quedar terminal (para disparar el aviso al Director una sola vez).
 */
import type { Repo } from "@/lib/repo";
import type { JobBatch } from "@/lib/types";

export type BatchCompletionHook = (batch: JobBatch) => void | Promise<void>;

export async function refreshBatchStats(repo: Repo, batchId: string, onCompleted?: BatchCompletionHook): Promise<void> {
  const batch = await repo.getJobBatch(batchId);
  if (!batch) return;

  const jobs = await repo.listJobsByBatch(batchId);
  const total = jobs.length;
  const done = jobs.filter((j) => j.status === "done").length;
  const failed = jobs.filter((j) => j.status === "failed" || j.status === "canceled").length;
  const costReal = jobs.reduce((sum, j) => sum + (j.cost_real_usd ?? 0), 0);
  const allTerminal = total > 0 && jobs.every((j) => j.status === "done" || j.status === "failed" || j.status === "canceled");

  const status: JobBatch["status"] = batch.status === "canceled" ? "canceled" : !allTerminal ? "active" : failed > 0 ? "failed" : "done";
  const wasActive = batch.status === "active";

  const patch: Partial<JobBatch> = { total_jobs: total, done_jobs: done, failed_jobs: failed, cost_real_usd: costReal, status };
  const justFinished = wasActive && status !== "active" && !batch.auto_reported_at;
  if (justFinished) patch.auto_reported_at = new Date().toISOString();

  const updated = await repo.updateJobBatch(batchId, patch);

  if (justFinished && onCompleted) {
    try {
      await onCompleted(updated);
    } catch (e) {
      console.error(`[jobs] onBatchCompleted falló para el lote ${batchId}:`, e);
    }
  }
}
