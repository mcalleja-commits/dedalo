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
import { ensureStemsForShots, voiceStemsOn } from "@/lib/audio/stems";
import { readFile, mkdir, rm } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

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
      await processMontageJob(repo, job, node, shots as Shot[], mode as "final" | "animatic");
    } else if (mode === "auto_final") {
      // Final del lote de producción (27-12-2026): primer corte y, en el mismo lote, el montaje final.
      await processSimpleMerge(repo, deps, job, node, shots, () => enqueueFinalMontage(repo, job));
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
  /** Se ejecuta con el primer corte ya subido y ANTES de dar el job por terminado (así los jobs que
   * añada al lote cuentan antes de que el lote pueda darse por acabado). Devuelve una nota o null. */
  beforeDone?: () => Promise<string | null>,
): Promise<void> {
  const clipUrls = shots.map((s) => s.clip_video_url).filter((u): u is string => !!u);
  if (clipUrls.length === 0) throw new Error("no hay clips generados en los planos del nodo para mergear");

  const filename = `episode-${node.code}-${Date.now()}.mp4`;
  const url = await deps.mergeClipsWithFFmpeg(clipUrls, { projectId: job.series_id, filename });

  await repo.updateNode(job.node_id!, { clip_video_url: url });
  const note = beforeDone ? await beforeDone().catch((e) => `No se pudo lanzar el montaje final: ${(e as Error)?.message ?? e}`) : null;
  await repo.updateJob(job.id, {
    status: "done",
    // La nota (p. ej. «falta aprobar el kit musical») queda en el job aunque haya terminado bien.
    ...(note ? { error: note } : {}),
    result_url: url,
    cost_usd: 0,
    cost_real_usd: 0,
    finished_at: nowIso(),
    locked_by: null,
    locked_until: null,
  });
}

/**
 * Montaje final automático al terminar el lote de producción de un episodio: lo mismo que
 * `assemble_episode` (construye el montaje, encarga la música y los ambientes que falten y encola el
 * render final con los rótulos y los subtítulos), con sus jobs dentro del MISMO lote. El coste del audio
 * ya lo confirmó el usuario al generar el episodio (va incluido en su estimación). Si algo lo impide (el
 * kit musical sin aprobar…), devuelve el motivo y el lote se queda con el primer corte.
 */
async function enqueueFinalMontage(repo: Repo, job: Job): Promise<string | null> {
  const { runAssembleEpisode } = await import("@/lib/director/tool-groups/montage");
  const ctx = { repo, state: { seriesId: job.series_id }, emit: () => {}, actor: "user" as const };
  const out = await runAssembleEpisode(
    { node_id: job.node_id!, dry_run: false, user_confirmed_cost: true },
    ctx,
    { batchId: job.batch_id ?? null, orderStart: (job.order_index ?? 0) + 1 },
  );
  if (out.status === "ok") return null;
  return `Primer corte listo, pero el montaje final no se lanzó: ${out.message}`;
}

/**
 * Render con montaje: timeline, overlays, narración, ambiente, música.
 */
async function processMontageJob(
  repo: Repo,
  job: Job,
  node: { id: string; code: string; montage?: EpisodeMontage | null },
  shotsIn: Shot[],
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

  const lang = typeof (job.payload as { lang?: unknown })?.lang === "string" ? String((job.payload as { lang: string }).lang) : null;
  const lines = await repo.listLines(job.series_id);
  const nodeLines = lines.filter((l) => l.node_id === node.id);

  // Render en su carpeta de trabajo.
  // Única por render (01-01-2027): con solo Date.now() los renders del E1A y el E2 arrancaron en el mismo
  // milisegundo, compartieron carpeta y el E1A salió con los clips del E2 (clip_N.mp4 pisados).
  const workDir = path.join(process.cwd(), ".tmp", `montage-${Date.now()}-${job.id}-${randomUUID().slice(0, 8)}`);
  await mkdir(workDir, { recursive: true });

  // VOZ Y FONDO de cada clip con diálogo (una vez por clip, 0,02 $): subtítulos exactos medidos en la voz
  // aislada y fondo sin voz para los doblajes (ver `src/lib/audio/stems.ts`). Un clip que falle sigue sin
  // separación, con aviso. Un doblaje la necesita siempre.
  let shots = shotsIn;
  let stemsCost = 0;
  const stemsWarnings: string[] = [];
  if (mode === "final" && (lang || voiceStemsOn(series.production_settings))) {
    const withLines = new Set(nodeLines.map((l) => l.shot_id).filter(Boolean));
    const r = await ensureStemsForShots(shotsIn, job.series_id, {
      workDir,
      needs: (s) => withLines.has(s.id),
      updateShot: (id, patch) => repo.updateShot(id, patch),
    });
    shots = r.shots;
    stemsCost = r.costUsd;
    stemsWarnings.push(...r.warnings);
    if (r.separated) console.log(`[montage] voz separada en ${r.separated} clip(s) (~$${r.costUsd.toFixed(3)})`);
  }

  // Preparar datos de clips
  const clips: ClipData[] = shots.map((s) => ({
    shot: s as unknown as Shot,
    videoUrl: s.clip_video_url ?? null,
    duration: s.duration_seconds,
  }));

  try {
    const outputPath = path.join(workDir, `episode-${node.code}.mp4`);

    // El efecto de voz de cada frase (por radio, teléfono…) se lee de la línea AHORA: si el usuario lo
    // cambió después de construir el montaje, el render usa el valor actual (src/lib/voice-fx.ts).
    const lineFx = new Map(lines.map((l) => [l.id, l.voice_fx ?? null]));
    const montageNow = {
      ...montage,
      narration: montage.narration.map((n) => (n.line_id && lineFx.has(n.line_id) ? { ...n, voice_fx: lineFx.get(n.line_id) } : n)),
    };
    const result = await renderMontage(montageNow, clips, {
      mode,
      canvas: { width, height },
      workDir,
      outputPath,
      lang,
      lines: nodeLines,
      clipAudio: series.production_settings?.clip_audio ?? "native",
    });
    result.warnings.unshift(...stemsWarnings);

    // Subir a S3
    const buffer = await readFile(outputPath);
    const filename = `episode-${node.code}${lang ? `-${lang}` : ""}-${Date.now()}.mp4`;
    const key = buildAssetKey(job.series_id, "clips", filename);
    const url = await putPublicObject(key, buffer, "video/mp4");

    if (lang) {
      // DOBLAJE: su salida y sus subtítulos van aparte; el original (output, subtítulos) no se toca.
      const fresh = (await repo.listNodes(job.series_id)).find((n) => n.id === node.id)?.montage ?? montage;
      await repo.updateNode(node.id, {
        montage: {
          ...fresh,
          outputs: {
            ...(fresh.outputs ?? {}),
            [lang]: { url, duration_seconds: result.duration, mode, built_at: nowIso(), warnings: result.warnings, voice_conflicts: result.conflicts, subtitles: result.montage.subtitles },
          },
          updated_at: nowIso(),
        },
      });
      await repo.updateJob(job.id, { status: "done", result_url: url, cost_usd: stemsCost, cost_real_usd: stemsCost, finished_at: nowIso(), locked_by: null, locked_until: null });
      await rm(workDir, { recursive: true, force: true });
      return;
    }

    // Actualizar nodo y montage.output
    await repo.updateNode(node.id, {
      clip_video_url: url,
      montage: {
        ...montage,
        // Recortes automáticos de las continuaciones (montage/continue-trim.ts).
        clips: result.montage.clips,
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
      cost_usd: stemsCost,
      cost_real_usd: stemsCost,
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

