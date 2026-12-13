/**
 * Envío (submit) de un job `queued` al proveedor: inyecta el fotograma inicial que falte (plano
 * normal o cadena "continue"), marca `submitting` ANTES de llamar a Vulcano y `running` justo al
 * volver con el `ext_job_id` (decisión 2 de la spec: "submitting antes de llamar; running con el id
 * justo al volver"). Un solo reintento inmediato si la llamada falla por red/5xx.
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";
import type { ProviderGetters } from "./types";
import { leaseUntil, nowIso, SUBMIT_LEASE_MS, WORK_LEASE_MS } from "./lease";

async function providerFor(providers: ProviderGetters, job: Job) {
  const preferred = job.provider ?? undefined;
  if (job.kind === "video") return providers.getVideoProvider(preferred);
  if (job.kind === "image") return providers.getImageProvider(preferred);
  if (job.kind === "audio") return providers.getAudioProvider(preferred);
  throw new Error(`submit: job kind "${job.kind}" no lo procesa un proveedor (¿merge?)`);
}

/**
 * Para un job de vídeo con plano, rellena `frame_image_url` si falta: del propio plano (dependencia
 * fotograma→vídeo normal) o del último fotograma del plano anterior (cadena "continue",
 * `payload.depends_on_shot_id`). Devuelve el payload ya completo para enviar.
 */
async function resolveVideoFrame(repo: Repo, job: Job, payload: JobPayload): Promise<JobPayload> {
  if (job.kind !== "video" || !job.shot_id || payload.frame_image_url) return payload;

  const shots = await repo.listShots(job.series_id);
  if (payload.depends_on_shot_id) {
    const depShot = shots.find((s) => s.id === payload.depends_on_shot_id);
    if (depShot?.last_frame_url) {
      await repo.updateShot(job.shot_id, { frame_image_url: depShot.last_frame_url });
      return { ...payload, frame_image_url: depShot.last_frame_url, generation_mode: payload.generation_mode ?? "i2v" };
    }
    if (depShot?.status === "failed") {
      throw new Error(`Clip encadenado: el plano del que depende (${payload.depends_on_shot_id}) falló.`);
    }
    // Sin último fotograma todavía (p. ej. ffmpeg no pudo extraerlo): se envía sin imagen (cae a t2v).
    return payload;
  }

  const shot = shots.find((s) => s.id === job.shot_id);
  if (shot?.frame_image_url) return { ...payload, frame_image_url: shot.frame_image_url };
  return payload;
}

async function doSubmit(repo: Repo, providers: ProviderGetters, job: Job): Promise<{ extId: string; cost?: number }> {
  const provider = await providerFor(providers, job);
  const payload = await resolveVideoFrame(repo, job, (job.payload ?? {}) as JobPayload);
  return provider.submit(payload);
}

/** Procesa un job `queued`: marca `submitting`, envía (con 1 reintento) y pasa a `running`. */
export async function submitJob(repo: Repo, providers: ProviderGetters, job: Job, instanceId: string): Promise<void> {
  await repo.updateJob(job.id, {
    status: "submitting",
    submitted_at: nowIso(),
    locked_by: instanceId,
    locked_until: leaseUntil(SUBMIT_LEASE_MS),
    attempts: job.attempts + 1,
  });

  try {
    let result;
    try {
      result = await doSubmit(repo, providers, job);
    } catch (firstError) {
      console.warn(`[jobs] submit falló (reintento 1) para ${job.id}:`, firstError);
      result = await doSubmit(repo, providers, job);
    }
    await repo.updateJob(job.id, {
      ext_job_id: result.extId,
      status: "running",
      started_at: nowIso(),
      cost_usd: result.cost ?? job.cost_usd,
      locked_until: leaseUntil(WORK_LEASE_MS),
      error: null,
      error_code: null,
    });
  } catch (error) {
    await failSubmit(repo, job, error);
  }
}

async function failSubmit(repo: Repo, job: Job, error: unknown): Promise<void> {
  await repo.updateJob(job.id, {
    status: "failed",
    error: `No se pudo enviar al proveedor: ${String((error as Error)?.message ?? error)}`,
    error_code: "submit_error",
    finished_at: nowIso(),
    locked_by: null,
    locked_until: null,
  });
  if (job.kind === "video" && job.shot_id) {
    await repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
  }
}
