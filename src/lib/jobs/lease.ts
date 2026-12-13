/**
 * Lease del motor de jobs: cuánto tiempo puede un job quedarse en un estado transitorio
 * (`submitting`/`running`/`persisting`) antes de considerarse huérfano (el proceso que lo tenía
 * murió). La recuperación (`recovery.ts`) usa esto para decidir qué retomar y qué marcar incierto.
 *
 * Los tiempos son cortos para `submitting` (es una sola llamada HTTP) y largos para `running`
 * (el propio timeout de generación ya lo cubre) y `persisting` (descarga + subida a S3).
 */
import type { Job, JobKind } from "@/lib/types";

export function envMs(name: string, defMs: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : defMs;
}

/** Cuánto puede tardar el envío (submit) antes de considerar el job huérfano si el proceso muere. */
export const SUBMIT_LEASE_MS = envMs("DEDALO_JOB_SUBMIT_LEASE_MS", 60_000);
/** Lease normal durante `running`/`persisting` (se renueva en cada sondeo/paso). */
export const WORK_LEASE_MS = envMs("DEDALO_JOB_LEASE_MS", 30_000);

/** Cada cuánto se sondea un job `running`, según su kind (ms). */
export function pollIntervalMs(kind: JobKind): number {
  return kind === "video" ? envMs("DEDALO_JOB_POLL_VIDEO_MS", 4_000) : envMs("DEDALO_JOB_POLL_IMAGE_MS", 2_000);
}

/** A partir de cuánto tiempo en `running` sin terminar se considera timeout, según el kind (ms). */
export function timeoutMs(kind: JobKind): number {
  return kind === "video" ? envMs("DEDALO_JOB_TIMEOUT_VIDEO_MS", 20 * 60_000) : envMs("DEDALO_JOB_TIMEOUT_IMAGE_MS", 5 * 60_000);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function leaseUntil(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

/** ¿El lease de este job ya caducó? (false si nunca se fijó `locked_until`, por prudencia). */
export function leaseExpired(job: Job): boolean {
  if (!job.locked_until) return false;
  return new Date(job.locked_until).getTime() < Date.now();
}

/** ¿Lleva en `running` más tiempo del timeout de su kind? */
export function hasTimedOut(job: Job): boolean {
  if (!job.started_at) return false;
  return Date.now() - new Date(job.started_at).getTime() > timeoutMs(job.kind);
}
