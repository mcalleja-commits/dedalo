/**
 * Tools del Director: Montaje y sonido (departamento de postproducción).
 *
 * - build_montage: construir el timeline por defecto desde los planos generados.
 * - update_montage: editar elementos del montaje (rótulos, subtítulos, recortes, ganancias, mezcla).
 * - render_montage: renderizar el montaje final o animática (solo ffmpeg local, gratis).
 * - assemble_episode: «Montar episodio» de una vez (montaje → audio pendiente → render final).
 */

import { z } from "zod";
import { nanoid } from "nanoid";
import { def, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { buildDefaultTimeline, mergeMontageAssets, type ClipInfo } from "@/lib/montage/timeline";
import { isActiveJobStatus } from "@/lib/types";

// ───────────────────────── build_montage ─────────────────────────

const BUILD_MONTAGE_SCHEMA = z.object({
  node_id: z.string().describe("ID del nodo (episodio) del que construir el montaje"),
  rebuild: z.boolean().optional().describe("true para reconstruir el montaje desde cero (sobrescribe el existente)"),
});

async function runBuildMontage(i: z.infer<typeof BUILD_MONTAGE_SCHEMA>, ctx: ToolContext): Promise<string> {
  const { node_id, rebuild } = i;

  const node = await ctx.repo.getNode(node_id);
  if (!node) throw new Error(`Nodo ${node_id} no encontrado`);

  if (node.montage && !rebuild) {
    return `El episodio ${node.code} ya tiene un montaje. Usa rebuild: true para reconstruirlo desde cero.`;
  }

  const series = await ctx.repo.getSeries(node.series_id);
  if (!series) throw new Error(`Serie ${node.series_id} no encontrada`);

  const shots = (await ctx.repo.listShots(node.series_id))
    .filter((s) => s.node_id === node_id)
    .sort((a, b) => a.order_index - b.order_index);

  if (shots.length === 0) {
    return `El episodio ${node.code} no tiene planos todavía.`;
  }

  // Preparar datos de clips
  // ¿Trae audio cada clip? ffprobe lee solo la cabecera del MP4 remoto; si falla, «no se sabe».
  const { hasAudioStream } = await import("@/lib/montage/audio-analysis");
  const hasAudio = await Promise.all(
    shots.map((s) => (s.clip_video_url ? hasAudioStream(s.clip_video_url).catch(() => null) : Promise.resolve(null))),
  );
  const clips: ClipInfo[] = shots.map((s, i) => ({
    shot: s,
    duration: s.duration_seconds,
    has_audio: hasAudio[i],
  }));

  // Obtener líneas de diálogo/narración del episodio
  const allLines = await ctx.repo.listLines(node.series_id);
  const lines = allLines.filter((l) => l.node_id === node_id);

  // Obtener jobs de generación (para detectar narración ya incrustada en clips)
  const allJobs = await ctx.repo.listJobs(node.series_id);
  const jobs = allJobs.filter((j) => j.node_id === node_id && j.kind === "video");

  // Construir timeline
  const result = buildDefaultTimeline(clips, lines, node.script_doc ?? null, series.production_settings ?? null, jobs, series.music_spec ?? null);

  // Diseño de sonido: ambientes de escena solo con el fondo continuo y golpes al fotograma en los clips
  // mudos (prompts en inglés para ElevenLabs). Reutiliza el diseño anterior de las mismas notas.
  {
    const { designMontageAmbience } = await import("@/lib/montage/sound-design");
    const d = await designMontageAmbience(result.montage, node.montage ?? null, shots);
    result.warnings.push(...d.warnings);
  }

  // Guardar en el nodo, conservando ids y audios ya generados de los tramos que no cambian. Las anclas se
  // toman del timeline limpio y, con los recortes/velocidades conservados, se recalculan los segundos.
  const { anchorItems, retimeAnchored } = await import("@/lib/montage/anchors");
  const { montage: merged, kept } = mergeMontageAssets(anchorItems(result.montage), node.montage ?? null);
  result.montage = retimeAnchored(merged);
  if (kept) result.warnings.push(`Se conservan ${kept} audio(s) ya generados (narración/ambiente/música) de los tramos que no han cambiado.`);
  await ctx.repo.updateNode(node_id, {
    montage: result.montage,
  });

  const warnings = result.warnings.length > 0 ? `\n\nAvisos:\n${result.warnings.map((w) => `- ${w}`).join("\n")}` : "";

  return `Timeline de montaje construido para el episodio ${node.code}:
- ${result.montage.clips.length} clip(s)
- ${result.montage.titles.length} rótulo(s)
- ${result.montage.subtitles.length} subtítulo(s)
- ${result.montage.narration.length} línea(s) de narración
- ${result.montage.ambience.length} ambiente(s)
- ${result.montage.music.length} tramo(s) de música${warnings}`;
}

const BUILD_MONTAGE = def({
  name: "build_montage",
  description: "Construye el timeline de montaje del episodio desde los planos generados",
  schema: BUILD_MONTAGE_SCHEMA,
  run: runBuildMontage,
});

// ───────────────────────── update_montage ─────────────────────────

const UPDATE_MONTAGE_SCHEMA = z.object({
  node_id: z.string().describe("ID del nodo (episodio) cuyo montaje editar"),
  clips: z.array(z.any()).optional().describe("Recortes de clips: [{ shot_id, in, out, speed, gain_db }]"),
  titles: z.array(z.any()).optional().describe("Rótulos: lista COMPLETA [{ id?, from, to, text, kind, position }] (los que no pases se quitan). Con id se mezcla con el existente (basta {id, from, to} para moverlo); id ausente = crear nuevo."),
  subtitles: z.array(z.any()).optional().describe("Subtítulos: lista COMPLETA [{ id?, from, to, text, speaker }]. Con id se mezcla con el existente; id ausente = crear nuevo."),
  mix: z.any().optional().describe("Ajustes de mezcla: { ducking, loudness_lufs, burn_subtitles }"),
  audio: z
    .array(z.object({ id: z.string(), from: z.number().optional(), to: z.number().optional(), gain_db: z.number().optional() }))
    .optional()
    .describe(
      "Ajustes de tramos de narración/ambiente/música por id: posición y ganancia (dB sobre la referencia de sonoridad del render: música -8 por defecto, ambiente -14, narración 0). No toca sus audios.",
    ),
  add_sfx: z
    .array(
      z.object({
        prompt: z.string().min(3).describe("Diseño de sonido EN INGLÉS: qué suena, sin música de fondo (p. ej. «a tiny wind-up music box melody, delicate metallic chimes, steady tempo»)."),
        source_text: z.string().optional().describe("Lo que pidió el usuario o el guion, en español (para enseñarlo)."),
        start_shot_id: z.string().describe("Plano donde empieza el efecto."),
        start_offset: z.number().min(0).describe("Segundos desde el INICIO de ese plano (en el montaje)."),
        end_shot_id: z.string().describe("Plano donde acaba (puede ser otro: así cruza el corte)."),
        end_offset: z.number().max(0).describe("Segundos desde el FINAL de ese plano: 0 = hasta su final, -1 = un segundo antes."),
        gain_db: z.number().optional().describe("Ganancia sobre la referencia del ambiente (-14 dB). Por defecto 0."),
      }),
    )
    .optional()
    .describe(
      "Efectos de sonido NUEVOS en el montaje, anclados a planos: un sonido que debe seguir tras un corte (una caja de música, una alarma, un motor) y que el clip siguiente no trae. Quedan sin audio: genéralo con generate_montage_audio (de pago, con su coste) y luego render_montage.",
    ),
  remove_audio: z.array(z.string()).optional().describe("Ids de tramos de ambiente/efecto del montaje que se quitan."),
});

async function runUpdateMontage(i: z.infer<typeof UPDATE_MONTAGE_SCHEMA>, ctx: ToolContext): Promise<string> {
  const { node_id, clips, titles, subtitles, mix, audio, add_sfx, remove_audio } = i;

  const node = await ctx.repo.getNode(node_id);
  if (!node || !node.montage) {
    throw new Error(`El nodo ${node_id} no tiene montaje. Usa build_montage primero.`);
  }

  const montage = node.montage;
  const changes: string[] = [];

  // Actualizar clips
  if (clips) {
    for (const c of clips) {
      const idx = montage.clips.findIndex((mc) => mc.shot_id === c.shot_id);
      if (idx === -1) {
        changes.push(`Clip ${c.shot_id} no encontrado`);
        continue;
      }
      if (c.in !== undefined) montage.clips[idx].in = c.in;
      if (c.out !== undefined) montage.clips[idx].out = c.out;
      if (c.speed !== undefined) montage.clips[idx].speed = c.speed;
      if (c.gain_db !== undefined) montage.clips[idx].gain_db = c.gain_db;
      changes.push(`Clip ${c.shot_id} actualizado`);
    }
  }

  // Actualizar rótulos
  if (titles) {
    // Con `id`, se MEZCLA con el rótulo que ya había (30-12-2026: pasar solo {id, from, to} borraba el texto,
    // el tipo y el anclaje, y el render fallaba). Sin `id`, rótulo nuevo.
    montage.titles = titles.map((t) => {
      const prev = t.id ? montage.titles.find((x) => x.id === t.id) : undefined;
      return { ...(prev ?? {}), ...t, id: t.id ?? nanoid() };
    });
    changes.push(`${titles.length} rótulo(s) actualizado(s)`);
  }

  // Actualizar subtítulos
  if (subtitles) {
    montage.subtitles = subtitles.map((s) => {
      const prev = s.id ? montage.subtitles.find((x) => x.id === s.id) : undefined;
      return { ...(prev ?? {}), ...s, id: s.id ?? nanoid() };
    });
    changes.push(`${subtitles.length} subtítulo(s) actualizado(s)`);
  }

  // Ajustes de tramos de audio (narración, ambiente, música) por id
  if (audio) {
    for (const a of audio) {
      const item = [...montage.narration, ...montage.ambience, ...montage.music].find((x) => x.id === a.id);
      if (!item) {
        changes.push(`Tramo de audio ${a.id} no encontrado`);
        continue;
      }
      if (a.from !== undefined) item.from = a.from;
      if (a.to !== undefined) item.to = a.to;
      if (a.gain_db !== undefined) item.gain_db = a.gain_db;
      changes.push(`Tramo de audio ${a.id} actualizado`);
    }
  }

  // Efectos nuevos anclados a planos (cruzan el corte: caso real E1 de «El arca de los creadores»,
  // 24-12-2026, la caja de música del juguete sonaba al final del clip 3 y el 4 arrancaba sin ella).
  if (add_sfx?.length) {
    for (const x of add_sfx) {
      const startIdx = montage.clips.findIndex((c) => c.shot_id === x.start_shot_id);
      const endIdx = montage.clips.findIndex((c) => c.shot_id === x.end_shot_id);
      if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
        changes.push(`Efecto «${x.prompt.slice(0, 40)}»: planos no encontrados en el montaje o en orden inverso`);
        continue;
      }
      montage.ambience.push({
        id: nanoid(),
        from: 0,
        to: 0,
        kind: "bed",
        prompt: x.prompt,
        source_text: x.source_text ?? null,
        start_anchor: { shot_id: x.start_shot_id, offset: x.start_offset },
        end_anchor: { shot_id: x.end_shot_id, offset: x.end_offset },
        gain_db: x.gain_db ?? 0,
        asset: null,
        manual: true,
      });
      changes.push(`Efecto añadido (sin audio todavía): «${x.source_text ?? x.prompt}»`);
    }
  }
  if (remove_audio?.length) {
    const before = montage.ambience.length;
    montage.ambience = montage.ambience.filter((x) => !remove_audio.includes(x.id));
    changes.push(`${before - montage.ambience.length} tramo(s) de ambiente/efecto quitado(s)`);
  }

  // Actualizar mezcla
  if (mix) {
    montage.mix = { ...montage.mix, ...mix };
    changes.push("Ajustes de mezcla actualizados");
  }

  montage.updated_at = new Date().toISOString();

  // Recortes/velocidades nuevos: rótulos, música y ambientes anclados siguen a sus planos.
  const { retimeAnchored } = await import("@/lib/montage/anchors");
  await ctx.repo.updateNode(node_id, { montage: clips || add_sfx?.length ? retimeAnchored(montage) : montage });

  return `Montaje del episodio ${node.code} actualizado:\n${changes.map((c) => `- ${c}`).join("\n")}`;
}

const UPDATE_MONTAGE = def({
  name: "update_montage",
  description: "Actualiza elementos del montaje (rótulos, subtítulos, recortes, ganancias, mezcla)",
  schema: UPDATE_MONTAGE_SCHEMA,
  run: runUpdateMontage,
});

// ───────────────────────── render_montage ─────────────────────────

const RENDER_MONTAGE_SCHEMA = z.object({
  node_id: z.string().describe("ID del nodo (episodio) a renderizar"),
  mode: z.enum(["final", "animatic"]).describe('Modo: "final" (con clips reales) o "animatic" (fotogramas congelados)'),
});

async function runRenderMontage(i: z.infer<typeof RENDER_MONTAGE_SCHEMA>, ctx: ToolContext): Promise<string> {
  const { node_id, mode } = i;

  const node = await ctx.repo.getNode(node_id);
  if (!node || !node.montage) {
    throw new Error(`El nodo ${node_id} no tiene montaje. Usa build_montage primero.`);
  }

  // Registrar job de merge con modo montage/animatic
  const job = await ctx.repo.createJob({
    series_id: node.series_id,
    node_id,
    kind: "merge",
    status: "queued",
    order_index: 0,
    payload: { mode },
    cost_usd: 0,
    cost_real_usd: 0,
  });

  // Kick del motor
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();

  // Avisa de lo que saldrá incompleto (renderiza igual: el usuario puede querer verlo así).
  const gaps: string[] = [];
  if (mode === "final") {
    const shots = (await ctx.repo.listShots(node.series_id)).filter((s) => s.node_id === node.id);
    const noClip = shots.filter((s) => !s.clip_video_url).length;
    if (noClip) gaps.push(`${noClip} plano(s) sin clip (saldrán como fotograma fijo)`);
    const m = node.montage;
    const noAudio = [...m.narration, ...m.ambience, ...m.music].filter((x) => !x.asset).length;
    if (noAudio) gaps.push(`${noAudio} tramo(s) de narración/ambiente/música sin audio (saldrán en silencio; usa assemble_episode o generate_montage_audio)`);
  }
  const gapNote = gaps.length ? `\n\nOjo: ${gaps.join("; ")}.` : "";
  return `Render ${mode === "animatic" ? "animático" : "final"} del episodio ${node.code} en cola (job ${job.id}). Solo ffmpeg local, sin coste.${gapNote}`;
}

const RENDER_MONTAGE = def({
  name: "render_montage",
  description: "Renderiza el montaje del episodio (final con clips o animática con fotogramas)",
  schema: RENDER_MONTAGE_SCHEMA,
  run: runRenderMontage,
});

// ───────────────────────── assemble_episode ─────────────────────────

const ASSEMBLE_EPISODE_SCHEMA = z.object({
  node_id: z.string().describe("ID del nodo (episodio) a montar"),
  dry_run: z.boolean().optional().describe("true para ver qué haría y cuánto cuesta el audio pendiente, sin encargar nada."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste del audio en este turno."),
  language: z
    .string()
    .optional()
    .describe('Idioma de un DOBLAJE ya creado (BCP-47, p. ej. "fr-FR"): renderiza el episodio en ese idioma. Exige el original montado y todas las frases con su toma de voz vigente. Sin él, el original.'),
});

/**
 * «Montar episodio» (22-12-2026): en un paso, lo que antes eran cuatro botones en orden.
 * 1) Comprueba lo imprescindible: todos los clips generados y el kit musical APROBADO.
 * 2) Construye el montaje si no lo hay o si cambió la lista de planos (si no, conserva el actual con sus
 *    retoques: recortes, velocidades, rótulos y subtítulos editados).
 * 3) Encarga el audio que falte (narración, ambiente, música): DE PAGO, con el coste confirmado.
 * 4) Encola el render final DEPENDIENTE de esos audios: el motor lo lanza al terminar y lo cancela si uno falla.
 */
export async function runAssembleEpisode(
  i: z.infer<typeof ASSEMBLE_EPISODE_SCHEMA>,
  ctx: ToolContext,
  opts: import("./music").MontageJobsOptions = {},
): Promise<ToolOutcome> {
  const node = await ctx.repo.getNode(i.node_id);
  if (!node) return { status: "error", message: `Nodo ${i.node_id} no encontrado.` };
  const series = await ctx.repo.getSeries(node.series_id);
  if (!series) return { status: "error", message: "Serie no encontrada." };

  const shots = (await ctx.repo.listShots(node.series_id)).filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  if (!shots.length) return { status: "blocked", code: "no_shots", message: `El episodio ${node.code} no tiene planos todavía.` };
  const missing = shots.map((s, k) => ({ s, n: k + 1 })).filter(({ s }) => !s.clip_video_url);
  if (missing.length) {
    return {
      status: "blocked",
      code: "missing_clips",
      message: `Faltan ${missing.length} de ${shots.length} clips en ${node.code} (planos ${missing.map((m) => `#${m.n}`).join(", ")}). Genéralos antes de montar.`,
    };
  }
  // Clips que se están generando (en cola, enviándose o procesándose): el montaje cogería el vídeo viejo.
  const shotNo = new Map(shots.map((s, k) => [s.id, k + 1]));
  const generating = (await ctx.repo.listJobs(node.series_id)).filter(
    (j) => (j.kind === "video" || j.kind === "image") && !!j.shot_id && shotNo.has(j.shot_id) && isActiveJobStatus(j.status),
  );
  if (generating.length) {
    const nums = Array.from(new Set(generating.map((j) => shotNo.get(j.shot_id!)!))).sort((a, b) => a - b);
    return {
      status: "blocked",
      code: "clips_generating",
      message: `Hay ${nums.length} clip(s) de ${node.code} generándose (planos ${nums.map((n) => `#${n}`).join(", ")}). Espera a que terminen antes de montar.`,
    };
  }
  const kit = series.music_spec;
  if (!kit) return { status: "blocked", code: "no_music_kit", message: "La serie no tiene kit musical. Créalo en la pestaña «Música» (o pídeselo al Director) y apruébalo antes de montar." };
  if (!kit.approved_at) return { status: "blocked", code: "music_kit_not_approved", message: "El kit musical está pendiente de aprobar. Escúchalo y apruébalo en la pestaña «Música» antes de montar." };

  // 1a. Doblaje (24-12-2026): el idioma tiene que ser uno de los doblajes de la serie.
  let lang: string | null = null;
  if (i.language) {
    const want = i.language.trim().toLowerCase();
    const dubs = await import("@/lib/dub/store").then((m) => m.listSeriesDubs(ctx.repo, series.id));
    lang = dubs.find((d) => d.lang.toLowerCase() === want)?.lang ?? dubs.find((d) => d.lang.toLowerCase().split("-")[0] === want.split("-")[0])?.lang ?? null;
    if (!lang) {
      const list = dubs.map((d) => d.lang).join(", ");
      return { status: "error", code: "no_dub", message: `No hay doblaje en ${i.language}.${list ? ` Doblajes: ${list}.` : " Créalo con create_dub."}` };
    }
  }

  // 1b. ¿Ya se está montando? (render final en cola o en marcha): no se duplica; se informa del progreso
  // con los jobs del montaje en curso para que la UI los siga. Cada idioma es un render distinto: el del
  // original no bloquea el de un doblaje ni al revés.
  const nodeJobs = (await ctx.repo.listJobs(node.series_id)).filter((j) => j.node_id === node.id);
  const activeRender = nodeJobs.find((j) => {
    const p = j.payload as { mode?: string; lang?: string | null } | null;
    return j.kind === "merge" && isActiveJobStatus(j.status) && p?.mode === "final" && (p?.lang ?? null) === lang;
  });
  if (activeRender) {
    const deps = (activeRender.depends_on_job_ids ?? []).map((id) => nodeJobs.find((j) => j.id === id)).filter((j): j is NonNullable<typeof j> => !!j);
    const pending = deps.filter((j) => isActiveJobStatus(j.status)).length;
    const msg = pending
      ? `${node.code} ya se está montando: ${deps.length - pending} de ${deps.length} audio(s) listos; el render final (job ${activeRender.id}) arranca solo cuando terminen.`
      : `${node.code} ya se está montando: el render final (job ${activeRender.id}) está en marcha.`;
    return { status: "ok", message: msg, data: { job_ids: [...deps.map((j) => j.id), activeRender.id], render_job_id: activeRender.id } };
  }

  // 2. Montaje: solo se reconstruye si falta o si los planos ya no son los del montaje.
  // Mismos planos Y mismos clips: un clip regenerado (otra URL, quizá otra duración) obliga a reconstruir,
  // o el montaje lo seguiría cortando con el recorte del vídeo anterior. Los montajes sin `src_url`
  // (anteriores al 23-12-2026) se reconstruyen una vez para guardarla.
  const sameShots =
    !!node.montage &&
    node.montage.clips.map((c) => c.shot_id).join(",") === shots.map((s) => s.id).join(",") &&
    node.montage.clips.every((c) => !!c.src_url && c.src_url === shots.find((s) => s.id === c.shot_id)?.clip_video_url);
  const steps: string[] = [];
  const dubWarnings: string[] = [];
  if (lang) {
    // El doblaje se monta sobre el montaje del ORIGINAL (recortes, tiempos de cada voz): no se reconstruye aquí.
    if (!node.montage || !sameShots) {
      return {
        status: "blocked",
        code: "original_not_assembled",
        message: `El montaje original de ${node.code} ${node.montage ? "no está al día (cambiaron los planos o los clips)" : "no existe"}. Monta primero el original (assemble_episode sin idioma) y después el doblaje.`,
      };
    }
    const { spokenLines, takeIsCurrent, dubLineState } = await import("@/lib/dub/text");
    const lines = spokenLines((await ctx.repo.listLines(node.series_id)).filter((l) => l.node_id === node.id));
    const shotNum = new Map(shots.map((s, k) => [s.id, k + 1]));
    const missingTakes = lines.filter((l) => !takeIsCurrent(l.translations?.[lang!]));
    if (missingTakes.length) {
      const why = (l: (typeof lines)[number]) => {
        const st = dubLineState(l.translations?.[lang!], false);
        return st === "untranslated" ? "sin traducir" : st === "stale_take" ? "toma vieja" : st === "failed" ? "toma fallida" : "sin voz";
      };
      const list = missingTakes
        .slice(0, 15)
        .map((l) => `- plano #${shotNum.get(l.shot_id ?? "") ?? "?"} · ${l.speaker ?? "Narrador"}: «${(l.translations?.[lang!]?.text ?? l.text).slice(0, 60)}» (${why(l)})`)
        .join("\n");
      return {
        status: "blocked",
        code: "dub_lines_missing",
        message: `${missingTakes.length} de ${lines.length} frase(s) de ${node.code} no tienen su toma vigente en ${lang}:\n${list}${missingTakes.length > 15 ? `\n- … y ${missingTakes.length - 15} más` : ""}\n\nGenéralas con generate_dub_voices (o tradúcelas con create_dub) antes de montar el doblaje.`,
        data: { line_ids: missingTakes.map((l) => l.id) },
      };
    }
    const m = node.montage;
    const tt = m.title_translations?.[lang] ?? {};
    const untitled = m.titles.filter((t) => t.text?.trim() && !tt[t.id]).length;
    if (untitled) dubWarnings.push(`${untitled} rótulo(s) sin traducir: saldrán en el idioma original (create_dub los traduce).`);
    if (!m.output) dubWarnings.push("El original aún no se ha renderizado: los tiempos de cada voz se estiman en vez de medirse.");
    const withEvents = shots.filter((s) => s.audio_stems?.clip_url === s.clip_video_url && s.audio_stems?.under_voice_events?.length);
    if (withEvents.length && !m.ambience.some((a) => a.dub_only)) {
      dubWarnings.push(`${withEvents.length} plano(s) tienen golpes bajo la voz que el fondo sin voz pierde: repónlos con prepare_dub_sfx.`);
    }
    steps.push(`Doblaje en ${lang}: las ${lines.length} frase(s) tienen su toma.`);
  } else if (!sameShots) {
    // También en dry_run: construir el montaje es gratis y no destruye nada (conserva recortes y audios ya
    // generados), y sin él no se puede calcular qué audio falta ni su coste. La UI siempre llama primero
    // con dry_run para enseñar el diálogo de confirmación: si no se construyera aquí, fallaría con
    // «no tiene montaje» en cualquier episodio que se monte por primera vez.
    await runBuildMontage({ node_id: node.id, rebuild: true }, ctx);
    const built = await ctx.repo.getNode(node.id);
    if (!built?.montage) return { status: "error", message: `No se pudo construir el montaje de ${node.code}.` };
    ctx.emit({ type: "patch", seriesId: node.series_id });
    steps.push(node.montage ? "Montaje reconstruido: cambiaron los planos; se conservan recortes y audios." : "Montaje construido.");
  } else steps.push("Se conserva el montaje actual con sus retoques.");
  const header = `**Montar ${node.code}${lang ? ` · ${lang}` : ""}**\n\n${steps.map((s) => `- ${s}`).join("\n")}`;

  // 3. Audio pendiente (de pago, con confirmación). Mismo contrato de confirmación que generate_montage_audio.
  const { runGenerateMontageAudio } = await import("./music");
  const audio = await runGenerateMontageAudio({ node_id: node.id, dry_run: i.dry_run, user_confirmed_cost: i.user_confirmed_cost }, ctx, opts);
  if (audio.status === "needs_confirmation") {
    return {
      ...audio,
      warnings: [...(audio.warnings ?? []), ...dubWarnings],
      message: `${header}\n- Después del audio se renderiza el episodio final (gratis).\n\n${audio.message}\n\n¿Genero el audio y monto el episodio?`,
    };
  }
  if (audio.status !== "ok") return { ...audio, message: `No se puede montar ${node.code}: ${audio.message}` };
  // Sin audio de pago que confirmar: igualmente se pide el visto bueno (gratis). Un "ok" en dry_run no
  // lanzaría nada: la UI (runToolWithConfirm) da por terminado el flujo en cuanto no hay confirmación.
  if (i.dry_run) {
    return {
      status: "needs_confirmation",
      message: `${header}\n- ${audio.message}\n\n¿Renderizo el episodio final? (gratis)`,
      cost_usd: 0,
      warnings: [...(audio.warnings ?? []), ...dubWarnings],
      options: [
        { id: "yes", label: "Sí, montar", input_patch: { dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  const audioJobs = ((audio.data as { job_ids?: string[] } | undefined)?.job_ids ?? []).filter(Boolean);

  // 4. Render final, encadenado al audio.
  const job = await ctx.repo.createJob({
    series_id: node.series_id,
    node_id: node.id,
    kind: "merge",
    status: "queued",
    // Dentro del lote de producción (montaje final automático), detrás de sus audios.
    order_index: opts.batchId ? (opts.orderStart ?? 0) + audioJobsCount(audio) : 0,
    batch_id: opts.batchId ?? null,
    // Con idioma, el render del doblaje (bloque A: voces de `line.translations[lang]`, rótulos traducidos,
    // efectos `dub_only`; salida en `montage.outputs[lang]`).
    payload: lang ? { mode: "final", lang } : { mode: "final" },
    label: lang ? `Render ${lang} · ${node.code}` : `Render final · ${node.code}`,
    depends_on_job_ids: audioJobs.length ? audioJobs : null,
    cost_usd: 0,
    cost_real_usd: 0,
  });
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();
  ctx.emit({ type: "patch", seriesId: node.series_id });
  const wait = audioJobs.length ? ` El render final (job ${job.id}) empieza solo cuando terminen los ${audioJobs.length} audio(s).` : ` Render final en cola (job ${job.id}).`;
  return {
    status: "ok",
    message: `Montando ${node.code}${lang ? ` en ${lang}` : ""}: ${steps.join(" ")} ${audio.message}${wait}`,
    warnings: lang ? [...(audio.warnings ?? []), ...dubWarnings] : audio.warnings,
    data: { job_ids: [...audioJobs, job.id], render_job_id: job.id },
  };
}

function audioJobsCount(audio: ToolOutcome): number {
  return ((audio.data as { job_ids?: string[] } | undefined)?.job_ids ?? []).filter(Boolean).length;
}

const ASSEMBLE_EPISODE = def({
  name: "assemble_episode",
  description:
    "«Montar episodio» en un paso: comprueba que estén todos los clips y el kit musical aprobado, construye el montaje " +
    "si hace falta (conserva los retoques), encarga el audio pendiente (narración, ambiente, música: DE PAGO, con " +
    "confirmación del coste) y encola el render final, que arranca solo al terminar el audio. Úsala cuando el usuario " +
    "pida montar o terminar un episodio; las tools sueltas quedan para retoques. Con `language` (un doblaje ya creado) renderiza el " +
    "episodio en ese idioma sobre el montaje del original: exige todas las frases con su toma de voz vigente (si no, devuelve la lista).",
  schema: ASSEMBLE_EPISODE_SCHEMA,
  run: async (i, ctx) => outcomeToText(await runAssembleEpisode(i as z.infer<typeof ASSEMBLE_EPISODE_SCHEMA>, ctx), "assemble_episode"),
  runStructured: (i, ctx) => runAssembleEpisode(i as z.infer<typeof ASSEMBLE_EPISODE_SCHEMA>, ctx),
});

export const MONTAGE_TOOLS: ToolDef[] = [BUILD_MONTAGE, UPDATE_MONTAGE, RENDER_MONTAGE, ASSEMBLE_EPISODE];
