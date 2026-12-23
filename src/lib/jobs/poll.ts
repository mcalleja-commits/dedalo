/**
 * Sondeo (poll) de un job `running`: consulta al proveedor, renueva el lease, detecta timeout y
 * pasa a `persisting` (guardando ya `raw_result_url`/`cost_real_usd`/`execution_id`) o `failed`.
 * Los errores de red al sondear son TOLERANTES (no fallan el job al primer error): se reintenta en
 * los siguientes ticks hasta un máximo de errores consecutivos o hasta el timeout del job.
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { ProviderGetters } from "./types";
import { leaseUntil, nowIso, hasTimedOut, WORK_LEASE_MS, jobKindLabel } from "./lease";
import { resolveEffectiveProduction } from "@/lib/production";
import { firstFrameFallbackPatch } from "./first-frame-fallback";

const MAX_CONSECUTIVE_POLL_ERRORS = 8;

/**
 * Fallos del proveedor que se reintentan solos: `pexit=1` de Wiro (el proceso del modelo murió sin dar
 * motivo). No se cobra (coste 0 en Vulcano) y suele ser pasajero: el 23-12-2026 la MISMA petición a Muse
 * falló a las 00:17 y 00:24 y salió a las 00:20 y 00:28. Con 1 intento + 2 reintentos separados por
 * RETRY_DELAY_MS; si sigue fallando, se marca fallido (puede ser el contenido: cambiar de modelo).
 */
export const MAX_PROVIDER_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 45_000;
export function isRetryableProviderError(error: string | null | undefined): boolean {
  return /pexit\s*=\s*1\b/i.test(error ?? "");
}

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
  if (job.kind === "audio" || job.kind === "music" || job.kind === "sfx" || job.kind === "narration") {
    return providers.getAudioProvider(preferred);
  }
  throw new Error(`poll: job kind "${job.kind}" no lo procesa un proveedor`);
}

/** Resultado de procesar un job `running` en este tick. */
export type PollOutcome = "running" | "ready_to_persist" | "failed" | "requeued";

export async function pollJob(repo: Repo, providers: ProviderGetters, job: Job): Promise<PollOutcome> {
  if (hasTimedOut(job)) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: `Tiempo de espera agotado (${jobKindLabel(job.kind)}) sin respuesta del proveedor.`,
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
      // Primero, la forma segura del fotograma inicial (si se mandó en su campo propio): el pexit=1 de Muse
      // venía justo de combinar `image` con referencias.
      const fallback = firstFrameFallbackPatch(job, job.request_debug as Record<string, unknown> | null, result.error ?? "error del proveedor");
      if (fallback) {
        await repo.updateJob(job.id, fallback);
        console.warn(`[jobs] ${job.label ?? job.id}: ${result.error} → reintento con el fotograma inicial entre las referencias (no se cobra)`);
        return "requeued";
      }
      if (isRetryableProviderError(result.error) && job.attempts < MAX_PROVIDER_ATTEMPTS) {
        // Vuelve a la cola; `locked_until` hace de «no antes de» (el motor no arranca un queued con lease vivo).
        await repo.updateJob(job.id, {
          status: "queued",
          ext_job_id: null,
          error: `Reintento automático ${job.attempts}/${MAX_PROVIDER_ATTEMPTS - 1} tras: ${result.error}`,
          error_code: "retrying",
          locked_by: null,
          locked_until: leaseUntil(RETRY_DELAY_MS),
        });
        console.warn(`[jobs] ${job.label ?? job.id}: ${result.error} → reintento ${job.attempts}/${MAX_PROVIDER_ATTEMPTS - 1} en ${RETRY_DELAY_MS / 1000}s (no se cobra)`);
        return "requeued";
      }
      const exhausted = isRetryableProviderError(result.error)
        ? ` (tras ${job.attempts} intentos; no se ha cobrado. Si se repite, puede ser el contenido del plano: prueba otro modelo, p. ej. HappyWan R2V)`
        : "";
      await repo.updateJob(job.id, {
        status: "failed",
        error: `${result.error ?? "Error desconocido del proveedor."}${exhausted}`,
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
