/**
 * Jobs `kind: "merge"`: no pasan por proveedor (son FFmpeg local), así que no tienen fase de
 * sondeo — se procesan de un tirón cuando sus dependencias (los vídeos del episodio) están listas.
 * Salida: `projects/<series_id>/clips/episode-<código>-<marca de tiempo>.mp4` (ver `src/lib/storage.ts`).
 */
import type { Repo } from "@/lib/repo";
import type { Job } from "@/lib/types";
import type { PersistDeps } from "./types";
import { nowIso } from "./lease";

export async function processMergeJob(repo: Repo, deps: PersistDeps, job: Job): Promise<void> {
  await repo.updateJob(job.id, { status: "persisting", submitted_at: nowIso(), started_at: nowIso() });
  try {
    if (!job.node_id) throw new Error("job de merge sin node_id asociado");

    const shots = (await repo.listShots(job.series_id))
      .filter((s) => s.node_id === job.node_id)
      .sort((a, b) => a.order_index - b.order_index);
    const clipUrls = shots.map((s) => s.clip_video_url).filter((u): u is string => !!u);
    if (clipUrls.length === 0) throw new Error("no hay clips generados en los planos del nodo para mergear");

    const node = (await repo.listNodes(job.series_id)).find((n) => n.id === job.node_id);
    // Nombre nuevo en cada montaje: con un nombre fijo, al volver a montar la CDN y el navegador seguían
    // sirviendo el fichero anterior.
    const filename = `episode-${node?.code ?? job.node_id}-${Date.now()}.mp4`;
    const url = await deps.mergeClipsWithFFmpeg(clipUrls, { projectId: job.series_id, filename });

    await repo.updateNode(job.node_id, { clip_video_url: url });
    await repo.updateJob(job.id, {
      status: "done",
      result_url: url,
      cost_usd: 0,
      cost_real_usd: 0,
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
  } catch (error) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: String((error as Error)?.message ?? error),
      error_code: "merge_error",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
  }
}
