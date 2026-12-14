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
import { resolveEffectiveProduction } from "@/lib/production";

const MAX_CONSECUTIVE_POLL_ERRORS = 8;

/** Contador de errores de sondeo consecutivos por job, en memoria (no persistido: basta con que
 * sobreviva mientras el proceso vive; un reinicio simplemente reinicia la cuenta, es inocuo). */
const transientErrors = new Map<string, number>();

/**
 * Modelo NATIVO efectivo del plano en ESTE momento, con el mismo criterio que `resolveR2VPayload`
 * en `jobs/submit.ts` (NO `job.model`, que puede ser el alias que Vulcano usa internamente y no el
 * id nativo que espera `findR2VEntryByNativeModel`). Es solo para que `providerFor` elija la MISMA
 * clase de proveedor (xai_direct/imagerouter/wiro_direct/vulcano_wiro) con la que se envió el job:
 * nunca se usa para recompilar el payload (eso sigue prohibido al sondear, ver doc-comment de
 * `submit.ts`). Si algo falla en la resolución (plano borrado, etc.) se cae a `undefined`: el
 * gating de siempre (Buzzy→Vulcano→Mock) sigue igual, como hoy.
 */
async function resolveModelId(repo: Repo, job: Job): Promise<string | undefined> {
  if (job.kind !== "video" || !job.shot_id) return undefined;
  try {
    const [series, shots] = await Promise.all([repo.getSeries(job.series_id), repo.listShots(job.series_id)]);
    const shot = shots.find((s) => s.id === job.shot_id);
    if (!series || !shot) return undefined;
    return resolveEffectiveProduction(shot, series).model || undefined;
  } catch {
    return undefined;
  }
}

async function providerFor(providers: ProviderGetters, job: Job, modelId?: string) {
  const preferred = job.provider ?? undefined;
  if (job.kind === "video") return providers.getVideoProvider(preferred, modelId);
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
    const modelId = await resolveModelId(repo, job);
    const provider = await providerFor(providers, job, modelId);
    // String(): jobs antiguos guardaron el id de Vulcano como número (Wiro).
    const result = await provider.poll(String(job.ext_job_id));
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
