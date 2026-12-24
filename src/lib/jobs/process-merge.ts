/**
 * Jobs `kind: "merge"`: no pasan por proveedor (son FFmpeg local), así que no tienen fase de
 * sondeo — se procesan de un tirón cuando sus dependencias (los vídeos del episodio) están listas.
 * Salida: `projects/<series_id>/clips/episode-<código>-<marca de tiempo>.mp4` (ver `src/lib/storage.ts`).
 *
 * Modos (payload.mode):
 * - "simple" (por defecto): merge clásico (concat sin montaje).
 * - "montage": render con timeline, overlays, narración, ambiente y música.
 * - "animatic": igual que "montage" pero con fotogramas congelados (sin clips reales).
 */
import type { Repo } from "@/lib/repo";
import type { Job, Shot, EpisodeMontage } from "@/lib/types";
import type { PersistDeps } from "./types";
import { nowIso } from "./lease";
import { renderMontage, type ClipData } from "@/lib/montage/render";
import { buildAssetKey, putPublicObject } from "@/lib/storage";
import { readFile, mkdir, rm } from "fs/promises";
import path from "path";

export async function processMergeJob(repo: Repo, deps: PersistDeps, job: Job): Promise<void> {
  await repo.updateJob(job.id, { status: "persisting", submitted_at: nowIso(), started_at: nowIso() });
  try {
    if (!job.node_id) throw new Error("job de merge sin node_id asociado");

    const node = (await repo.listNodes(job.series_id)).find((n) => n.id === job.node_id);
    if (!node) throw new Error(`nodo ${job.node_id} no encontrado`);

    const shots = (await repo.listShots(job.series_id))
      .filter((s) => s.node_id === job.node_id)
      .sort((a, b) => a.order_index - b.order_index);

    if (shots.length === 0) throw new Error("no hay planos en el nodo");

    const mode = (job.payload as { mode?: string })?.mode ?? "simple";

    if (mode === "final" || mode === "animatic") {
      // Render con montaje
      await processMontageJob(repo, job, node, shots, mode as "final" | "animatic");
    } else {
      // Merge simple (clásico)
      await processSimpleMerge(repo, deps, job, node, shots);
    }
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

/**
 * Merge simple (sin montaje): concatenar clips tal cual.
 */
async function processSimpleMerge(
  repo: Repo,
  deps: PersistDeps,
  job: Job,
  node: { code: string },
  shots: { clip_video_url?: string | null }[],
): Promise<void> {
  const clipUrls = shots.map((s) => s.clip_video_url).filter((u): u is string => !!u);
  if (clipUrls.length === 0) throw new Error("no hay clips generados en los planos del nodo para mergear");

  const filename = `episode-${node.code}-${Date.now()}.mp4`;
  const url = await deps.mergeClipsWithFFmpeg(clipUrls, { projectId: job.series_id, filename });

  await repo.updateNode(job.node_id!, { clip_video_url: url });
  await repo.updateJob(job.id, {
    status: "done",
    result_url: url,
    cost_usd: 0,
    cost_real_usd: 0,
    finished_at: nowIso(),
    locked_by: null,
    locked_until: null,
  });
}

/**
 * Render con montaje: timeline, overlays, narración, ambiente, música.
 */
async function processMontageJob(
  repo: Repo,
  job: Job,
  node: { id: string; code: string; montage?: EpisodeMontage | null },
  shots: Array<{ id: string; clip_video_url?: string | null; duration_seconds: number }>,
  mode: "final" | "animatic",
): Promise<void> {
  const montage = node.montage;
  if (!montage) {
    throw new Error("El nodo no tiene montage; usa build_montage primero o haz un merge simple");
  }

  const series = await repo.getSeries(job.series_id);
  if (!series) throw new Error(`serie ${job.series_id} no encontrada`);

  // Aspect ratio del canvas (desde la serie)
  const [w, h] = (series.aspect_ratio ?? "9:16").split(":").map(Number);
  const height = 1280; // resolución vertical típica
  const width = Math.round((height * w) / h);

  // Preparar datos de clips
  const clips: ClipData[] = shots.map((s) => ({
    shot: s as unknown as Shot,
    videoUrl: s.clip_video_url ?? null,
    duration: s.duration_seconds,
  }));

  // Render
  const workDir = path.join(process.cwd(), ".tmp", `montage-${Date.now()}`);
  await mkdir(workDir, { recursive: true });

  try {
    const outputPath = path.join(workDir, `episode-${node.code}.mp4`);

    // El efecto de voz de cada frase (por radio, teléfono…) se lee de la línea AHORA: si el usuario lo
    // cambió después de construir el montaje, el render usa el valor actual (src/lib/voice-fx.ts).
    const lineFx = new Map((await repo.listLines(job.series_id)).map((l) => [l.id, l.voice_fx ?? null]));
    const montageNow = {
      ...montage,
      narration: montage.narration.map((n) => (n.line_id && lineFx.has(n.line_id) ? { ...n, voice_fx: lineFx.get(n.line_id) } : n)),
    };
    const result = await renderMontage(montageNow, clips, {
      mode,
      canvas: { width, height },
      workDir,
      outputPath,
    });

    // Subir a S3
    const buffer = await readFile(outputPath);
    const filename = `episode-${node.code}-${Date.now()}.mp4`;
    const key = buildAssetKey(job.series_id, "clips", filename);
    const url = await putPublicObject(key, buffer, "video/mp4");

    // Actualizar nodo y montage.output
    await repo.updateNode(node.id, {
      clip_video_url: url,
      montage: {
        ...montage,
        // Subtítulos y narración ajustados al audio real de los clips (ver montage/voice-sync.ts).
        subtitles: result.montage.subtitles,
        narration: result.montage.narration,
        output: {
          url,
          duration_seconds: result.duration,
          mode,
          built_at: nowIso(),
          warnings: result.warnings,
          voice_conflicts: result.conflicts,
        },
        updated_at: nowIso(),
      },
    });

    await repo.updateJob(job.id, {
      status: "done",
      result_url: url,
      cost_usd: 0,
      cost_real_usd: 0,
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });

    await rm(workDir, { recursive: true, force: true });
  } catch (error) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

