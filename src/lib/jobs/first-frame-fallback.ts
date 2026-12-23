/**
 * Reintento automático con la forma SEGURA del fotograma inicial. Si un vídeo "continue" que llevaba el
 * fotograma en su campo propio (`image` de Vulcano o `inputImage` de Wiro) falla en el proveedor, se
 * vuelve a encolar UNA vez con el fotograma detrás de las referencias (`first_frame_override: "in_refs"`,
 * ver `placeFirstFrame` en jobs/submit.ts). Motivo: Muse fallaba con pexit=1 al combinar `image` con
 * referencias (22/23-12-2026) y Hailuo 3 por OpenRouter rechaza fotogramas y referencias juntos; un
 * modelo nuevo puede hacer lo mismo y no lo sabemos hasta el primer clip de pago.
 *
 * `request_debug.first_frame_fallback` lo pone el envío: true si la forma usada no era ya la segura y la
 * segura cabe en ese modelo.
 */
import type { Job } from "@/lib/types";
import { leaseUntil } from "./lease";

export const FIRST_FRAME_RETRY_DELAY_MS = 5_000;

/** Fallos de red (VPN, Vulcano caído): no dicen nada del fotograma, no cambian la forma de enviarlo. */
const NETWORK_ERROR = /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ConnectTimeout|socket hang up|network/i;

export function firstFrameFallbackPatch(job: Job, debug: Record<string, unknown> | null | undefined, error: string): Partial<Job> | null {
  if (job.kind !== "video" || !debug || debug.first_frame_fallback !== true) return null;
  if (NETWORK_ERROR.test(error)) return null;
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  if (payload.first_frame_override) return null; // ya se reintentó con la forma segura.
  return {
    status: "queued",
    ext_job_id: null,
    payload: { ...payload, first_frame_override: "in_refs" },
    error: `Reintento automático con el fotograma inicial detrás de las referencias (sin ${String(debug.first_frame_mode ?? "image")}) tras: ${error}`,
    error_code: "retrying",
    locked_by: null,
    locked_until: leaseUntil(FIRST_FRAME_RETRY_DELAY_MS),
  };
}
