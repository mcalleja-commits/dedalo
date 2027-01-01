/**
 * Tools del Director: departamento de música y audio (fase de estilo y montaje).
 *
 * - `propose_music_kit`: propone el kit musical de la serie (gratis, solo LLM).
 * - `set_music_kit` / `approve_music_kit`: guarda el kit propuesto.
 * - `generate_music_demo`: genera un demo corto (10-30 s) de un cue o del tema principal (DE PAGO).
 * - `generate_montage_audio`: encola los jobs de narración/ambiente/música del montaje que no tengan
 *   asset (DE PAGO, con confirmación explícita del usuario y coste ANTES de encolar).
 *
 * La narración NO diseña voces: usa la voz ya elegida del narrador (Character con kind="narrator"). Si
 * no hay narrador, avisa y no encola nada.
 */
import { spokenText } from "@/lib/pronunciation";
import { z } from "zod";
import { def, needSeries, budgetCap, isConfirmationMessage, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { proposeMusicKit, validateMusicKit } from "@/lib/music/kit";
import {
  buildAmbiencePrompt,
  estimateNarrationCost,
  estimateMontageAudioCost,
  MUSIC_COST_PER_SECOND,
  musicCompositionPlan,
} from "@/lib/music/prompts";
import { ACTIVE_JOB_STATUSES, type MusicKit } from "@/lib/types";
import { VOICE_CLONE_ENGINE, VOICE_CLONE_TTS_MODEL } from "@/lib/providers/vulcano";

// ───────────────────────── propose_music_kit ─────────────────────────

const PROPOSE_MUSIC_KIT_SCHEMA = z.object({
  dry_run: z.boolean().optional().describe("true para ver el plan sin llamar al LLM (sin coste)."),
  brief: z.string().optional().describe(
    "Encargo concreto que el kit DEBE cumplir: los cues por función dramática que pide el usuario o el guion, su instrumentación, los leitmotivs (de quién) y el carácter. Pásalo SIEMPRE que el usuario haya pedido algo concreto.",
  ),
});

async function runProposeMusicKit(i: z.infer<typeof PROPOSE_MUSIC_KIT_SCHEMA>, ctx: ToolContext): Promise<string> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return "Error: serie no encontrada.";

  if (i.dry_run) {
    return (
      `(dry_run) Se llamaría a Opus con un prompt de ~1200 tokens para diseñar el kit musical de "${series.title}" ` +
      `(género: ${series.genre ?? "desconocido"}, tono: ${series.tone ?? "desconocido"}). ` +
      `Coste estimado: ~$0.015. Llama sin dry_run para generar el kit real.`
    );
  }

  const characters = await ctx.repo.listCharacters(sid);
  const locations = await ctx.repo.listLocations(sid);

  const kit = await proposeMusicKit({ series, characters, locations, brief: i.brief ?? null });

  // Guarda el kit en la serie (sin aprobarlo todavía: `approved_at` a null).
  await ctx.repo.updateSeries(sid, { music_spec: kit });
  ctx.emit({ type: "patch", seriesId: sid });

  const cueList = kit.cues.map((c) => `- ${c.label} (${c.function}, intensidad ${c.intensity}): ${c.instruments}`).join("\n");
  const lmList = kit.leitmotifs.map((lm) => `- ${lm.label} (${lm.owner.kind}: ${lm.owner.name ?? "sin asignar"}): ${lm.description}`).join("\n");

  return (
    `✅ Kit musical propuesto para "${series.title}" (guardado en la serie, pendiente de aprobación):\n\n` +
    `**Identidad sonora:** ${kit.identity}\n\n` +
    `**Tema principal:** ${kit.main_theme.description} (${kit.main_theme.instruments})\n\n` +
    `**Leitmotivs** (${kit.leitmotifs.length}):\n${lmList}\n\n` +
    `**Cues** (${kit.cues.length}):\n${cueList}\n\n` +
    `Revísalo con el usuario. Si está bien, apruébalo con approve_music_kit. Si quiere cambios concretos, ` +
    `update_music_kit (cambia o añade cues y leitmotivs sin rehacer el kit). Para escuchar un cue o el tema, ` +
    `generate_music_demo (cuesta ~$0.08-0.14 por demo de 10-30 s).`
  );
}

// ───────────────────────── update_music_kit ─────────────────────────

const LEITMOTIF_PATCH = z.object({
  id: z.string().optional().describe("id existente (lm_1…) para cambiarlo; sin id se añade uno nuevo"),
  label: z.string().optional(),
  owner: z.object({ kind: z.enum(["character", "location", "people", "idea"]), id: z.string().nullish(), name: z.string().nullish() }).optional(),
  description: z.string().optional().describe("cómo suena, EN INGLÉS"),
  instruments: z.string().optional().describe("EN INGLÉS"),
  remove: z.boolean().optional().describe("true para quitarlo"),
});
const CUE_PATCH = z.object({
  id: z.string().optional().describe("id existente (cue_1…) para cambiarlo; sin id se añade uno nuevo"),
  function: z.string().optional().describe("calma, canto, batalla, tension, revelacion, emocion, accion, misterio, humor, romance, gancho, rock…"),
  label: z.string().optional(),
  prompt: z.string().optional().describe("prompt EN INGLÉS para Eleven Music: estilo, instrumentos, tempo, carácter. Sin obras ni compositores reales"),
  instruments: z.string().optional().describe("EN INGLÉS"),
  tempo_bpm: z.number().nullish(),
  intensity: z.number().int().min(1).max(5).optional(),
  leitmotif_ids: z.array(z.string()).nullish(),
  remove: z.boolean().optional().describe("true para quitarlo"),
});
const UPDATE_MUSIC_KIT_SCHEMA = z.object({
  identity: z.string().optional(),
  main_theme: z.object({ description: z.string().optional(), instruments: z.string().optional() }).optional(),
  leitmotifs: z.array(LEITMOTIF_PATCH).optional(),
  cues: z.array(CUE_PATCH).optional(),
  source_music_notes: z.string().nullish(),
});

async function runUpdateMusicKit(i: z.infer<typeof UPDATE_MUSIC_KIT_SCHEMA>, ctx: ToolContext): Promise<string> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return "Error: serie no encontrada.";
  if (!series.music_spec) return "No hay kit musical. Llama primero a propose_music_kit.";
  const kit: MusicKit = structuredClone(series.music_spec);
  if (i.identity) kit.identity = i.identity;
  if (i.main_theme) kit.main_theme = { ...kit.main_theme, ...Object.fromEntries(Object.entries(i.main_theme).filter(([, v]) => v)) };
  if (i.source_music_notes !== undefined) kit.source_music_notes = i.source_music_notes;

  const nextId = (prefix: string, ids: string[]) => {
    let n = ids.length + 1;
    while (ids.includes(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  };
  for (const p of i.leitmotifs ?? []) {
    const idx = p.id ? kit.leitmotifs.findIndex((l) => l.id === p.id) : -1;
    if (p.remove) { if (idx >= 0) kit.leitmotifs.splice(idx, 1); continue; }
    const { remove: _r, ...fields } = p;
    void _r;
    if (idx >= 0) kit.leitmotifs[idx] = { ...kit.leitmotifs[idx], ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) };
    else {
      if (!p.label || !p.owner || !p.description || !p.instruments) return `❌ Leitmotiv nuevo incompleto: necesita label, owner, description e instruments.`;
      kit.leitmotifs.push({ id: nextId("lm_", kit.leitmotifs.map((l) => l.id)), label: p.label, owner: p.owner, description: p.description, instruments: p.instruments });
    }
  }
  for (const p of i.cues ?? []) {
    const idx = p.id ? kit.cues.findIndex((c) => c.id === p.id) : -1;
    if (p.remove) { if (idx >= 0) kit.cues.splice(idx, 1); continue; }
    const { remove: _r, ...fields } = p;
    void _r;
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<MusicKit["cues"][number]>;
    if (idx >= 0) {
      const before = kit.cues[idx];
      kit.cues[idx] = { ...before, ...clean, id: before.id };
      // Si cambia lo que suena, la demo vieja ya no vale.
      if (clean.prompt || clean.instruments) kit.cues[idx].demo = null;
    } else {
      if (!p.function || !p.label || !p.prompt || !p.instruments || !p.intensity) return `❌ Cue nuevo incompleto: necesita function, label, prompt, instruments e intensity.`;
      kit.cues.push({
        id: nextId("cue_", kit.cues.map((c) => c.id)), function: p.function, label: p.label, prompt: p.prompt,
        instruments: p.instruments, tempo_bpm: p.tempo_bpm ?? null, intensity: p.intensity as 1 | 2 | 3 | 4 | 5,
        leitmotif_ids: p.leitmotif_ids ?? null, demo: null,
      });
    }
  }
  const validation = validateMusicKit(kit);
  if (!validation.ok) return `❌ El kit quedaría inválido, no se guarda:\n- ${validation.errors.join("\n- ")}`;
  kit.approved_at = null; // cualquier cambio pide aprobarlo otra vez
  kit.updated_at = new Date().toISOString();
  await ctx.repo.updateSeries(sid, { music_spec: kit });
  ctx.emit({ type: "patch", seriesId: sid });
  const cueList = kit.cues.map((c) => `- ${c.id} · ${c.label} (${c.function}, ${c.intensity}): ${c.instruments}`).join("\n");
  const lmList = kit.leitmotifs.map((l) => `- ${l.id} · ${l.label} (${l.owner.name ?? l.owner.kind})`).join("\n");
  return `✅ Kit musical actualizado (pendiente de aprobación).\n\n**Leitmotivs:**\n${lmList}\n\n**Cues:**\n${cueList}`;
}

// ───────────────────────── approve_music_kit ─────────────────────────

const APPROVE_MUSIC_KIT_SCHEMA = z.object({});

async function runApproveMusicKit(i: z.infer<typeof APPROVE_MUSIC_KIT_SCHEMA>, ctx: ToolContext): Promise<string> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return "Error: serie no encontrada.";
  if (!series.music_spec) {
    return "No hay ningún kit musical propuesto. Llama primero a propose_music_kit.";
  }

  const validation = validateMusicKit(series.music_spec);
  if (!validation.ok) {
    return `⚠️ El kit musical tiene errores y no se puede aprobar:\n- ${validation.errors.join("\n- ")}\n\nCorrígelos con update_music_kit y vuelve a intentarlo.`;
  }

  const now = new Date().toISOString();
  const kit: MusicKit = { ...series.music_spec, approved_at: now };
  await ctx.repo.updateSeries(sid, { music_spec: kit });
  ctx.emit({ type: "patch", seriesId: sid });

  return `✅ Kit musical de "${series.title}" aprobado. Ahora puedes generar demos de los cues con generate_music_demo, o esperar al montaje para generar la música de cada escena.`;
}

// ───────────────────────── generate_music_demo ─────────────────────────

const GENERATE_MUSIC_DEMO_SCHEMA = z.object({
  target: z
    .object({
      kind: z.enum(["main_theme", "cue"]),
      cue_id: z.string().optional().describe("ID del cue si kind='cue'."),
    })
    .describe('De qué generar un demo: { kind: "main_theme" } o { kind: "cue", cue_id: "cue_1" }.'),
  duration_seconds: z.number().int().min(10).max(30).optional().describe("Duración del demo (10-30 s, por defecto 15 s)."),
  dry_run: z.boolean().optional().describe("true para ver el coste sin generar (el usuario debe aprobar el gasto)."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste de esta llamada en este turno."),
});

async function runGenerateMusicDemo(i: z.infer<typeof GENERATE_MUSIC_DEMO_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const kit = series.music_spec;
  if (!kit) return { status: "error", message: "No hay kit musical. Llama primero a propose_music_kit." };

  const duration = i.duration_seconds ?? 15;
  const cost = duration * MUSIC_COST_PER_SECOND;
  const cap = budgetCap();

  if (cost > cap) {
    return {
      status: "blocked",
      message: `El demo costaría ~$${cost.toFixed(3)}, que supera el tope de presupuesto ($${cap.toFixed(2)}). Ajusta DEDALO_BUDGET_CAP_USD o pide un demo más corto.`,
    };
  }

  if (i.dry_run || !i.user_confirmed_cost) {
    const what = i.target.kind === "main_theme" ? "el tema principal" : kit.cues.find((c) => c.id === i.target.cue_id)?.label ?? "el cue";
    return {
      status: "needs_confirmation",
      message: `Demo de ${what} (${duration} s, Eleven Music): coste ~$${cost.toFixed(3)}. ¿Generarlo?`,
      cost_usd: cost,
      options: [
        { id: "yes", label: "Sí", input_patch: { user_confirmed_cost: true, dry_run: false } },
        { id: "no", label: "No, déjalo", input_patch: {} },
      ],
    };
  }

  // La UI (actor "user") confirma en su propio diálogo de coste: solo el Director pasa por el chat.
  if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, cost)) {
    return {
      status: "blocked",
      message: `No puedo generar sin confirmación del usuario EN ESTE TURNO (coste ~$${cost.toFixed(3)}). Pregúntale y espera su respuesta.`,
    };
  }

  // Construye el payload del job de música.
  let prompt: string;
  let label: string;
  let targetEntity: "music_kit";
  let targetSlot: string;

  if (i.target.kind === "main_theme") {
    // El tema principal tiene que ser MELÓDICO (references/17-musica.md): se refuerza en el prompt para que
    // el generador no se quede solo con la atmósfera (pads/pulso creciendo, sin melodía; «La promesa», 24-12-2026).
    prompt =
      `Main theme with a clear, memorable, hummable melody: a lead instrument states the melody up front within the first seconds, ` +
      `repeats it and develops it; pads, drones, pulses and percussion stay underneath as accompaniment. ` +
      `${kit.main_theme.description}. Instruments: ${kit.main_theme.instruments}. Duration: exactly ${duration} seconds.`;
    label = "Demo tema principal";
    targetEntity = "music_kit";
    targetSlot = "main_theme";
  } else {
    const cue = kit.cues.find((c) => c.id === i.target.cue_id);
    if (!cue) return { status: "error", message: `Cue "${i.target.cue_id}" no encontrado en el kit.` };
    prompt = `${cue.prompt}. Duration: exactly ${duration} seconds.`;
    label = `Demo ${cue.label}`;
    targetEntity = "music_kit";
    targetSlot = cue.id;
  }

  const job = await ctx.repo.createJob({
    series_id: sid,
    kind: "music",
    provider: "elevenlabs",
    model: "music_v2_5",
    label,
    cost_usd: cost,
    target: { entity: targetEntity, id: sid, slot: targetSlot },
    payload: { prompt, duration_seconds: duration },
  });

  ctx.emit({ type: "patch", seriesId: sid });

  { const { getEngine } = await import("@/lib/jobs/engine"); getEngine().kick(); }
  return {
    status: "ok",
    message: `Demo en cola (job ${job.id}). Espera con wait_for_jobs([\"${job.id}\"]).`,
    data: { job_ids: [job.id] },
  };
}

async function runGenerateMusicDemoText(i: z.infer<typeof GENERATE_MUSIC_DEMO_SCHEMA>, ctx: ToolContext): Promise<string> {
  return outcomeToText(await runGenerateMusicDemo(i, ctx), "generate_music_demo");
}

// ───────────────────────── generate_montage_audio ─────────────────────────

const GENERATE_MONTAGE_AUDIO_SCHEMA = z.object({
  node_id: z.string().describe("ID del nodo (episodio) cuyo montaje generar."),
  dry_run: z.boolean().optional().describe("true para ver el coste sin generar (el usuario debe aprobar el gasto)."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste de esta llamada en este turno."),
  redo: z
    .array(z.enum(["narration", "ambience", "music"]))
    .optional()
    .describe("Pistas a REHACER aunque ya tengan audio (se descartan sus audios actuales y se vuelven a pagar). Solo si el usuario lo pide."),
  redo_ids: z
    .array(z.string())
    .optional()
    .describe("Ids de tramos concretos (narración, ambiente o música) a REHACER aunque tengan audio; p. ej. una frase de narración que salió cortada. De pago."),
});

/** Opciones internas (no de la tool): meter los jobs en un lote (el de producción del episodio). */
export interface MontageJobsOptions {
  batchId?: string | null;
  /** Primer `order_index` dentro del lote; cada job creado suma uno. */
  orderStart?: number;
}

export async function runGenerateMontageAudio(i: z.infer<typeof GENERATE_MONTAGE_AUDIO_SCHEMA>, ctx: ToolContext, opts: MontageJobsOptions = {}): Promise<ToolOutcome> {
  let nextOrder = opts.orderStart ?? 0;
  const inBatch = () => (opts.batchId ? { batch_id: opts.batchId, order_index: nextOrder++ } : {});
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const kit = series.music_spec;
  if (!kit || !kit.approved_at) {
    return { status: "error", message: "El kit musical no está aprobado. Apruébalo primero con approve_music_kit." };
  }

  const node = await ctx.repo.getNode(i.node_id);
  if (!node || node.series_id !== sid) return { status: "error", message: "Nodo no encontrado." };
  if (!node.montage) return { status: "error", message: `El nodo ${node.code} no tiene montaje. Genera el montaje primero.` };

  // Pistas a rehacer: sus tramos cuentan como pendientes (en memoria; el audio viejo se queda en el
  // montaje hasta que llegue el nuevo, que lo sustituye) y no se reaprovechan audios antiguos para ellos.
  const redo = new Set(i.redo ?? []);
  const redoSlots = new Set([
    ...(redo.has("narration") ? node.montage.narration : []),
    ...(redo.has("ambience") ? node.montage.ambience : []),
    ...(redo.has("music") ? node.montage.music : []),
  ].map((x) => x.id));
  const allSlots = [...node.montage.narration, ...node.montage.ambience, ...node.montage.music];
  const unknownIds = (i.redo_ids ?? []).filter((rid) => !allSlots.some((x) => x.id === rid));
  if (unknownIds.length) return { status: "error", message: `Tramos inexistentes en el montaje de ${node.code}: ${unknownIds.join(", ")}.` };
  for (const rid of i.redo_ids ?? []) redoSlots.add(rid);
  // Voz en off grabada con otra pronunciación (se añadió «Callahan → Cálajan» al diccionario de la serie
  // después de grabarla): se rehace sola. `asset.prompt` es el texto EXACTO que se envió al TTS.
  for (const x of node.montage.narration) {
    if (x.asset?.prompt && x.asset.prompt.trim() !== spokenText(x.text, series.pronunciations).trim()) redoSlots.add(x.id);
    // Voz clonada con otro motor (sin `engine` = XTTS-v2, descartado el 01-01-2027 por lento y con acento
    // inglés): se rehace sola con el actual.
    if (x.asset?.model === VOICE_CLONE_TTS_MODEL && x.asset.engine !== VOICE_CLONE_ENGINE) redoSlots.add(x.id);
  }
  const withRedo = (m: NonNullable<typeof node.montage>) => ({
    ...m,
    narration: m.narration.map((x) => (redoSlots.has(x.id) ? { ...x, asset: null } : x)),
    ambience: m.ambience.map((x) => (redoSlots.has(x.id) ? { ...x, asset: null } : x)),
    music: m.music.map((x) => (redoSlots.has(x.id) ? { ...x, asset: null } : x)),
  });

  // Antes de encargar nada: asigna los audios YA generados (y pagados) de cada tramo que siga sin audio.
  // Pasaba cuando el montaje se reconstruía o dos audios se pisaban al guardarse (21-12-2026).
  let reusedCount = 0;
  {
    const m0 = node.montage;
    const pending = new Set([...m0.narration, ...m0.ambience, ...m0.music].filter((x) => !x.asset && !redoSlots.has(x.id)).map((x) => x.id));
    if (pending.size) {
      const { applyJobResult } = await import("@/lib/jobs/targets");
      const done = (await ctx.repo.listJobs(sid))
        .filter((j) => j.status === "done" && j.result_url && j.target?.entity === "montage_audio" && j.target.id === node.id && j.target.slot && pending.has(j.target.slot))
        // Un «audio» de música o ambiente que salió del TTS (fallo del 21-12-2026) no vale.
        .filter((j) => j.kind === "narration" || !String(j.raw_result_url ?? "").includes("/text_to_speech/"))
        .sort((a, b) => (b.finished_at ?? b.updated_at).localeCompare(a.finished_at ?? a.updated_at));
      const used = new Set<string>();
      for (const j of done) {
        if (used.has(j.target!.slot!)) continue;
        used.add(j.target!.slot!);
        await applyJobResult(ctx.repo, j, j.result_url!);
        reusedCount++;
      }
    }
  }
  const fresh = withRedo(reusedCount ? ((await ctx.repo.getNode(node.id))?.montage ?? node.montage) : node.montage);

  // Jobs que caducaron por timeout pero el proveedor sí los aceptó (tienen ext_job_id): se reabren para
  // que el motor los vuelva a sondear y guarde el resultado, sin pagar otra vez. Pasó con la música de
  // Eleven Music, que tardó más de los 5 min del timeout genérico (21-12-2026).
  let reopenedCount = 0;
  const inFlight = new Set<string>();
  const inFlightJobIds: string[] = [];
  {
    const pending = new Set([...fresh.narration, ...fresh.ambience, ...fresh.music].filter((x) => !x.asset).map((x) => x.id));
    const mine = (await ctx.repo.listJobs(sid)).filter(
      (j) => j.target?.entity === "montage_audio" && j.target.id === node.id && j.target.slot && pending.has(j.target.slot),
    );
    for (const j of mine) {
      if (!ACTIVE_JOB_STATUSES.includes(j.status)) continue;
      inFlight.add(j.target!.slot!);
      inFlightJobIds.push(j.id);
    }
    const timedOut = mine
      .filter((j) => j.status === "failed" && j.error_code === "timeout" && j.ext_job_id && !inFlight.has(j.target!.slot!) && !redoSlots.has(j.target!.slot!))
      .sort((a, b) => (b.finished_at ?? b.updated_at).localeCompare(a.finished_at ?? a.updated_at));
    for (const j of timedOut) {
      if (inFlight.has(j.target!.slot!)) continue;
      inFlight.add(j.target!.slot!);
      await ctx.repo.updateJob(j.id, {
        status: "running",
        started_at: new Date().toISOString(),
        error: null,
        error_code: null,
        finished_at: null,
        locked_by: null,
        locked_until: null,
      });
      inFlightJobIds.push(j.id);
      reopenedCount++;
    }
    if (reopenedCount) {
      const { getEngine } = await import("@/lib/jobs/engine");
      getEngine().kick();
      ctx.emit({ type: "patch", seriesId: sid });
    }
  }
  const montage = {
    ...fresh,
    narration: fresh.narration.filter((x) => !inFlight.has(x.id)),
    ambience: fresh.ambience.filter((x) => !inFlight.has(x.id)),
    music: fresh.music.filter((x) => !inFlight.has(x.id)),
  };
  const costResult = estimateMontageAudioCost({
    narration: montage.narration,
    ambience: montage.ambience,
    music: montage.music,
  });

  const reusedNote =
    (reusedCount ? ` Se han reaprovechado ${reusedCount} audio(s) ya generados que no estaban asignados (sin coste).` : "") +
    (reopenedCount ? ` Se han reabierto ${reopenedCount} job(s) que agotaron la espera pero el proveedor sí aceptó: se recogerá su resultado sin pagar otra vez.` : "") +
    (inFlight.size > reopenedCount ? ` ${inFlight.size - reopenedCount} tramo(s) ya tienen un job en curso y no se vuelven a encargar.` : "");
  if (costResult.total_cost_usd === 0) {
    const msg = inFlight.size
      ? `No hay audio nuevo que encargar para ${node.code}.${reusedNote} Espera con wait_for_jobs([${inFlightJobIds.map((id) => `"${id}"`).join(", ")}]) y revisa el montaje.`
      : `Todo el audio del montaje de ${node.code} ya está generado (sin jobs nuevos).${reusedNote}`;
    return { status: "ok", message: msg, ...(inFlightJobIds.length ? { data: { job_ids: inFlightJobIds } } : {}) };
  }

  const warnings: string[] = [];
  const cap = budgetCap();
  if (costResult.total_cost_usd > cap) {
    return {
      status: "blocked",
      message: `El audio del montaje costaría ~$${costResult.total_cost_usd.toFixed(3)}, que supera el tope ($${cap.toFixed(2)}). Ajusta DEDALO_BUDGET_CAP_USD.`,
    };
  }

  // Voz de cada frase en off (30-12-2026): la de QUIEN la dice (la línea guarda su personaje: el compañero
  // que habla por radio sin salir en cuadro), y el narrador de la serie solo si la frase no tiene
  // personaje o el suyo no tiene voz. Antes todas iban con el narrador, y sin narrador no se montaba.
  // Orden por voz (decisión del usuario, 22-12-2026: se habla con la voz confirmada en la ficha):
  // 1) la muestra confirmada, clonada en cada llamada con ElevenLabs Voice Clone v4 por Wiro (nunca XTTS: sonaba lento y con acento inglés), sin crear voces; 2) voz de catálogo de
  // xAI Grok; 3) ElevenLabs. Va la muestra COMPLETA (20-30 s); el recorte solo si no la hay.
  const characters = await ctx.repo.listCharacters(sid);
  const narrator = characters.find((c) => c.kind === "narrator");
  const narrationItems = montage.narration.filter((n) => !n.asset);
  const lineById = new Map((narrationItems.length ? await ctx.repo.listLines(sid) : []).map((l) => [l.id, l]));
  const norm = (t: string | null | undefined) => (t ?? "").trim().toLowerCase();
  type Voice = { provider: string; model: string; cloneRef: string | null; voiceId: string | null };
  const voiceOf = (c: (typeof characters)[number] | undefined): Voice | null => {
    if (!c) return null;
    const cloneRef = c.voice?.sample_url ?? c.voice?.reference_url ?? null;
    const xai = c.voice?.voice_ids?.xai ?? null;
    const voiceId = xai ?? c.voice?.voice_ids?.elevenlabs ?? null;
    if (!cloneRef && !voiceId) return null;
    return {
      provider: cloneRef ? "wiroai" : xai ? "grok" : "elevenlabs",
      model: cloneRef ? VOICE_CLONE_TTS_MODEL : xai ? "grok_tts" : "elevenlabs",
      cloneRef,
      voiceId: cloneRef ? null : voiceId,
    };
  };
  const speakerOf = (n: (typeof narrationItems)[number]) => {
    const line = n.line_id ? lineById.get(n.line_id) : undefined;
    const byId = line?.character_id ? characters.find((c) => c.id === line.character_id) : undefined;
    if (byId && byId.kind !== "narrator") return byId;
    const sp = norm(n.speaker);
    const byName = sp ? characters.find((c) => c.kind !== "narrator" && (norm(c.name) === sp || norm(c.alias) === sp)) : undefined;
    return byName;
  };
  const voiceFor = new Map<string, Voice>();
  const noVoice: string[] = [];
  for (const n of narrationItems) {
    const who = speakerOf(n);
    const v = voiceOf(who) ?? voiceOf(narrator);
    if (v) voiceFor.set(n.id, v);
    else noVoice.push(who?.name ?? narrator?.name ?? (n.speaker || "sin narrador"));
  }
  if (noVoice.length) {
    const names = [...new Set(noVoice)].join(", ");
    return {
      status: "error",
      message: narrator || noVoice.some((x) => x !== "sin narrador")
        ? `Hay ${noVoice.length} frase(s) en off sin voz (${names}). Diseña y confirma la voz en la ficha de ese personaje (design_character_voice + choose_character_voice), o la del narrador. Las voces NO se crean en ElevenLabs.`
        : `Hay ${noVoice.length} narración(es) sin personaje y la serie no tiene narrador. Asigna la frase a un personaje con voz o crea un personaje con kind="narrator" y confirma su voz (design_character_voice + choose_character_voice).`,
    };
  }

  if (i.dry_run || !i.user_confirmed_cost) {
    // Tabla en markdown: la pintan igual el diálogo de confirmación y el chat del Director.
    const rows: string[] = [];
    if (costResult.narration_items > 0) {
      rows.push(`| Narración | ${costResult.narration_items} | ${costResult.narration_chars} caracteres | ~$${costResult.narration_cost_usd.toFixed(3)} |`);
    }
    if (costResult.ambience_items > 0) {
      rows.push(`| Ambiente | ${costResult.ambience_items} | ${Math.round(costResult.ambience_seconds)} s | ~$${costResult.ambience_cost_usd.toFixed(3)} |`);
    }
    if (costResult.music_items > 0) {
      rows.push(`| Música | ${costResult.music_items} | ${Math.round(costResult.music_seconds)} s | ~$${costResult.music_cost_usd.toFixed(3)} |`);
    }
    const table = [
      "| Audio | Tramos | Cantidad | Coste |",
      "|---|---|---|---|",
      ...rows,
      `| **Total** | | | **~$${costResult.total_cost_usd.toFixed(3)}** |`,
    ].join("\n");

    return {
      status: "needs_confirmation",
      message: `**Audio por generar · ${node.code}**\n\n${table}${reusedNote ? `\n\n${reusedNote.trim()}` : ""}`,
      cost_usd: costResult.total_cost_usd,
      warnings,
      options: [
        { id: "yes", label: "Sí, generar", input_patch: { user_confirmed_cost: true, dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }

  if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, costResult.total_cost_usd)) {
    return {
      status: "blocked",
      message: `No puedo generar sin confirmación del usuario EN ESTE TURNO (coste ~$${costResult.total_cost_usd.toFixed(3)}). Pregúntale y espera su respuesta.`,
    };
  }

  // Encola los jobs de narración, ambiente y música que no tengan asset.
  const jobIds: string[] = [];

  // Narración: TextToSpeech con la voz de quien dice la frase (o la del narrador).
  for (const narr of narrationItems) {
    const cost = estimateNarrationCost(narr.text);
    const { provider: ttsProvider, model: ttsModel, cloneRef, voiceId } = voiceFor.get(narr.id)!;
    const job = await ctx.repo.createJob({
      series_id: sid,
      node_id: i.node_id,
      kind: "narration",
      provider: ttsProvider,
      model: ttsModel,
      label: `${speakerOf(narr)?.name ?? "Narración"} · ${node.code}`,
      ...inBatch(),
      cost_usd: cost.cost_usd,
      target: { entity: "montage_audio", id: i.node_id, slot: narr.id },
      payload: {
        prompt: spokenText(narr.text, series.pronunciations),
        ...(cloneRef ? { reference_audio_urls: [cloneRef], engine: VOICE_CLONE_ENGINE } : { voiceId: voiceId! }),
        // Idioma de la serie: sin él la voz de Grok leía el español con acento inglés (QA E1, 22-12-2026).
        ...(series.language ? { language_code: series.language } : {}),
        ...(ttsProvider === "elevenlabs" ? { engine: "eleven_v4" } : {}),
      },
    });
    jobIds.push(job.id);
  }

  // Ambiente: TextToAudio (efectos de sonido en bucle).
  const ambPending = montage.ambience.filter((a) => !a.asset);
  for (const [ambIdx, amb] of ambPending.entries()) {
    // Un golpe al fotograma es un sonido corto (1,5 s); el resto, lo que dura el tramo (≤ 30 s).
    const ambSecs = amb.kind === "shot_sfx" && amb.hits?.length ? 1.5 : Math.max(0.5, Math.min(30, amb.to - amb.from));
    const ambPrompt = buildAmbiencePrompt(amb.prompt, ambSecs);
    // Efecto de un plano mudo: sincronizado con el plano, sin bucle.
    if (amb.kind === "shot_sfx") ambPrompt.loop = false;
    const job = await ctx.repo.createJob({
      series_id: sid,
      node_id: i.node_id,
      kind: "sfx",
      provider: "elevenlabs",
      model: "sound_effects",
      label: `Ambiente · ${node.code} · ${ambIdx + 1} de ${ambPending.length}`,
      ...inBatch(),
      cost_usd: ambPrompt.cost_usd,
      target: { entity: "montage_audio", id: i.node_id, slot: amb.id },
      payload: {
        prompt: ambPrompt.prompt,
        duration_seconds: ambPrompt.duration_seconds,
        loop: ambPrompt.loop,
      },
    });
    jobIds.push(job.id);
  }

  // Música: TextToMusic con el prompt del tramo.
  const musPending = montage.music.filter((m) => !m.asset);
  for (const [musIdx, mus] of musPending.entries()) {
    const duration = mus.to - mus.from;
    const job = await ctx.repo.createJob({
      series_id: sid,
      node_id: i.node_id,
      kind: "music",
      provider: "elevenlabs",
      model: "music_v2_5",
      label: `Música · ${node.code} · ${musIdx + 1} de ${musPending.length}`,
      ...inBatch(),
      cost_usd: duration * MUSIC_COST_PER_SECOND,
      target: { entity: "montage_audio", id: i.node_id, slot: mus.id },
      // Pista de varias escenas: plan de composición con una sección por escena (31-12-2026).
      payload: mus.sections?.length
        ? { composition_plan: JSON.stringify(musicCompositionPlan(mus.sections)), duration_seconds: duration }
        : { prompt: mus.prompt, duration_seconds: duration },
    });
    jobIds.push(job.id);
  }

  ctx.emit({ type: "patch", seriesId: sid });

  { const { getEngine } = await import("@/lib/jobs/engine"); getEngine().kick(); }
  return {
    status: "ok",
    message: `${jobIds.length} job(s) de audio en cola para ${node.code}.${reusedNote} Espera con wait_for_jobs([${jobIds.map((id) => `"${id}"`).join(", ")}]).`,
    data: { job_ids: jobIds },
    warnings,
  };
}

async function runGenerateMontageAudioText(i: z.infer<typeof GENERATE_MONTAGE_AUDIO_SCHEMA>, ctx: ToolContext): Promise<string> {
  return outcomeToText(await runGenerateMontageAudio(i, ctx), "generate_montage_audio");
}

// ───────────────────────── Exportación ─────────────────────────

export const MUSIC_TOOLS: ToolDef[] = [
  def({
    name: "propose_music_kit",
    description:
      "Propone el kit musical de la serie con una llamada LLM (runOneShot): identidad sonora, tema principal, " +
      "leitmotivs por personaje/pueblo/lugar y paleta de cues CON INSTRUMENTACIÓN Y GÉNERO PROPIOS por función " +
      "dramática (calma, batalla, tensión, revelación, emoción, acción, misterio, humor, romance, gancho, rock…). " +
      "PROHIBIDO: nombres de obras/compositores reales (música original). Coste: ~$0.015 (Opus). Guarda el kit " +
      "en la serie (sin aprobarlo todavía). El usuario lo revisa y lo aprueba con approve_music_kit.",
    schema: PROPOSE_MUSIC_KIT_SCHEMA,
    run: runProposeMusicKit,
  }),

  def({
    name: "update_music_kit",
    description:
      "Corrige el kit musical sin rehacerlo: cambia o añade cues y leitmotivs (por id; sin id se añaden), " +
      "o los quita con remove:true; también la identidad y el tema principal. Valida el kit y lo deja pendiente " +
      "de aprobación (approve_music_kit). Si cambia el prompt o la instrumentación de un cue, su demo se descarta. Gratis.",
    schema: UPDATE_MUSIC_KIT_SCHEMA,
    run: runUpdateMusicKit,
  }),

  def({
    name: "approve_music_kit",
    description:
      "Aprueba el kit musical propuesto de la serie (fija `music_spec.approved_at`). Valida que el kit esté completo " +
      "(tema, leitmotivs, cues) y sin nombres reales. Gratis, sin coste.",
    schema: APPROVE_MUSIC_KIT_SCHEMA,
    run: runApproveMusicKit,
  }),

  def({
    name: "generate_music_demo",
    description:
      "Genera un demo corto (10-30 s, por defecto 15 s) del tema principal o de un cue del kit con Eleven Music vía Vulcano " +
      "(DE PAGO: ~$0.08-0.14 por demo de 10-30 s). Exige confirmación explícita del usuario con el coste ANTES de encolar. " +
      "El demo se guarda en `music_spec.main_theme.demo` o `music_spec.cues[].demo`. Asíncrono: espera con wait_for_jobs.",
    schema: GENERATE_MUSIC_DEMO_SCHEMA,
    run: runGenerateMusicDemoText,
    runStructured: runGenerateMusicDemo,
  }),

  def({
    name: "generate_montage_audio",
    description:
      "Encola los jobs de narración/ambiente/música del montaje de un episodio que NO tengan asset (DE PAGO, con confirmación " +
      "explícita del usuario y coste ANTES de encolar). Narración = TextToSpeech con la voz del narrador (Character con " +
      "kind='narrator'; si no hay, avisa y no encola nada). Ambiente = TextToAudio en bucle (≤30 s). Música = TextToMusic " +
      "con el prompt del tramo. Todos asíncronos: espera con wait_for_jobs. El kit musical debe estar aprobado.",
    schema: GENERATE_MONTAGE_AUDIO_SCHEMA,
    run: runGenerateMontageAudioText,
    runStructured: runGenerateMontageAudio,
  }),
];
