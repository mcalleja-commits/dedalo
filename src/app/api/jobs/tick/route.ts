/**
 * POST /api/jobs/tick
 *
 * Cola MVP: procesa jobs pendientes y en-curso de forma idempotente.
 * Llamado por el estudio cada ~4s mientras hay jobs activos.
 *
 * Lógica:
 * (a) Jobs 'pending': submit al proveedor → guarda ext_job_id, pasa a 'running'
 * (b) Jobs 'running': poll al proveedor → si 'done', guarda result_url+cost y actualiza
 *     el shot/character correspondiente; si 'failed', incrementa attempts y marca 'failed'
 *
 * Idempotente y defensivo. Devuelve resumen de lo procesado.
 */

import { getRepo } from "@/lib/repo";
import { getVideoProvider, getImageProvider, getAudioProvider } from "@/lib/providers";
import { mergeClipsWithFFmpeg } from "@/lib/merge";
import { enqueueCover } from "@/lib/cover";
import { applyContinuity } from "@/lib/continuity";
import { persistAsset } from "@/lib/storage";
import type { Job } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";

export const dynamic = "force-dynamic"; // No cachear este endpoint

export async function POST(request: Request) {
  const repo = getRepo();

  try {
    // Lee seriesId del body o query string para procesar solo ese proyecto
    let seriesId: string | null = null;

    try {
      const body = await request.json();
      seriesId = body.seriesId ?? null;
    } catch {
      // Si no hay body JSON, intenta query string
      const url = new URL(request.url);
      seriesId = url.searchParams.get("seriesId");
    }

    // Si viene seriesId, procesa solo sus jobs; si no, procesa todos (compatibilidad)
    let allJobs;
    if (seriesId) {
      allJobs = await repo.listJobs(seriesId);
    } else {
      const allSeries = await repo.listSeries();
      const allJobsArrays = await Promise.all(allSeries.map((s) => repo.listJobs(s.id)));
      allJobs = allJobsArrays.flat();
    }

    const pending = allJobs.filter((j) => j.status === "pending");
    const running = allJobs.filter((j) => j.status === "running");

    const summary = {
      submitted: 0,
      polled: 0,
      completed: 0,
      failed: 0,
    };

    // (a) Submit pending jobs (o procesar merge inline)
    for (const job of pending) {
      try {
        if (job.kind === "merge") {
          // Merge inline: concatena clips → escena
          await processMergeJob(repo, job);
          summary.submitted += 1; // cuenta como "procesado"
        } else {
          const provider = await getProviderForJob(job);
          let payload = job.payload as JobPayload;

          // Dependencia fotograma→vídeo: un clip i2v/first_last necesita el fotograma inicial del
          // plano. El job de vídeo se crea a la vez que el de imagen, con frame_image_url nulo; aquí
          // esperamos a que el fotograma esté listo y lo inyectamos antes de enviar. Si no, el vídeo
          // se mandaría sin imagen (t2v) y el frame no se usaría.
          if (
            job.kind === "video" &&
            job.shot_id &&
            (payload.generation_mode === "i2v" || payload.generation_mode === "first_last")
          ) {
            const shot = (await repo.listShots(job.series_id)).find((s) => s.id === job.shot_id);
            if (shot?.frame_image_url) {
              payload = { ...payload, frame_image_url: shot.frame_image_url };
            } else {
              const frameInFlight = [...pending, ...running].some(
                (j) => j.kind === "image" && j.shot_id === job.shot_id && (j.status === "pending" || j.status === "running"),
              );
              if (frameInFlight) continue; // el fotograma aún se está generando: reintenta en el próximo tick
              // si no hay fotograma en camino, se envía igualmente (caerá a t2v)
            }
          }

          const result = await provider.submit(payload);

          await repo.updateJob(job.id, {
            ext_job_id: result.extId,
            status: "running",
            cost_usd: result.cost ?? job.cost_usd,
          });

          summary.submitted += 1;
        }
      } catch (error) {
        console.error(`[tick] Error submitting job ${job.id}:`, error);
        await repo.updateJob(job.id, {
          status: "failed",
          error: String(error),
          attempts: job.attempts + 1,
        });
        summary.failed += 1;
      }
    }

    // (b) Poll running jobs
    for (const job of running) {
      if (!job.ext_job_id) {
        // Job sin ext_job_id pero en running: anómalo, marcar como failed
        await repo.updateJob(job.id, {
          status: "failed",
          error: "Job running sin ext_job_id (anómalo)",
          attempts: job.attempts + 1,
        });
        summary.failed += 1;
        continue;
      }

      try {
        const provider = await getProviderForJob(job);
        const pollResult = await provider.poll(job.ext_job_id);

        summary.polled += 1;

        if (pollResult.status === "done") {
          // IMPORTANTE: persistir el asset (descarga de Vulcano + subida a S3) ANTES de marcar el job
          // como "done". Si marcáramos "done" primero, un sondeo del cliente podría ver el job terminado
          // con el clip_video_url/base_image_url aún sin escribir (la persistencia tarda), y la UI no se
          // refrescaría. Marcando "done" al final, "job done" ⟺ "asset ya disponible en el shot".
          try {
            await updateAssetFromCompletedJob(repo, job, pollResult.url);
          } catch (persistErr) {
            console.error(`[tick] Error persistiendo asset del job ${job.id}:`, persistErr);
            await repo.updateJob(job.id, {
              status: "failed",
              error: `No se pudo guardar el asset: ${String(persistErr)}`,
              attempts: job.attempts + 1,
            });
            summary.failed += 1;
            continue;
          }

          await repo.updateJob(job.id, {
            status: "done",
            result_url: pollResult.url ?? null,
            cost_usd: pollResult.cost ?? job.cost_usd,
          });

          // Cronometraje total del job (cola + generación), con contexto legible.
          const p = job.payload as JobPayload & { character_id?: string; location_id?: string; ref_kind?: string; cover_series_id?: string };
          const ctxLabel = p.character_id ? `personaje/${p.ref_kind ?? "base"}` : p.location_id ? "localización" : p.cover_series_id ? "portada" : job.shot_id ? "plano" : job.kind;
          const totalMs = Date.now() - new Date(job.created_at).getTime();
          console.log(`[tick] job ${job.id} (${job.kind}, ${ctxLabel}) DONE en ${(totalMs / 1000).toFixed(1)}s (coste ~$${(pollResult.cost ?? job.cost_usd ?? 0).toFixed(3)})`);

          summary.completed += 1;
        } else if (pollResult.status === "failed") {
          await repo.updateJob(job.id, {
            status: "failed",
            error: pollResult.error ?? "Error desconocido",
            attempts: job.attempts + 1,
          });
          summary.failed += 1;
        }
        // Si status === "running", no hacer nada (sigue en cola)
      } catch (error) {
        console.error(`[tick] Error polling job ${job.id}:`, error);
        await repo.updateJob(job.id, {
          status: "failed",
          error: String(error),
          attempts: job.attempts + 1,
        });
        summary.failed += 1;
      }
    }

    return Response.json({
      ok: true,
      summary,
      pending: pending.length,
      running: running.length,
    });
  } catch (error) {
    console.error("[tick] Error global:", error);
    return Response.json(
      { ok: false, error: String(error) },
      { status: 500 }
    );
  }
}

/** Selecciona el proveedor según el kind y provider del job. */
async function getProviderForJob(job: Job) {
  const preferredProvider = job.provider ?? undefined;

  if (job.kind === "video") {
    return await getVideoProvider(preferredProvider);
  } else if (job.kind === "image") {
    return await getImageProvider(preferredProvider);
  } else if (job.kind === "audio") {
    return await getAudioProvider(preferredProvider);
  } else if (job.kind === "merge") {
    // Merge con FFmpeg = job especial (procesado inline en el tick, no por un proveedor externo)
    throw new Error("Job kind 'merge' se procesa inline en el tick, no aquí.");
  }

  throw new Error(`Job kind desconocido: ${job.kind}`);
}

/** Actualiza el shot o character con la URL del asset generado. */
async function updateAssetFromCompletedJob(repo: ReturnType<typeof getRepo>, job: Job, url?: string) {
  if (!url) return;

  // Persiste el asset a S3 (permanente y público) en vez de guardar la URL temporal del CDN,
  // que caduca. Si S3 no está configurado o falla, devuelve la URL original sin romper nada.
  url = await persistAsset(url, job.kind === "video" ? "video" : "image");

  if (job.shot_id) {
    // Actualiza el shot según el kind
    if (job.kind === "image") {
      // Fotograma inicial
      await repo.updateShot(job.shot_id, { frame_image_url: url, status: "framing" });
    } else if (job.kind === "video") {
      // Clip de vídeo: recién generado deja de estar desfasado.
      await repo.updateShot(job.shot_id, { clip_video_url: url, status: "done", clip_stale: false });
      // Propaga la frontera a los planos "continue" siguientes y marca los que queden desfasados.
      const shot = (await repo.listShots(job.series_id)).find((s) => s.id === job.shot_id);
      if (shot) await applyContinuity(repo, job.series_id, shot.node_id);
    }
  } else if (job.node_id && job.kind === "video") {
    // Clip de escena (nodo)
    await repo.updateNode(job.node_id, { clip_video_url: url });
  }

  const payload = job.payload as JobPayload & { character_id?: string; location_id?: string; ref_kind?: string; ref_note?: string; cover_series_id?: string; loc_angle?: boolean };

  // Imagen de personaje: si trae ref_kind es una referencia (cara/cuerpo/ángulo); si no, es la imagen base.
  if (payload.character_id && job.kind === "image") {
    if (payload.ref_kind) {
      await repo.createCharacterRef({
        character_id: String(payload.character_id),
        kind: payload.ref_kind as "face" | "body" | "wardrobe" | "emotion",
        url,
        note: payload.ref_note ?? null,
      });
    } else {
      await repo.updateCharacter(String(payload.character_id), { base_image_url: url });
      // Tarea extra: con el asset del protagonista ya listo, arma la portada por ImageToImage.
      // enqueueCover no duplica y espera a que el protagonista tenga imagen.
      await enqueueCover(repo, job.series_id);
    }
  }

  // Imagen de localización: loc_angle = ángulo/asset adicional (se acumula en ref_image_urls);
  // si no, es la imagen base (establishing) de la localización.
  if (payload.location_id && job.kind === "image") {
    if (payload.loc_angle) {
      const loc = (await repo.listLocations(job.series_id)).find((l) => l.id === String(payload.location_id));
      const refs = [...(loc?.ref_image_urls ?? []), url].slice(0, 2); // hasta 2 ángulos extra
      await repo.updateLocation(String(payload.location_id), { ref_image_urls: refs });
    } else {
      await repo.updateLocation(String(payload.location_id), { image_url: url });
    }
  }

  // Portada de la serie
  if (payload.cover_series_id && job.kind === "image") {
    await repo.updateSeries(String(payload.cover_series_id), { cover_url: url });
  }
}

/**
 * Procesa un job de merge inline: concatena los clips de un nodo con FFmpeg.
 */
async function processMergeJob(repo: ReturnType<typeof getRepo>, job: Job) {
  if (!job.node_id) {
    await repo.updateJob(job.id, {
      status: "failed",
      error: "Job de merge sin node_id asociado",
      attempts: job.attempts + 1,
    });
    return;
  }

  try {
    // 1. Obtiene los shots del nodo, ordenados
    const shots = (await repo.listShots(job.series_id))
      .filter((s) => s.node_id === job.node_id)
      .sort((a, b) => a.order_index - b.order_index);

    // ESPERA: si aún faltan clips Y hay jobs de vídeo activos para este nodo, deja el merge en
    // 'pending' y reintenta en el próximo tick. Así "generar episodio completo" puede encolar el
    // merge de una vez: no monta hasta que TODOS los clips del nodo estén generados.
    const missing = shots.filter((s) => !s.clip_video_url);
    if (missing.length > 0) {
      const shotIds = new Set(shots.map((s) => s.id));
      const videoActive = (await repo.listJobs(job.series_id)).some(
        (j) => j.kind === "video" && (j.status === "pending" || j.status === "running") && j.shot_id && shotIds.has(j.shot_id),
      );
      if (videoActive) return; // sigue pendiente; se procesará cuando terminen los clips
    }

    const clipUrls = shots.map((s) => s.clip_video_url).filter(Boolean) as string[];

    if (clipUrls.length === 0) {
      await repo.updateJob(job.id, {
        status: "failed",
        error: "No hay clips generados en los planos del nodo para mergear",
        attempts: job.attempts + 1,
      });
      return;
    }

    // 2. Llama a FFmpeg para concatenar
    const outputName = `node-${job.node_id}-${Date.now()}`;
    const mergedUrl = await mergeClipsWithFFmpeg(clipUrls, outputName);

    // 3. Guarda el resultado en el nodo
    await repo.updateNode(job.node_id, { clip_video_url: mergedUrl });

    // 4. Marca el job como done
    await repo.updateJob(job.id, {
      status: "done",
      result_url: mergedUrl,
      cost_usd: 0, // merge no tiene coste de proveedor externo
    });
  } catch (error) {
    console.error(`[processMergeJob] Error en job ${job.id}:`, error);
    await repo.updateJob(job.id, {
      status: "failed",
      error: String(error),
      attempts: job.attempts + 1,
    });
  }
}
