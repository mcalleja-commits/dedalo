/**
 * Selección pura de qué jobs `queued` puede arrancar el motor en este tick, respetando:
 *   - `DEDALO_MAX_DIRECT_JOBS` (por defecto 6): tope global de acciones directas (batch_id null)
 *     en curso (`submitting`/`running`/`persisting`) a la vez.
 *   - `DEDALO_MAX_BATCH_CLIPS` (por defecto 3): tope global de "clips" en curso entre TODOS los
 *     lotes. Un clip = fotograma + vídeo del mismo plano (cuentan como una sola unidad: si el
 *     fotograma de un plano ya está en curso, su vídeo puede arrancar sin ocupar un segundo hueco).
 *   - `DEDALO_MAX_VIDEO_JOBS` (por defecto 3, antes 1): tope global de VÍDEOS en curso (directos o de
 *     lote). El orden lo fijan las dependencias de cada job: con `generation_order` "strict" cada clip de
 *     un episodio espera al anterior (siguen yendo de uno en uno dentro del episodio); con el storyboard
 *     visual (orden "plan") solo esperan los "continue" y el resto va en paralelo hasta este tope
 *     (25-12-2026, docs/storyboard-visual-y-continuidad.md). Si el proveedor (Wiro) vuelve a dar problemas
 *     de concurrencia, `DEDALO_MAX_VIDEO_JOBS=1`.
 *   - Los jobs sin `shot_id` de un lote (p. ej. el merge) no están sujetos al tope de clips: solo
 *     esperan sus dependencias.
 *
 * No toca el repo ni hace I/O: recibe listas ya cargadas y devuelve qué `Job[]` arrancar. Así es
 * trivial de testear con fixtures en memoria.
 */
import type { Job, JobStatus } from "@/lib/types";

const IN_FLIGHT: readonly JobStatus[] = ["submitting", "running", "persisting"];

export function maxDirectJobs(): number {
  const v = Number(process.env.DEDALO_MAX_DIRECT_JOBS);
  return Number.isFinite(v) && v > 0 ? v : 6;
}

export function maxBatchClips(): number {
  const v = Number(process.env.DEDALO_MAX_BATCH_CLIPS);
  return Number.isFinite(v) && v > 0 ? v : 3;
}

export function maxVideoJobs(): number {
  const v = Number(process.env.DEDALO_MAX_VIDEO_JOBS);
  return Number.isFinite(v) && v > 0 ? v : 3;
}

function byOrder(a: Job, b: Job): number {
  if (a.batch_id !== b.batch_id) return (a.batch_id ?? "").localeCompare(b.batch_id ?? "");
  return (a.order_index ?? 0) - (b.order_index ?? 0);
}

/**
 * Dado el conjunto de jobs ACTIVOS (no terminales) de todo el motor y los `queued` ya elegibles
 * (dependencias satisfechas), decide cuáles arrancar ahora. `activeJobs` debe incluir los propios
 * `queuedReady` (para poder calcular "quién sigue en curso").
 */
export function selectStartable(queuedReady: Job[], activeJobs: Job[]): Job[] {
  const inFlight = (j: Job) => IN_FLIGHT.includes(j.status);

  const directInFlight = activeJobs.filter((j) => !j.batch_id && inFlight(j)).length;
  let directSlots = Math.max(0, maxDirectJobs() - directInFlight);

  const batchShotsInFlight = new Set(
    activeJobs.filter((j) => j.batch_id && j.shot_id && inFlight(j)).map((j) => j.shot_id as string),
  );
  let batchSlots = Math.max(0, maxBatchClips() - batchShotsInFlight.size);

  let videoSlots = Math.max(0, maxVideoJobs() - activeJobs.filter((j) => j.kind === "video" && inFlight(j)).length);
  /** Un vídeo solo arranca si queda hueco de vídeo (y lo ocupa). */
  const takeVideo = (j: Job): boolean => {
    if (j.kind !== "video") return true;
    if (videoSlots <= 0) return false;
    videoSlots--;
    return true;
  };

  const result: Job[] = [];

  const directQueued = queuedReady.filter((j) => !j.batch_id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const j of directQueued) {
    if (directSlots <= 0) break;
    if (!takeVideo(j)) continue;
    result.push(j);
    directSlots--;
  }

  const batchQueued = queuedReady.filter((j) => j.batch_id).sort(byOrder);
  for (const j of batchQueued) {
    if (!j.shot_id) {
      // Merge u otro job de lote sin plano propio: no ocupa hueco de clip, solo espera dependencias.
      result.push(j);
      continue;
    }
    if (batchShotsInFlight.has(j.shot_id)) {
      if (!takeVideo(j)) continue;
      result.push(j); // su clip ya ocupaba hueco (p. ej. el vídeo de un plano cuyo fotograma ya corre)
      continue;
    }
    if (batchSlots > 0) {
      if (!takeVideo(j)) continue;
      result.push(j);
      batchShotsInFlight.add(j.shot_id);
      batchSlots--;
    }
    // si no, se queda en cola: se reintentará en el siguiente tick
  }

  return result;
}
