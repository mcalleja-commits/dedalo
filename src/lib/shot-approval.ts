/**
 * Aprobación de un clip («este clip está bien, no se toca»).
 *
 * - Se aprueba un CLIP concreto (`clip_video_url`): si el clip cambia (se regenera o se borra), la
 *   aprobación caduca sola. Lo aplican los dos repos en `updateShot` con `withApprovalRules`.
 * - Solo se puede aprobar un plano que tenga clip.
 * - El Director no rehace un clip aprobado sin que el usuario lo pida expresamente (ver SKILL/07-produccion).
 */
import type { Shot } from "./types";

export function isApproved(shot: Pick<Shot, "approved_at" | "clip_video_url">): boolean {
  return !!shot.approved_at && !!shot.clip_video_url;
}

/**
 * Completa un parche de `updateShot` con las reglas de aprobación:
 * - al aprobar, firma `approved_by` con quien lo hace (si no viene);
 * - si cambia `clip_video_url` y el parche no toca la aprobación, la quita (el clip aprobado ya no está).
 */
export function withApprovalRules(prev: Pick<Shot, "clip_video_url">, patch: Partial<Shot>, login: string | null): Partial<Shot> {
  const out: Partial<Shot> = { ...patch };
  if ("approved_at" in patch) {
    if (patch.approved_at) {
      if (!patch.approved_by) out.approved_by = login;
    } else {
      out.approved_at = null;
      out.approved_by = null;
    }
  } else if ("clip_video_url" in patch && (patch.clip_video_url ?? null) !== (prev.clip_video_url ?? null)) {
    out.approved_at = null;
    out.approved_by = null;
  }
  return out;
}

/** Recuento de aprobados de una lista de planos (los que tienen clip). */
export function approvalCount(shots: Pick<Shot, "approved_at" | "clip_video_url">[]): { approved: number; withClip: number } {
  const withClip = shots.filter((s) => !!s.clip_video_url).length;
  const approved = shots.filter(isApproved).length;
  return { approved, withClip };
}
