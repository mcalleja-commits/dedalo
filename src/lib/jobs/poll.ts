/**
 * Sondeo (poll) de un job `running`: consulta al proveedor, renueva el lease, detecta timeout y
 * pasa a `persisting` (guardando ya `raw_result_url`/`cost_real_usd`/`execution_id`) o `failed`.
 * Los errores de red al sondear son TOLERANTES (no fallan el job al primer error): se reintenta en
 * los siguientes ticks hasta un máximo de errores consecutivos o hasta el timeout del job.
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { ProviderGetters } from "./types";
import { leaseUntil, nowIso, hasTimedOut, WORK_LEASE_MS } from "./lease";

const MAX_CONSECUTIVE_POLL_ERRORS = 8;

/** Contador de errores de sondeo consecutivos por job, en memoria (no persistido: basta con que
 * sobreviva mientras el proceso vive; un reinicio simplemente reinicia la cuenta, es inocuo). */
const transientErrors = new Map<string, number>();

async function providerFor(providers: ProviderGetters, job: Job) {
  const preferred = job.provider ?? undefined;
  if (job.kind === "video") return providers.getVideoProvider(preferred);
  if (job.kind === "image") return providers.getImageProvider(preferred);
  return providers.getAudioProvider(preferred);
}

/** Resultado de procesar un job `running` en este tick. */
export type PollOutcome = "running" | "ready_to_persist" | "failed";

export async function pollJob(repo: Repo, providers: ProviderGetters, job: Job): Promise<PollOutcome> {
  if (hasTimedOut(job)) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: `Tiempo de espera agotado (${job.kind === "video" ? "vídeo" : "imagen"}) sin respuesta del proveedor.`,
      error_code: "timeout",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
    await failShotIfNeeded(repo, job);
    return "failed";
  }

  if (!job.ext_job_id) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: "Job en 'running' sin ext_job_id (anómalo).",
      error_code: "anomalous",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
    await failShotIfNeeded(repo, job);
    return "failed";
  }

  try {
    const provider = await providerFor(providers, job);
    const result = await provider.poll(job.ext_job_id);
    transientErrors.delete(job.id);

    if (result.status === "running") {
      await repo.updateJob(job.id, { locked_until: leaseUntil(WORK_LEASE_MS) });
      return "running";
    }
    if (result.status === "failed") {
      await repo.updateJob(job.id, {
        status: "failed",
        error: result.error ?? "Error desconocido del proveedor.",
        error_code: "provider_error",
        finished_at: nowIso(),
        locked_by: null,
        locked_until: null,
      });
      await failShotIfNeeded(repo, job);
      return "failed";
    }

    // done: guarda ya lo que llegó (antes de persistir) para poder recuperar tras un reinicio.
    await repo.updateJob(job.id, {
      status: "persisting",
      raw_result_url: result.url ?? null,
      cost_real_usd: typeof result.cost === "number" ? result.cost : null,
      execution_id: result.executionId ?? null,
      locked_until: leaseUntil(WORK_LEASE_MS),
    });
    return "ready_to_persist";
  } catch (error) {
    const n = (transientErrors.get(job.id) ?? 0) + 1;
    transientErrors.set(job.id, n);
    if (n >= MAX_CONSECUTIVE_POLL_ERRORS) {
      transientErrors.delete(job.id);
      await repo.updateJob(job.id, {
        status: "failed",
        error: `Error de red reiterado al sondear: ${String((error as Error)?.message ?? error)}`,
        error_code: "poll_error",
        finished_at: nowIso(),
        locked_by: null,
        locked_until: null,
      });
      await failShotIfNeeded(repo, job);
      return "failed";
    }
    // Tolerante: renueva el lease y se reintenta en el próximo tick.
    await repo.updateJob(job.id, { locked_until: leaseUntil(WORK_LEASE_MS) }).catch(() => {});
    return "running";
  }
}

async function failShotIfNeeded(repo: Repo, job: Job): Promise<void> {
  if (job.kind === "video" && job.shot_id) {
    await repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
  }
}
