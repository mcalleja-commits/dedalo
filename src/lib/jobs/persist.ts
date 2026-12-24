/**
 * Persistencia de un job `persisting`: descarga `raw_result_url` (temporal del proveedor), lo sube a
 * almacenamiento permanente bajo `projects/<series_id>/<carpeta>/…` y actualiza la entidad
 * (`applyJobResult`). Si todo va bien, pasa a `done`. Es la misma función que usa la recuperación
 * para reintentar tras un reinicio a media subida (nunca reenvía al proveedor, solo reintenta la
 * subida con la URL ya guardada).
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { PersistDeps } from "./types";
import { folderForJob, applyJobResult } from "./targets";
import { nowIso, leaseUntil, WORK_LEASE_MS } from "./lease";

const MAX_PERSIST_ATTEMPTS = 3;

/** ¿El mensaje de error sugiere que la URL temporal del proveedor ya caducó? */
function looksExpired(message: string): boolean {
  return /expired|caduc|403|forbidden|410/i.test(message);
}

export async function persistJob(repo: Repo, deps: PersistDeps, job: Job): Promise<void> {
  if (!job.raw_result_url) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: "No se guardó la URL del proveedor antes de persistir (resultado incierto).",
      error_code: "uncertain",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
    return;
  }

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= MAX_PERSIST_ATTEMPTS; attempt++) {
    try {
      const folder = folderForJob(job);
      const url = await deps.persistAsset(job.raw_result_url, { projectId: job.series_id, folder });
      if (url === job.raw_result_url && /expired|amz|x-amz/i.test(job.raw_result_url)) {
        // persistAsset no pudo descargar (devuelve la original tal cual): puede haber caducado.
        throw new Error("no se pudo descargar la URL temporal del proveedor (puede haber caducado)");
      }

      await applyJobResult(repo, job, url);
      await postProcessVideo(repo, deps, job, url);

      await repo.updateJob(job.id, {
        status: "done",
        result_url: url,
        finished_at: nowIso(),
        locked_by: null,
        locked_until: null,
      });
      return;
    } catch (error) {
      lastError = error;
      await repo.updateJob(job.id, { locked_until: leaseUntil(WORK_LEASE_MS) }).catch(() => {});
    }
  }

  const message = String((lastError as Error)?.message ?? lastError);
  await repo.updateJob(job.id, {
    status: "failed",
    error: looksExpired(message)
      ? `La URL del proveedor caducó antes de poder guardarse: ${message}`
      : `No se pudo guardar el asset: ${message}`,
    error_code: looksExpired(message) ? "expired" : "persist_error",
    finished_at: nowIso(),
    locked_by: null,
    locked_until: null,
  });
  if (job.kind === "video" && job.shot_id) {
    await repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
  }
}

/** Tras persistir un CLIP de vídeo: extrae su último fotograma y propaga la continuidad al plano siguiente. */
async function postProcessVideo(repo: Repo, deps: PersistDeps, job: Job, url: string): Promise<void> {
  if (job.kind !== "video" || !job.shot_id) return;
  const lastFrameUrl = await deps.extractLastFrame(url, job.series_id).catch(() => null);
  if (lastFrameUrl) {
    await repo.updateShot(job.shot_id, { last_frame_url: lastFrameUrl });
  }
  // Cortes escondidos (gratis, sin IA): si el modelo cortó a mitad de la toma, la tarjeta del plano avisa.
  const cuts = deps.detectHiddenCuts ? await deps.detectHiddenCuts(url).catch(() => null) : null;
  if (cuts) {
    // Sin la columna (MySQL sin la migración 0015) no se rompe el clip ya guardado.
    await repo.updateShot(job.shot_id, { clip_cut_check: { clip_url: url, cuts_at: cuts, checked_at: nowIso() } }).catch(() => {});
    if (cuts.length > 0) console.warn(`[jobs] ${job.label ?? job.id}: posible corte escondido en ${cuts.map((c) => `${c} s`).join(", ")}`);
  }
  // Revisión automática de la toma ANTES de dar el job por terminado: así el plano siguiente de la escena
  // (que depende de este job) ya ve el veredicto al enviarse. Tarda 30-60 s: se renueva el lease mientras.
  if (deps.autoReviewTake) {
    const beat = setInterval(() => void repo.updateJob(job.id, { locked_until: leaseUntil(WORK_LEASE_MS) }).catch(() => {}), 10_000);
    try {
      await deps.autoReviewTake(repo, job.series_id, job.shot_id);
    } catch (e) {
      console.warn(`[jobs] ${job.label ?? job.id}: revisión automática de la toma fallida: ${(e as Error).message}`);
    } finally {
      clearInterval(beat);
    }
  }
  const shots = await repo.listShots(job.series_id);
  const shot = shots.find((s) => s.id === job.shot_id);
  if (shot) await deps.applyContinuity(repo, job.series_id, shot.node_id);
}
