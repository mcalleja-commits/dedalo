/**
 * Dónde guarda el motor el resultado de un job: carpeta S3 (`AssetFolder`) y actualización de la
 * entidad correspondiente (personaje/localización/objeto/plano/portada). Soporta el contrato nuevo
 * (`Job.target`) y, por compatibilidad, los payloads antiguos (`character_id`/`location_id`/
 * `cover_series_id`) que todavía usa `src/app/api/assets/maintenance/route.ts`.
 *
 * NO encola portada en automático al llegar la imagen base de un personaje (sí lo hacía antes, vía
 * `enqueueCover`): la portada es ahora un paso explícito del Director (`generate_cover`, dirección
 * creativa + coste que el usuario aprueba), no un efecto colateral silencioso. `enqueueCover` sigue
 * existiendo en `@/lib/cover` para el rescate admin explícito (`POST /api/assets/maintenance`).
 */
import type { Repo } from "@/lib/repo";
import type { Job, Character, SeriesLocation, Prop } from "@/lib/types";
import type { AssetFolder } from "@/lib/storage";

/** Carpeta S3 del asset que produce este job, a partir de `target` (o del kind/shot como fallback). */
export function folderForJob(job: Job): AssetFolder {
  const entity = job.target?.entity;
  if (entity === "character") return "character";
  if (entity === "location") return "localizations";
  if (entity === "prop") return "props";
  if (entity === "cover") return "cover";
  if (entity === "shot_frame" || entity === "shot_clip" || entity === "node_clip" || entity === "episode_merge") return "clips";
  // Jobs de audio del montaje y del kit musical.
  if (entity === "montage_audio" || entity === "music_kit") return "clips";
  // Toma de voz de un doblaje: el audio crudo de XTTS (la toma limpia la sube `finalizeDubTake` aparte).
  if (entity === "line_dub") return "clips";
  // Storyboard visual: maestra de escena y fotograma de plano.
  if (entity === "scene_master" || entity === "shot_keyframe") return "clips";
  // Legacy (payload.character_id/location_id/cover_series_id) o planos sin target explícito.
  const p = (job.payload ?? {}) as Record<string, unknown>;
  if (p.character_id) return "character";
  if (p.location_id) return "localizations";
  if (p.cover_series_id) return "cover";
  if (job.shot_id) return "clips";
  return "clips";
}

/**
 * Aplica la URL ya persistida a la entidad del job (personaje/localización/objeto/plano/portada) y
 * dispara efectos asociados (encolar portada tras la imagen base de un personaje, etc.). No lanza:
 * cualquier fallo se propaga al llamador para que decida si el job falla o reintenta.
 */
export async function applyJobResult(repo: Repo, job: Job, url: string): Promise<void> {
  const target = job.target;
  const legacy = (job.payload ?? {}) as Record<string, unknown> & {
    character_id?: string;
    location_id?: string;
    cover_series_id?: string;
  };

  if (target) {
    await applyTarget(repo, job, target, url);
  } else if (legacy.character_id) {
    await repo.updateCharacter(String(legacy.character_id), { base_image_url: url });
  } else if (legacy.location_id) {
    await repo.updateLocation(String(legacy.location_id), { image_url: url });
  } else if (legacy.cover_series_id) {
    await repo.updateSeries(String(legacy.cover_series_id), { cover_url: url });
  } else if (job.shot_id && job.kind === "image") {
    await repo.updateShot(job.shot_id, { start_frame_url: url, status: "framing" });
  } else if (job.shot_id && job.kind === "video") {
    await repo.updateShot(job.shot_id, { clip_video_url: url, status: "done", clip_stale: false });
  } else if (job.node_id && job.kind === "video") {
    await repo.updateNode(job.node_id, { clip_video_url: url });
  }
}

async function applyTarget(repo: Repo, job: Job, target: NonNullable<Job["target"]>, url: string): Promise<void> {
  const { entity, id, field } = target;
  switch (entity) {
    case "character": {
      if (!id) return;
      // Nota: la muestra de voz YA NO pasa por jobs (ver `choose_character_voice` en
      // `director/tool-groups/voice.ts`): ElevenLabs Voice Design es síncrono y sube directo a S3.
      const variantName = target.wardrobe_variant ?? null;
      if (field === "sheet_url" && variantName) {
        const c = (await repo.listCharacters(job.series_id)).find((x) => x.id === id);
        if (c) {
          const variants = [...(c.wardrobe_variants ?? [])];
          const n = variantName.trim().toLowerCase();
          const idx = variants.findIndex((v) => v.name.trim().toLowerCase() === n);
          if (idx >= 0) variants[idx] = { ...variants[idx], sheet_url: url };
          else variants.push({ name: variantName, wardrobe: "", sheet_url: url });
          await repo.updateCharacter(id, { wardrobe_variants: variants } satisfies Partial<Character>);
        }
        return;
      }
      if (field === "sheet_url") {
        await repo.updateCharacter(id, { sheet_url: url, base_image_url: url } satisfies Partial<Character>);
      } else if (field === "portrait_url") {
        await repo.updateCharacter(id, { portrait_url: url } satisfies Partial<Character>);
      } else {
        await repo.updateCharacter(id, { base_image_url: url } satisfies Partial<Character>);
      }
      return;
    }
    case "location": {
      if (!id) return;
      if (field === "sheet_url") await repo.updateLocation(id, { sheet_url: url } satisfies Partial<SeriesLocation>);
      else await repo.updateLocation(id, { image_url: url } satisfies Partial<SeriesLocation>);
      return;
    }
    case "prop": {
      if (!id) return;
      if (field === "sheet_url") await repo.updateProp(id, { sheet_url: url } satisfies Partial<Prop>);
      else await repo.updateProp(id, { image_url: url } satisfies Partial<Prop>);
      return;
    }
    case "cover": {
      // Con `slot` = idioma: portada de ese doblaje (la original editada), no la de la serie.
      if (target.slot) {
        const p = (job.payload ?? {}) as { title_text?: string; cover_source_url?: string };
        const { getSeriesDub, setSeriesDub } = await import("@/lib/dub/store");
        const row = await getSeriesDub(repo, job.series_id, target.slot);
        if (!row) return; // el doblaje se borró mientras se hacía la portada
        await setSeriesDub(repo, job.series_id, target.slot, {
          cover_url: url,
          cover_source_url: p.cover_source_url ?? null,
          cover_title_text: p.title_text ?? null,
          cost_usd: Math.round(((row.cost_usd ?? 0) + (job.cost_real_usd ?? job.cost_usd ?? 0)) * 10000) / 10000,
        });
        return;
      }
      await repo.updateSeries(job.series_id, { cover_url: url });
      return;
    }
    case "shot_frame":
      if (job.shot_id) await repo.updateShot(job.shot_id, { start_frame_url: url, status: "framing" });
      return;
    case "shot_clip":
      if (job.shot_id) await repo.updateShot(job.shot_id, { clip_video_url: url, status: "done", clip_stale: false });
      return;
    case "node_clip":
    case "episode_merge":
      if (job.node_id) await repo.updateNode(job.node_id, { clip_video_url: url });
      return;
    case "montage_audio": {
      // Job de narración/ambiente/música del montaje: escribe el AudioAsset en el item correspondiente.
      if (!id || !target.slot) return;
      // Serializado por episodio: varios audios terminan a la vez y cada uno lee-modifica-escribe el
      // montaje entero; sin el candado el último pisaba a los demás (21-12-2026: 5 de 9 audios perdidos).
      const duration = await getDuration(url).catch(() => null);
      await withNodeLock(`node:${id}`, () => applyMontageAudio(repo, job, id, target.slot!, url, duration));
      return;
    }
    case "music_kit": {
      // Job de demo del kit musical: escribe el AudioAsset en main_theme.demo o cues[].demo.
      if (!id || !target.slot) return;
      const series = await repo.getSeries(id);
      if (!series || !series.music_spec) return;
      const kit = series.music_spec;
      const now = new Date().toISOString();
      const duration = await getDuration(url).catch(() => null);
      const asset: import("@/lib/types").AudioAsset = {
        url,
        duration_seconds: duration ?? 0,
        model: job.model ?? undefined,
        prompt: typeof (job.payload as Record<string, unknown>)?.prompt === "string" ? String((job.payload as Record<string, unknown>).prompt) : undefined,
        cost_usd: job.cost_real_usd ?? job.cost_usd ?? undefined,
        job_id: job.id,
        created_at: now,
      };
      if (target.slot === "main_theme") {
        await repo.updateSeries(id, { music_spec: { ...kit, main_theme: { ...kit.main_theme, demo: asset } } });
        return;
      }
      const cue = kit.cues.find((c) => c.id === target.slot);
      if (cue) {
        const updated = kit.cues.map((c) => (c.id === target.slot ? { ...c, demo: asset } : c));
        await repo.updateSeries(id, { music_spec: { ...kit, cues: updated } });
        return;
      }
      return;
    }
    case "line_dub": {
      // Toma de voz de un doblaje (frase `id`, idioma `slot`): se limpia, se comprueba con transcripción y
      // se guarda en `line.translations[slot]`; si no dice el texto, encola un reintento (ver dub/voice-take.ts).
      // Serializa por frase por dentro (las escrituras de la frase y de `series.dubs` van con candado).
      if (!id || !target.slot) return;
      const { finalizeDubTake } = await import("@/lib/dub/voice-take");
      await finalizeDubTake(repo, job, url);
      return;
    }
    case "scene_master": {
      // Storyboard visual: maestra de la escena `slot` del episodio `id`. Llega SIN aprobar y deja sin
      // aprobar los fotogramas de esa escena (salen de la maestra anterior). Con candado por episodio: varias
      // maestras del mismo episodio terminan a la vez y cada una lee-modifica-escribe `scene_setups`.
      if (!id || !target.slot) return;
      await withNodeLock(`node:${id}`, () => applySceneMaster(repo, job, id, target.slot!, url));
      return;
    }
    case "shot_keyframe": {
      if (!id) return;
      const shot = (await repo.listShots(job.series_id)).find((s) => s.id === id);
      if (!shot) return;
      const p = (job.payload ?? {}) as { prompt?: string; keyframe_attempt?: unknown };
      const sentPrompt = (job.request_debug as { prompt?: unknown } | null)?.prompt;
      const auto = await autoApproveFrames(repo, job.series_id);
      const attempt = Math.max(1, Number(p.keyframe_attempt) || 1);
      // «Fotograma primero» automático: antes de aprobarla, se revisa contra el plano (26-12-2026). Si no
      // cuadra, se rehace sola con la corrección; el vídeo de la cadena espera a la nueva.
      const review = auto ? await reviewArrivedKeyframe(repo, job, shot, url, attempt) : null;
      const failed = review?.verdict === "retake";
      const { MAX_KEYFRAME_ATTEMPTS } = await import("@/lib/storyboard/keyframe-review");
      const retry = failed && attempt < MAX_KEYFRAME_ATTEMPTS;
      const at = new Date().toISOString();
      await repo.updateShot(id, {
        keyframe: {
          ...(shot.keyframe ?? {}),
          url,
          prompt: typeof p.prompt === "string" ? p.prompt : typeof sentPrompt === "string" ? sentPrompt : shot.keyframe?.prompt ?? "",
          source: "scene_master",
          generated_at: at,
          cost_usd: job.cost_real_usd ?? job.cost_usd ?? null,
          // Se aprueba sola si pasa la revisión (o no se pudo revisar): el vídeo de la misma cadena la está esperando.
          approved_at: auto && !failed ? at : null,
          approved_by: auto && !failed ? "auto" : null,
          // La nota ya entró en el prompt de esta versión; si se rehace, la corrección del revisor va en la siguiente.
          notes: retry ? review?.fix ?? null : null,
          stale: null,
          review: review ?? null,
        },
      });
      if (retry) await enqueueKeyframeRetry(repo, job, shot, attempt + 1);
      return;
    }
  }
}

/** Revisa un fotograma recién llegado (nunca lanza: sin revisión, null). Alarga el lease: la visión tarda. */
async function reviewArrivedKeyframe(repo: Repo, job: Job, shot: import("@/lib/types").Shot, url: string, attempt: number): Promise<import("@/lib/types").KeyframeReview | null> {
  try {
    const { leaseUntil } = await import("./lease");
    await repo.updateJob(job.id, { locked_until: leaseUntil(180_000) }).catch(() => {});
    const graph = await repo.getGraph(job.series_id);
    if (!graph) return null;
    const { sceneSetupFor } = await import("@/lib/storyboard/state");
    const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
    const { reviewKeyframe } = await import("@/lib/storyboard/keyframe-review");
    const fresh = graph.shots.find((s) => s.id === shot.id) ?? shot;
    return await reviewKeyframe({ graph, shot: fresh, setup: sceneSetupFor(node, fresh.scene_id), keyframeUrl: url, attempt });
  } catch (e) {
    console.warn(`[jobs] ${job.id}: no se pudo revisar el fotograma del plano ${shot.order_index + 1}:`, e);
    return null;
  }
}

/**
 * Rehace un fotograma que no pasó la revisión: encola otra viñeta perezosa (su prompt se compone al enviarla,
 * con la corrección en `keyframe.notes`) y pasa a ella los jobs que esperaban a esta (el vídeo del plano).
 */
async function enqueueKeyframeRetry(repo: Repo, job: Job, shot: import("@/lib/types").Shot, attempt: number): Promise<void> {
  try {
    const { STORYBOARD_IMAGE_MODEL, STORYBOARD_IMAGE_COST_USD } = await import("@/lib/storyboard/prompts");
    const p = (job.payload ?? {}) as { node_id?: unknown; scene_id?: unknown };
    const next = await repo.createJob({
      series_id: job.series_id,
      kind: "image",
      provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
      model: STORYBOARD_IMAGE_MODEL.model,
      node_id: job.node_id ?? shot.node_id,
      shot_id: shot.id,
      label: `${(job.label ?? `Viñeta del plano ${shot.order_index + 1}`).replace(/ · intento \d+$/, "")} · intento ${attempt}`,
      target: { entity: "shot_keyframe", id: shot.id },
      cost_usd: STORYBOARD_IMAGE_COST_USD,
      payload: { ...STORYBOARD_IMAGE_MODEL, lazy_keyframe: true, node_id: p.node_id ?? shot.node_id, scene_id: p.scene_id ?? shot.scene_id ?? null, keyframe_attempt: attempt },
      batch_id: job.batch_id ?? null,
      order_index: job.order_index ?? null,
      depends_on_job_ids: null,
    });
    const waiting = (await repo.listJobs(job.series_id)).filter((j) => j.status === "queued" && (j.depends_on_job_ids ?? []).includes(job.id));
    for (const w of waiting) {
      await repo.updateJob(w.id, { depends_on_job_ids: (w.depends_on_job_ids ?? []).map((d) => (d === job.id ? next.id : d)) });
    }
  } catch (e) {
    console.warn(`[jobs] ${job.id}: no se pudo rehacer el fotograma del plano ${shot.order_index + 1}:`, e);
  }
}

/** ¿La serie aprueba sola decorados y viñetas al llegar («fotograma primero» automático, por defecto)? */
async function autoApproveFrames(repo: Repo, seriesId: string): Promise<boolean> {
  const { framesAutoApproved } = await import("@/lib/storyboard/state");
  const series = await repo.getSeries(seriesId);
  return framesAutoApproved(series?.production_settings);
}

async function applySceneMaster(repo: Repo, job: Job, nodeId: string, sceneId: string, url: string): Promise<void> {
  const node = await repo.getNode(nodeId);
  if (!node) return;
  const setups = [...(node.scene_setups ?? [])];
  const idx = setups.findIndex((s) => s.scene_id === sceneId);
  if (idx < 0) {
    console.warn(`[jobs] ${job.id}: la escena ${sceneId} ya no tiene decorado en ${nodeId}; maestra guardada en ${url} sin asignar.`);
    return;
  }
  const p = (job.payload ?? {}) as { prompt?: string };
  const prev = setups[idx].master ?? null;
  const auto = await autoApproveFrames(repo, job.series_id);
  const at = new Date().toISOString();
  setups[idx] = {
    ...setups[idx],
    master: {
      ...(prev ?? {}),
      url,
      prompt: typeof p.prompt === "string" ? p.prompt : prev?.prompt ?? "",
      generated_at: at,
      cost_usd: job.cost_real_usd ?? job.cost_usd ?? null,
      approved_at: auto ? at : null,
      approved_by: auto ? "auto" : null,
      notes: null,
    },
  };
  await repo.updateNode(nodeId, { scene_setups: setups });
  const { sceneSetupFor } = await import("@/lib/storyboard/state");
  const shots = (await repo.listShots(job.series_id)).filter((s) => s.node_id === nodeId && sceneSetupFor({ scene_setups: setups }, s.scene_id)?.scene_id === sceneId);
  for (const s of shots) {
    if (s.keyframe?.approved_at) await repo.updateShot(s.id, { keyframe: { ...s.keyframe, approved_at: null, approved_by: null } });
  }
  await enqueueAutoFrames(repo, job, nodeId, setups[idx]);
}

/**
 * `prepare_storyboard` (storyboard en un paso): la maestra lleva en `payload.auto_frame_shot_ids` las viñetas
 * de su escena, ya pagadas en la misma confirmación de coste. Al llegar la maestra se encolan desde ella
 * (salvo los planos que ya no existan, hayan pasado a continuar al anterior o ya tengan su viñeta en marcha).
 * El bucle del motor recoge los jobs nuevos al acabar el tick (siguen activos).
 */
async function enqueueAutoFrames(repo: Repo, job: Job, nodeId: string, setup: import("@/lib/types").SceneSetup): Promise<void> {
  const ids = (job.payload as { auto_frame_shot_ids?: unknown } | null)?.auto_frame_shot_ids;
  if (!Array.isArray(ids) || !ids.length || !setup.master?.url) return;
  const graph = await repo.getGraph(job.series_id);
  const node = graph?.nodes.find((n) => n.id === nodeId);
  if (!graph || !node) return;
  const { buildShotKeyframeJob, STORYBOARD_IMAGE_COST_USD, STORYBOARD_IMAGE_MODEL } = await import("@/lib/storyboard/prompts");
  const { continuityCase, previousShot, nodeShots } = await import("@/lib/storyboard/state");
  const { isActiveJobStatus } = await import("@/lib/types");
  const shots = nodeShots(graph.shots, nodeId);
  const busy = new Set((await repo.listJobs(job.series_id)).filter((j) => j.target?.entity === "shot_keyframe" && isActiveJobStatus(j.status)).map((j) => j.target?.id));
  const freshNode = { ...node, scene_setups: (node.scene_setups ?? []).map((s) => (s.scene_id === setup.scene_id ? setup : s)) };
  for (const id of ids) {
    const shot = shots.find((s) => s.id === id);
    if (!shot || busy.has(shot.id) || continuityCase(shot, previousShot(shot, shots)) === "A") continue;
    try {
      const built = buildShotKeyframeJob(graph, freshNode, shot, setup);
      await repo.createJob({
        series_id: job.series_id,
        kind: "image",
        provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
        model: STORYBOARD_IMAGE_MODEL.model,
        node_id: nodeId,
        shot_id: shot.id,
        label: `${node.code} · viñeta del plano ${shot.order_index + 1}`,
        target: { entity: "shot_keyframe", id: shot.id },
        cost_usd: STORYBOARD_IMAGE_COST_USD,
        payload: built.payload,
      });
    } catch (e) {
      console.warn(`[jobs] ${job.id}: no se pudo encolar la viñeta del plano ${shot.order_index + 1}:`, e);
    }
  }
}

/** Extrae la duración de un audio (MP3) con ffprobe. No lanza: si falla, devuelve null. */
async function getDuration(url: string): Promise<number | null> {
  try {
    const { execFile } = await import("child_process");
    const { promisify } = await import("util");
    const execFileAsync = promisify(execFile);
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const { writeFile, rm } = await import("fs/promises");
    const path = await import("path");
    const os = await import("os");
    // Nombre único: con Date.now() dos audios terminados en el mismo milisegundo se pisaban el fichero
    // y uno quedaba con duración 0 (narraciones del E1, 22-12-2026).
    const { randomUUID } = await import("crypto");
    const tmp = path.join(os.tmpdir(), `dedalo-audio-${randomUUID()}`);
    await writeFile(tmp, buf);
    try {
      const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", tmp]);
      const d = parseFloat(stdout.trim());
      return Number.isFinite(d) ? d : null;
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  } catch {
    return null;
  }
}

/**
 * Candado en memoria por id: encadena las tareas sobre el mismo episodio (un solo proceso de motor).
 * Exportado para el doblaje (rótulos traducidos y efectos `dub_only` del montaje, `src/lib/dub/*`).
 */
const nodeLocks = new Map<string, Promise<unknown>>();
export async function withNodeLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = nodeLocks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  nodeLocks.set(key, run);
  try {
    return await run;
  } finally {
    if (nodeLocks.get(key) === run) nodeLocks.delete(key);
  }
}

async function applyMontageAudio(repo: Repo, job: Job, id: string, slot: string, url: string, duration: number | null): Promise<void> {
  const node = await repo.getNode(id);
  if (!node || !node.montage) return;
  const montage = node.montage;
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const asset: import("@/lib/types").AudioAsset = {
    url,
    duration_seconds: duration ?? 0,
    model: job.model ?? undefined,
    prompt: typeof payload.prompt === "string" ? payload.prompt : undefined,
    cost_usd: job.cost_real_usd ?? job.cost_usd ?? undefined,
    job_id: job.id,
    created_at: new Date().toISOString(),
  };
  // Busca el item en narration/ambience/music por su id (slot) y le asigna el asset.
  if (montage.narration.some((n) => n.id === slot)) {
    await repo.updateNode(id, { montage: { ...montage, narration: montage.narration.map((n) => (n.id === slot ? { ...n, asset } : n)) } });
    return;
  }
  if (montage.ambience.some((a) => a.id === slot)) {
    await repo.updateNode(id, { montage: { ...montage, ambience: montage.ambience.map((a) => (a.id === slot ? { ...a, asset } : a)) } });
    return;
  }
  if (montage.music.some((m) => m.id === slot)) {
    await repo.updateNode(id, { montage: { ...montage, music: montage.music.map((m) => (m.id === slot ? { ...m, asset } : m)) } });
    return;
  }
  // El tramo ya no existe (montaje reconstruido con otros ids): que no se pierda en silencio.
  console.warn(`[jobs] ${job.id}: el tramo ${slot} ya no está en el montaje de ${id}; audio guardado en ${url} sin asignar.`);
}
