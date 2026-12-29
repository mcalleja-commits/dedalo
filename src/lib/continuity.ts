/**
 * Continuidad de fronteras entre clips (modo montaje).
 *
 * Cada plano se genera como un clip independiente. Para que al concatenarlos la escena
 * fluya, un plano "continue" debe EMPEZAR en el último fotograma del plano anterior; un
 * plano "cut" rompe la cadena (corte de cámara) y empieza limpio.
 *
 * La frontera compartida es: fin del plano anterior (`last_frame_url`) = inicio del plano
 * continuo (`start_frame_url`). Aquí la "fijamos" (pin): cuando el fin del anterior cambia,
 * propagamos ese fotograma al inicio del siguiente y, si el siguiente ya tenía clip, lo
 * marcamos `clip_stale` (a regenerar), porque su punto de partida ha cambiado.
 */
import type { Shot } from "@/lib/types";

export interface ContinuityUpdate {
  shot_id: string;
  patch: Partial<Shot>;
}

/**
 * Calcula los ajustes de frontera para los planos de un nodo (lista ya de un solo nodo).
 * No toca la BD: devuelve los parches a aplicar. Puro y testeable.
 */
export function reconcileContinuity(shots: Shot[]): ContinuityUpdate[] {
  const ordered = [...shots].sort((a, b) => a.order_index - b.order_index);
  const updates: ContinuityUpdate[] = [];

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    if ((cur.transition ?? "continue") !== "continue") continue; // "cut" no comparte frontera
    // Start & end frame: el inicio lo elige el usuario (si lo deja vacío, el envío ya usa el último
    // fotograma del anterior); la continuidad no lo pisa.
    if (cur.generation_mode === "first_last") continue;
    // Plano a plano y escena nueva: arranca desde la memoria de SU escena (si la tiene), nunca desde el
    // último fotograma de la escena anterior (rama v5_memoria).
    if (cur.clip_kind !== "scene" && cur.scene_id && prev.scene_id && cur.scene_id !== prev.scene_id) continue;

    const boundary = prev.last_frame_url ?? null;
    if (!boundary) continue; // el anterior aún no tiene fotograma final conocido

    if ((cur.start_frame_url ?? null) !== boundary) {
      const patch: Partial<Shot> = { start_frame_url: boundary };
      // Si el plano ya estaba generado, su inicio ha cambiado: hay que regenerarlo.
      if (cur.clip_video_url) patch.clip_stale = true;
      updates.push({ shot_id: cur.id, patch });
    }
  }

  return updates;
}

/** Interfaz mínima de repo que necesita la reconciliación (evita acoplar al tipo completo). */
interface ContinuityRepo {
  listShots(seriesId: string): Promise<Shot[]>;
  updateShot(id: string, patch: Partial<Shot>): Promise<Shot>;
}

/**
 * Reconcilia la continuidad de un nodo contra la BD: pin de fronteras + marcado de clips
 * desfasados. Llamar tras completar/editar la generación de un plano o tras editar una frontera.
 */
export async function applyContinuity(repo: ContinuityRepo, seriesId: string, nodeId: string): Promise<ContinuityUpdate[]> {
  const shots = (await repo.listShots(seriesId)).filter((s) => s.node_id === nodeId);
  const updates = reconcileContinuity(shots);
  for (const u of updates) await repo.updateShot(u.shot_id, u.patch);
  return updates;
}
