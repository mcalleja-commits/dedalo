/**
 * Bloque "Trabajos lanzados por ti" del system prompt (`runner.ts`, una vez por turno): red de
 * seguridad para que el Director SIEMPRE sepa, al empezar un turno, qué terminó desde la última vez
 * que informó y qué sigue activo — aunque el usuario haya recargado la página, el turno anterior se
 * haya interrumpido, o el aviso automático de lote (`auto-events.ts`) no haya podido lanzarse (turno
 * ya en marcha). Ver `skills/micro-series/references/13-seguimiento-trabajos.md`.
 *
 * Cada `Job` se reporta UNA sola vez como "terminado": al incluirlo aquí se marca `reported_at` (no
 * se vuelve a repetir en el próximo turno). Los que siguen activos se listan también, pero sin
 * marcarlos (se repiten turno a turno mientras sigan en marcha: es justo lo que se quiere).
 */
import type { Repo } from "@/lib/repo";
import type { Job, JobBatch } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";

function jobLine(j: Job): string {
  if (j.status === "done") {
    // URL de imágenes y audios (muestras de voz): el Director tiene que poder enseñarlos en el chat
    // (imagen como miniatura, audio como reproductor; ver 13-seguimiento-trabajos).
    const url = (j.kind === "image" || j.kind === "audio") && j.result_url ? ` · ${j.result_url}` : "";
    return `- ${j.label ?? j.id}: hecho${j.cost_real_usd != null ? ` ($${j.cost_real_usd.toFixed(3)})` : ""}${url}.`;
  }
  return `- ${j.label ?? j.id}: FALLÓ — ${j.error ?? "sin motivo"}.`;
}

/**
 * Marca como reportados todos los jobs de un lote (lo usa `auto-events.ts` justo antes de lanzar el
 * turno automático, para que este bloque no repita lo que ya va en el mensaje oculto del evento).
 */
export async function markBatchJobsReported(repo: Repo, batchId: string): Promise<void> {
  const jobs = await repo.listJobsByBatch(batchId);
  const now = new Date().toISOString();
  await Promise.all(jobs.filter((j) => !j.reported_at).map((j) => repo.updateJob(j.id, { reported_at: now })));
}

/** Construye el bloque (o "" si no hay nada que contar) y marca como reportados los jobs incluidos
 * como "terminados". Pensado para llamarse UNA vez por turno (`buildSystem`, no en cada iteración). */
export async function buildJobsReportBlock(repo: Repo, seriesId: string): Promise<string> {
  const [jobs, batches] = await Promise.all([repo.listJobs(seriesId), repo.listJobBatches(seriesId)]);
  const batchById = new Map<string, JobBatch>(batches.map((b) => [b.id, b]));

  const unreportedFinished = jobs.filter((j) => !j.reported_at && !isActiveJobStatus(j.status));
  const active = jobs.filter((j) => isActiveJobStatus(j.status));
  if (unreportedFinished.length === 0 && active.length === 0) return "";

  // Agrupa lo terminado por lote (una línea de resumen) para no listar planos de 20 en 20; lo que no
  // tenga lote se lista job a job.
  const finishedBatchIds = new Set(unreportedFinished.map((j) => j.batch_id).filter((id): id is string => !!id));
  const finishedDirect = unreportedFinished.filter((j) => !j.batch_id);

  const lines: string[] = [];
  for (const batchId of finishedBatchIds) {
    const batch = batchById.get(batchId);
    const batchJobs = unreportedFinished.filter((j) => j.batch_id === batchId);
    const failed = batchJobs.filter((j) => j.status === "failed" || j.status === "canceled").length;
    lines.push(
      `- Lote "${batch?.label ?? batchId}": ${batchJobs.length} job(s) terminado(s) desde tu último turno` +
        `${failed ? ` (${failed} fallido/bloqueado)` : ""}.`,
    );
  }
  for (const j of finishedDirect) lines.push(jobLine(j));

  const activeLabels = active.map((j) => j.label ?? j.id);
  if (activeLabels.length) lines.push(`- Siguen en marcha ahora mismo: ${activeLabels.join(", ")}.`);

  // Marca como reportados los terminados (no los activos: esos se repiten mientras sigan en marcha).
  const now = new Date().toISOString();
  await Promise.all(unreportedFinished.map((j) => repo.updateJob(j.id, { reported_at: now })));

  return (
    `\n\n## Trabajos lanzados por ti desde tu último turno\n${lines.join("\n")}\n` +
    `Cuéntaselo al usuario en tus primeras frases, sin que tenga que preguntar, y retoma el paso donde ` +
    `lo dejaste (ver "Continuidad entre turnos").`
  );
}
