/**
 * Storyboard visual (docs/storyboard-visual-y-continuidad.md, 25-12-2026): decorado de cada escena, imagen
 * maestra por escena y fotograma por plano, con aprobación del usuario antes de rodar.
 * - `set_scene_setup`: decorado fijo de una escena (layout, luz, entorno). Gratis.
 * - `check_storyboard_state`: cadena de estados, planos B/C sin estado y escenas sin decorado. Gratis.
 * - `generate_storyboard_masters` 💰: imagen maestra por escena (nano-banana-3, Wiro).
 * - `generate_storyboard_frames` 💰: fotograma de los planos B/C desde la maestra APROBADA de su escena.
 * - `approve_storyboard_images`: el usuario aprueba maestras/fotogramas (el Director, solo con su mensaje).
 * - `redo_storyboard_image`: guarda la nota para rehacer una imagen y le quita la aprobación (no genera).
 * Ninguna toca `storyboard_approved_at` (la aprobación del guion y los planos): ver MUTATING_TOOLS.
 * Reglas puras en `src/lib/storyboard/state.ts`; prompts y referencias en `src/lib/storyboard/prompts.ts`.
 */
import { z } from "zod";
import { def, needSeries, budgetCap, isConfirmationMessage, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { isActiveJobStatus, type Job, type LocationSheetViews, type SceneSetup, type SeriesLocation, type SeriesGraph, type SetItem, type Shot, type ShotKeyframe, type StoryNode } from "@/lib/types";
import { continuityCase, previousShot, nodeShots, sceneSetupFor, stateChainFindings, storyboardActive } from "@/lib/storyboard/state";
import { buildSceneMasterJob, buildShotKeyframeJob, STORYBOARD_IMAGE_COST_USD, STORYBOARD_IMAGE_MODEL } from "@/lib/storyboard/prompts";
import { isStoryboardImagesApprovalMessage } from "../approval";
import { camerasFromSheet, roomMapLayout, sheetViewsReady } from "@/lib/storyboard/sheet-views";
import { withNodeLock } from "@/lib/jobs/targets";
import { currentActor } from "@/lib/auth/actor-context";

/** Dependencias sustituibles en los tests (despertar el motor de jobs sin arrastrar los proveedores). */
export const storyboardDeps = {
  kick: async (): Promise<void> => {
    await import("@/lib/jobs/engine").then(({ getEngine }) => getEngine().kick()).catch(() => {});
  },
  /** Lee la hoja de una localización (red + visión). Inyectable en tests. */
  readSheet: async (loc: SeriesLocation): Promise<LocationSheetViews> => (await import("@/lib/storyboard/sheet-views")).readLocationSheet(loc),
};

const n1 = (s: Pick<Shot, "order_index">) => `#${s.order_index + 1}`;
const money = (x: number) => `~$${x.toFixed(3)}`;
const normTxt = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const sameItems = (a: SetItem[], b: SetItem[]) =>
  JSON.stringify(a.map((x) => [normTxt(x.item), normTxt(x.state)]).sort()) === JSON.stringify(b.map((x) => [normTxt(x.item), normTxt(x.state)]).sort());

/** Escenas del episodio: las del guion estructurado y, si no hay, las de los planos (en orden). */
function episodeSceneIds(node: StoryNode, shots: Shot[]): string[] {
  const fromScript = [...(node.script_doc?.scenes ?? [])].sort((a, b) => a.order_index - b.order_index).map((s) => s.id);
  const fromShots = nodeShots(shots, node.id).map((s) => s.scene_id).filter((x): x is string => !!x);
  return [...new Set([...fromScript, ...fromShots, ...(node.scene_setups ?? []).map((s) => s.scene_id)])];
}

async function loadEpisode(ctx: ToolContext, nodeCode: string): Promise<{ sid: string; graph: SeriesGraph; node: StoryNode; shots: Shot[] } | ToolOutcome> {
  const sid = needSeries(ctx);
  const node = await ctx.repo.getNodeByCode(sid, nodeCode);
  if (!node) return { status: "error", code: "no_node", message: `No existe el episodio ${nodeCode}.` };
  const graph = await ctx.repo.getGraph(sid);
  if (!graph) return { status: "error", message: "No se pudo cargar la serie." };
  const fresh = graph.nodes.find((n) => n.id === node.id) ?? node;
  return { sid, graph, node: fresh, shots: nodeShots(graph.shots, node.id) };
}
const isOutcome = (x: unknown): x is ToolOutcome => !!x && typeof x === "object" && "status" in x && "message" in x;

/** Planos de la escena (los de `scene_id` null cuentan como de la primera escena, como `sceneSetupFor`). */
function shotsOfScene(node: StoryNode, shots: Shot[], sceneId: string): Shot[] {
  return shots.filter((s) => sceneSetupFor(node, s.scene_id)?.scene_id === sceneId || (s.scene_id ?? null) === sceneId);
}

/** Quita la aprobación de los fotogramas de una escena (la maestra cambió o va a cambiar). Devuelve cuántos. */
async function unapproveSceneFrames(ctx: ToolContext, node: StoryNode, shots: Shot[], sceneId: string): Promise<Shot[]> {
  const out: Shot[] = [];
  for (const s of shotsOfScene(node, shots, sceneId)) {
    if (s.keyframe?.approved_at) {
      await ctx.repo.updateShot(s.id, { keyframe: { ...s.keyframe, approved_at: null, approved_by: null } });
      out.push(s);
    }
  }
  return out;
}

const activeJobs = (jobs: Job[], entity: "scene_master" | "shot_keyframe") => jobs.filter((j) => j.target?.entity === entity && isActiveJobStatus(j.status));

/**
 * Confirmación de coste, como `generate_dub_cover`: sin `user_confirmed_cost` (o con `dry_run`) devuelve el
 * coste a confirmar; el Director además necesita que el ÚLTIMO mensaje del usuario sea esa confirmación.
 * null = se puede encolar.
 */
function costGate(
  i: { dry_run?: boolean; user_confirmed_cost?: boolean; estimated_cost_usd?: number },
  ctx: ToolContext,
  cost: number,
  message: string,
  warnings: string[],
  yesLabel: string,
): ToolOutcome | null {
  if (cost > budgetCap()) return { status: "blocked", code: "budget_cap", message: `Coste (${money(cost)}) supera el tope ($${budgetCap()}).` };
  const grew = typeof i.estimated_cost_usd === "number" && cost > i.estimated_cost_usd + 0.0005;
  if (i.dry_run || !i.user_confirmed_cost || grew) {
    return {
      status: "needs_confirmation",
      code: grew ? "cost_changed" : "cost_confirmation",
      message: `${message}${grew ? ` El coste ha cambiado desde que se lo enseñaste (${money(i.estimated_cost_usd!)} → ${money(cost)}).` : ""}`,
      cost_usd: cost,
      warnings,
      options: [
        { id: "yes", label: yesLabel, input_patch: { user_confirmed_cost: true, estimated_cost_usd: cost, dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, i.estimated_cost_usd ?? cost)) {
    return {
      status: "blocked",
      code: "confirmation_not_in_last_message",
      message: `No puedo hacerlo sin confirmación del usuario EN ESTE TURNO (coste ${money(cost)}). Enséñale el coste y espera su respuesta.`,
      cost_usd: cost,
    };
  }
  return null;
}

// ───────────────────────── set_scene_setup ─────────────────────────

const SET_ITEM = z.object({ item: z.string().describe("Elemento del decorado: «puerta del fondo», «lámpara de cobre»"), state: z.string().describe("Cómo está: «abierta», «encendida, sobre el banco, a la izquierda»") });

const SET_SCENE_SETUP_SCHEMA = z.object({
  node_code: z.string(),
  scene_id: z.string().describe("Escena del guion (ScriptScene.id, «S3»)"),
  layout: z
    .string()
    .optional()
    .describe(
      "Solo si la localización NO tiene hoja de referencia (si la tiene, el mapa sale de la hoja y esto se ignora). Distribución FIJA del decorado respecto a la HABITACIÓN (no al cuadro). Empieza por " +
        "la orientación y sitúa cada mueble por paredes y distancias: «Mirando desde la puerta corredera hacia la ventana: pared del fondo, " +
        "ventana redonda; delante de ella y paralelo, el banco de cobre; pared izquierda, estanterías…». Es el inventario cerrado: lo que no " +
        "esté aquí ni en la localización no existe",
    ),
  cameras: z
    .array(
      z.object({
        id: z.string().describe("Letra corta: «A», «B», «C»"),
        position: z.string().describe("Dónde está en la habitación y hacia dónde mira: «junto a la puerta corredera, a la altura de los ojos, mirando hacia la ventana»"),
      }),
    )
    .optional()
    .describe("Solo si la localización NO tiene hoja (si la tiene, las cámaras son sus vistas: A general, B inverso, C izquierda, D derecha). 2-3 posiciones de cámara de la escena (sustituye la lista entera). Cada plano elige una en state.view.camera; un contraplano es otra cámara"),
  lighting: z.string().optional().describe("Luz de la escena: «neón cian por la ventana, lámpara de cobre encendida sobre el banco»"),
  environment: z.array(SET_ITEM).optional().describe("Estado del entorno al EMPEZAR la escena (sustituye la lista entera)"),
  continues_previous_scene: z.boolean().optional().describe("true = sigue a la escena anterior en el mismo sitio y sin salto de tiempo"),
  location_id: z.string().nullable().optional().describe("Localización de la escena (id, alias o nombre); null = quitarla"),
});

export async function runSetSceneSetup(i: z.infer<typeof SET_SCENE_SETUP_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, graph, shots } = ep;
  const known = episodeSceneIds(ep.node, shots);
  if (!known.includes(i.scene_id)) {
    return { status: "error", code: "no_scene", message: `${i.node_code} no tiene la escena ${i.scene_id}${known.length ? ` (escenas: ${known.join(", ")})` : ""}.` };
  }
  let locationId: string | null | undefined = undefined;
  if (i.location_id !== undefined) {
    if (i.location_id === null || !i.location_id.trim()) locationId = null;
    else {
      const k = normTxt(i.location_id).replace(/^@/, "");
      const loc = graph.locations.find((l) => l.id === i.location_id || (l.alias && normTxt(l.alias).replace(/^@/, "") === k) || normTxt(l.name) === k);
      if (!loc) return { status: "error", code: "no_location", message: `No existe la localización «${i.location_id}».` };
      locationId = loc.id;
    }
  }
  return withNodeLock(`node:${ep.node.id}`, async () => {
    const node = (await ctx.repo.getNode(ep.node.id)) ?? ep.node;
    const setups = [...(node.scene_setups ?? [])];
    const idx = setups.findIndex((s) => s.scene_id === i.scene_id);
    const scene = node.script_doc?.scenes?.find((s) => s.id === i.scene_id) ?? null;
    const prev: SceneSetup | null = idx >= 0 ? setups[idx] : null;
    const sheetNotes: string[] = [];
    const sheet = await sheetFor(ctx, graph, locationId !== undefined ? locationId : prev ? prev.location_id ?? null : scene?.location_id ?? null, sheetNotes);
    const next: SceneSetup = {
      scene_id: i.scene_id,
      location_id: locationId !== undefined ? locationId : prev ? prev.location_id ?? null : scene?.location_id ?? null,
      layout: i.layout !== undefined ? i.layout.trim() : prev?.layout ?? "",
      cameras:
        i.cameras !== undefined
          ? i.cameras.filter((c) => c.id.trim() && c.position.trim()).map((c) => ({ id: c.id.trim(), position: c.position.trim() }))
          : prev?.cameras ?? null,
      lighting: i.lighting !== undefined ? i.lighting.trim() : prev?.lighting ?? "",
      environment: i.environment !== undefined ? i.environment.filter((e) => e.item.trim()) : prev?.environment ?? [],
      continues_previous_scene: i.continues_previous_scene !== undefined ? i.continues_previous_scene : prev?.continues_previous_scene ?? null,
      master: prev?.master ?? null,
    };
    // La hoja de la localización manda (26-12-2026): el mapa de la habitación es el layout y sus vistas son
    // las cámaras. Lo que escriba el Director en layout/cameras no puede contradecirla, así que se ignora.
    if (sheet?.room_map) {
      if (i.layout !== undefined && i.layout.trim()) sheetNotes.push("He ignorado el layout que pasaste: la disposición sale de la hoja de referencia (está en scene_setup.layout). Lo propio de la escena (puerta cerrada, lámpara apagada…) va en environment.");
      next.layout = roomMapLayout(sheet.room_map);
    }
    if (sheet && sheet.views.length >= 4) {
      if (i.cameras !== undefined && i.cameras.length) sheetNotes.push("He ignorado las cámaras que pasaste: las cámaras son las vistas de la hoja (A general, B inverso, C izquierda, D derecha).");
      next.cameras = camerasFromSheet(sheet);
    }
    const changed =
      !!prev &&
      (normTxt(prev.layout) !== normTxt(next.layout) ||
        normTxt(prev.lighting) !== normTxt(next.lighting) ||
        !sameItems(prev.environment ?? [], next.environment) ||
        (prev.location_id ?? null) !== (next.location_id ?? null));
    const warnings: string[] = [...sheetNotes];
    let unapproved: Shot[] = [];
    if (changed && next.master?.url) {
      next.master = { ...next.master, approved_at: null, approved_by: null };
      unapproved = await unapproveSceneFrames(ctx, node, shots, i.scene_id);
      warnings.push(
        `El decorado de ${i.scene_id} ha cambiado y su maestra ya no lo refleja: queda SIN aprobar` +
          (unapproved.length ? `, y también los fotogramas ${unapproved.map(n1).join(", ")}` : "") +
          `. Rehazla con generate_storyboard_masters (scene_ids: ["${i.scene_id}"]) y después los fotogramas.`,
      );
    }
    if (!next.layout) warnings.push(`Falta la distribución del decorado (layout) de ${i.scene_id}: sin ella el modelo decide dónde está cada cosa.`);
    if (!next.cameras?.length) warnings.push(`Faltan las cámaras de ${i.scene_id} (cameras): sin ellas un cambio de plano puede girar el decorado o cruzar el eje.`);
    const camIds = (next.cameras ?? []).map((c) => normTxt(c.id));
    if (new Set(camIds).size !== camIds.length) warnings.push(`Hay cámaras repetidas en ${i.scene_id}: cada una necesita su letra.`);
    if (!next.lighting) warnings.push(`Falta la luz (lighting) de ${i.scene_id}.`);
    if (idx >= 0) setups[idx] = next;
    else setups.push(next);
    await ctx.repo.updateNode(node.id, { scene_setups: setups });
    ctx.emit({ type: "patch", seriesId: sid });
    return {
      status: "ok",
      message:
        `Decorado de ${i.node_code} · ${i.scene_id} ${prev ? "actualizado" : "creado"}${changed && prev?.master?.url ? " (maestra y fotogramas de la escena sin aprobar)" : ""}.` +
        (sheet?.room_map
          ? `\n\nSale de la hoja de referencia; planifica con ESTO (sitúa a cada personaje respecto a estos muebles y no describas el sitio en los planos: el fotograma ya lo lleva):\n${next.layout}\n\nCámaras (cada plano elige una en state.view.camera; su fotograma parte de esa vista de la hoja):\n${(next.cameras ?? []).map((c) => `- ${c.id}: ${c.position}`).join("\n")}`
          : ""),
      warnings,
      data: { scene_setup: next, unapproved_frames: unapproved.map((s) => s.order_index), master_unapproved: changed && !!prev?.master?.url },
    };
  });
}

/**
 * Hoja leída de la localización de la escena (vistas + mapa). Si aún no se ha leído o la hoja cambió, la lee
 * ahora (descarga, recorta, sube y pide el mapa al modelo de visión) y la guarda en la localización.
 */
async function sheetFor(ctx: ToolContext, graph: SeriesGraph, locationId: string | null, notes: string[]): Promise<LocationSheetViews | null> {
  if (!locationId) return null;
  const loc = graph.locations.find((l) => l.id === locationId) ?? null;
  if (!loc?.sheet_url) {
    if (loc) notes.push(`${loc.name} no tiene hoja de referencia: el decorado sale del texto (layout y cameras). Mejor generar su hoja antes de planificar.`);
    return null;
  }
  if (sheetViewsReady(loc)) return loc.sheet_views ?? null;
  try {
    const sv = await storyboardDeps.readSheet(loc);
    await ctx.repo.updateLocation(loc.id, { sheet_views: sv });
    loc.sheet_views = sv;
    if (!sv.room_map) notes.push(`No he podido sacar el mapa de ${loc.name} de su hoja: pasa tú el layout mirando la hoja.`);
    return sv;
  } catch (e) {
    notes.push(`No he podido leer la hoja de ${loc.name} (${e instanceof Error ? e.message : String(e)}): el decorado sale del texto.`);
    return null;
  }
}

// ───────────────────────── check_scene_continuity ─────────────────────────

const CHECK_SCHEMA = z.object({ node_code: z.string() });

export async function runCheckSceneContinuity(i: z.infer<typeof CHECK_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { graph, node, shots } = ep;
  if (!shots.length) return { status: "ok", message: `${i.node_code} no tiene planos todavía: planifícalos antes (plan_shots).`, data: { blockers: 0 } };
  const findings = stateChainFindings(shots, node);
  const sbOn = storyboardActive(graph.series.production_settings);
  // Todos los planos llevan estado: un «continue» también tiene cámara, posiciones y final que cuadrar.
  const noState = shots.filter((s) => !s.state);
  const scenes = episodeSceneIds(node, shots);
  const noSetup = scenes.filter((sc) => {
    const st = (node.scene_setups ?? []).find((x) => x.scene_id === sc);
    return !st || !st.layout.trim() || !st.lighting.trim();
  });
  const noCameras = scenes.filter((sc) => {
    const st = (node.scene_setups ?? []).find((x) => x.scene_id === sc);
    return !!st && !st.cameras?.length;
  });
  const sceneStatus = scenes.map((sc) => {
    const st = (node.scene_setups ?? []).find((x) => x.scene_id === sc);
    const m = st?.master;
    const master = !st ? "sin decorado" : !m?.url ? (m?.notes ? "maestra pendiente (con nota)" : "sin maestra") : m.approved_at ? "maestra aprobada" : m.notes ? "maestra por rehacer (nota)" : "maestra sin aprobar";
    const own = shotsOfScene(node, shots, sc);
    const bc = own.filter((s) => continuityCase(s, previousShot(s, shots)) !== "A");
    const withFrame = bc.filter((s) => s.keyframe?.url);
    const approved = bc.filter((s) => s.keyframe?.url && s.keyframe.approved_at);
    return { scene_id: sc, master, frames_total: bc.length, frames_generated: withFrame.length, frames_approved: approved.length, continues: own.length - bc.length };
  });
  const blockers = findings.filter((f) => f.severity === "blocker");
  const warns = findings.filter((f) => f.severity === "warning");
  const out: string[] = [];
  out.push(blockers.length ? `❌ ${blockers.length} bloqueo(s) de continuidad:\n- ${blockers.map((f) => f.message).join("\n- ")}` : "✔ Continuidad sin bloqueos.");
  if (warns.length) out.push(`⚠️ ${warns.length} aviso(s):\n- ${warns.map((f) => f.message).join("\n- ")}`);
  if (noState.length) out.push(`⚠️ Planos sin estado (state): ${noState.map(n1).join(", ")}. Sin él, el modelo decide la cámara, qué queda delante y dónde está cada uno.`);
  if (noSetup.length) out.push(`⚠️ Escenas sin decorado completo (layout y luz): ${noSetup.join(", ")}. Fíjalo con set_scene_setup.`);
  if (noCameras.length) out.push(`⚠️ Escenas sin cámaras situadas (cameras): ${noCameras.join(", ")}. Fíjalas con set_scene_setup.`);
  if (sbOn) {
    out.push(
      `Storyboard visual:\n${sceneStatus
        .map((s) => `- ${s.scene_id}: ${s.master}; fotogramas ${s.frames_approved}/${s.frames_total} aprobados (${s.frames_generated} generados)${s.continues ? `; ${s.continues} plano(s) «continúa» sin fotograma propio` : ""}`)
        .join("\n")}`,
    );
  }
  const blocking = blockers.length + noState.length + noSetup.length + noCameras.length;
  return {
    status: "ok",
    message: `Continuidad de ${i.node_code}:\n\n${out.join("\n\n")}`,
    data: { findings, shots_without_state: noState.map((s) => s.order_index), scenes_without_setup: noSetup, scenes_without_cameras: noCameras, blockers: blockers.length, ready: blocking === 0, ...(sbOn ? { scenes: sceneStatus } : {}) },
  };
}

// ───────────────────────── generate_storyboard_masters ─────────────────────────

const COST_FIELDS = {
  dry_run: z.boolean().optional().describe("true para ver qué se haría y cuánto cuesta, sin generar."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste en este turno."),
  estimated_cost_usd: z.number().optional().describe("El importe en USD que le enseñaste al usuario antes de que confirmara."),
};

const GENERATE_MASTERS_SCHEMA = z.object({
  node_code: z.string(),
  scene_ids: z.array(z.string()).optional().describe("Escenas concretas (se rehacen aunque ya tengan maestra). Sin ellas: las que no tienen maestra o tienen nota para rehacerla."),
  ...COST_FIELDS,
});

export async function runGenerateStoryboardMasters(i: z.infer<typeof GENERATE_MASTERS_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, graph, node, shots } = ep;
  const setups = node.scene_setups ?? [];
  const jobs = await ctx.repo.listJobs(sid);
  const busy = new Set(activeJobs(jobs, "scene_master").filter((j) => j.target?.id === node.id).map((j) => j.target?.slot));
  const skipped: string[] = [];
  const wanted = i.scene_ids?.length ? i.scene_ids : setups.filter((s) => !s.master?.url || !!s.master?.notes?.trim()).map((s) => s.scene_id);
  if (!i.scene_ids?.length) {
    for (const sc of episodeSceneIds(node, shots)) if (!setups.some((s) => s.scene_id === sc)) skipped.push(`${sc}: sin decorado (set_scene_setup)`);
  }
  const targets: SceneSetup[] = [];
  for (const sc of wanted) {
    const st = setups.find((s) => s.scene_id === sc);
    if (!st) skipped.push(`${sc}: sin decorado (set_scene_setup)`);
    else if (!st.layout.trim()) skipped.push(`${sc}: el decorado no tiene distribución (layout)`);
    else if (busy.has(sc)) skipped.push(`${sc}: su maestra ya se está generando`);
    else targets.push(st);
  }
  if (!targets.length) {
    return {
      status: "blocked",
      code: "nothing_to_generate",
      message: `No hay maestras que generar en ${i.node_code}${skipped.length ? `:\n- ${skipped.join("\n- ")}` : " (todas tienen maestra y ninguna tiene nota; pasa scene_ids para rehacer alguna)."}`,
    };
  }
  const built = targets.map((st) => ({ st, job: buildSceneMasterJob(graph, node, st) }));
  const warnings = [...skipped.map((s) => `Sin maestra: ${s}.`), ...built.flatMap((b) => b.job.warnings)];
  if (!storyboardActive(graph.series.production_settings)) warnings.push("La serie no tiene el storyboard visual activado (visual_storyboard): el rodaje no usará estas imágenes hasta activarlo.");
  const approvedNow = built.filter((b) => b.st.master?.approved_at);
  if (approvedNow.length) warnings.push(`Se rehacen maestras ya aprobadas (${approvedNow.map((b) => b.st.scene_id).join(", ")}): la nueva llegará sin aprobar y sus fotogramas también quedarán sin aprobar.`);
  const cost = Math.round(built.length * STORYBOARD_IMAGE_COST_USD * 10000) / 10000;
  const gate = costGate(
    i,
    ctx,
    cost,
    `**Maestras del storyboard de ${i.node_code}** · ${built.length} imagen(es) (${built.map((b) => b.st.scene_id).join(", ")}), una por escena, con nano-banana-3. Coste ${money(cost)} (${money(STORYBOARD_IMAGE_COST_USD)} cada una).`,
    warnings,
    "Sí, generarlas",
  );
  if (gate) return gate;
  const jobIds: string[] = [];
  for (const b of built) {
    const job = await ctx.repo.createJob({
      series_id: sid,
      kind: "image",
      provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
      model: STORYBOARD_IMAGE_MODEL.model,
      node_id: node.id,
      label: `${i.node_code} · maestra de ${b.st.scene_id}`,
      target: { entity: "scene_master", id: node.id, slot: b.st.scene_id },
      cost_usd: STORYBOARD_IMAGE_COST_USD,
      payload: b.job.payload,
    });
    jobIds.push(job.id);
  }
  await storyboardDeps.kick();
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `${built.length} maestra(s) de ${i.node_code} encolada(s) (${money(cost)}). Síguelas con wait_for_jobs y enséñaselas al usuario: hasta que él las apruebe no se pueden hacer los fotogramas.`,
    cost_usd: cost,
    warnings,
    data: { job_ids: jobIds, scene_ids: built.map((b) => b.st.scene_id) },
  };
}

// ───────────────────────── generate_storyboard_frames ─────────────────────────

const GENERATE_FRAMES_SCHEMA = z.object({
  node_code: z.string(),
  scene_ids: z.array(z.string()).optional().describe("Solo los planos de estas escenas"),
  shot_orders: z.array(z.number().int()).optional().describe("Índices (0-based) de planos concretos: se rehacen aunque ya tengan fotograma"),
  ...COST_FIELDS,
});

export async function runGenerateStoryboardFrames(i: z.infer<typeof GENERATE_FRAMES_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, graph, node, shots } = ep;
  if (!shots.length) return { status: "error", code: "no_shots", message: `${i.node_code} no tiene planos.` };
  const jobs = await ctx.repo.listJobs(sid);
  const busyShots = new Set(activeJobs(jobs, "shot_keyframe").map((j) => j.target?.id));
  const busyMasters = new Set(activeJobs(jobs, "scene_master").filter((j) => j.target?.id === node.id).map((j) => j.target?.slot));
  const explicit = !!i.shot_orders?.length;
  const missingOrders = (i.shot_orders ?? []).filter((o) => !shots.some((s) => s.order_index === o));
  const pool = shots.filter((s) => {
    if (explicit && !i.shot_orders!.includes(s.order_index)) return false;
    if (i.scene_ids?.length) {
      const sc = sceneSetupFor(node, s.scene_id)?.scene_id ?? s.scene_id ?? null;
      if (!sc || !i.scene_ids.includes(sc)) return false;
    }
    return true;
  });
  const caseA: Shot[] = [];
  const skipped: string[] = missingOrders.map((o) => `#${o + 1}: no existe`);
  const targets: { shot: Shot; setup: SceneSetup }[] = [];
  for (const s of pool) {
    if (continuityCase(s, previousShot(s, shots)) === "A") {
      caseA.push(s);
      continue;
    }
    if (!explicit && s.keyframe?.url && !s.keyframe.notes?.trim()) continue; // ya tiene, sin nota
    const setup = sceneSetupFor(node, s.scene_id);
    if (!setup) skipped.push(`${n1(s)}: su escena (${s.scene_id ?? "?"}) no tiene decorado ni maestra`);
    else if (busyMasters.has(setup.scene_id)) skipped.push(`${n1(s)}: la maestra de ${setup.scene_id} se está generando; apruébala cuando llegue`);
    else if (!setup.master?.url) skipped.push(`${n1(s)}: la escena ${setup.scene_id} aún no tiene maestra (generate_storyboard_masters)`);
    else if (!setup.master.approved_at) skipped.push(`${n1(s)}: la maestra de ${setup.scene_id} no está aprobada por el usuario`);
    else if (busyShots.has(s.id)) skipped.push(`${n1(s)}: su fotograma ya se está generando`);
    else targets.push({ shot: s, setup });
  }
  const markA = caseA.filter((s) => s.keyframe?.source !== "previous_shot");
  const built = targets.map((t) => ({ ...t, job: buildShotKeyframeJob(graph, node, t.shot, t.setup) }));
  const warnings = [...skipped.map((s) => `Sin fotograma: ${s}.`), ...built.flatMap((b) => b.job.warnings)];
  const noState = built.filter((b) => !b.shot.state).map((b) => n1(b.shot));
  if (noState.length) warnings.push(`Planos sin estado estructurado (${noState.join(", ")}): el fotograma solo sale de la descripción. Revísalo con check_storyboard_state.`);
  const aNote = caseA.length ? ` Los planos que continúan la acción (${caseA.map(n1).join(", ")}) no llevan fotograma propio: al rodar usan el último fotograma real del anterior.` : "";
  if (!built.length) {
    if (markA.length && !i.dry_run) {
      for (const s of markA) await ctx.repo.updateShot(s.id, { keyframe: { url: null, prompt: "", source: "previous_shot", approved_at: null } });
      ctx.emit({ type: "patch", seriesId: sid });
    }
    return {
      status: skipped.length ? "blocked" : "ok",
      code: skipped.length ? "nothing_to_generate" : undefined,
      message: `No hay fotogramas que generar en ${i.node_code}${skipped.length ? `:\n- ${skipped.join("\n- ")}` : " (los planos de corte ya tienen fotograma)."}${aNote ? `\n\n${aNote.trim()}` : ""}`,
      data: { continues: caseA.map((s) => s.order_index) },
    };
  }
  const cost = Math.round(built.length * STORYBOARD_IMAGE_COST_USD * 10000) / 10000;
  const gate = costGate(
    i,
    ctx,
    cost,
    `**Fotogramas del storyboard de ${i.node_code}** · ${built.length} plano(s) (${built.map((b) => n1(b.shot)).join(", ")}), cada uno desde la maestra aprobada de su escena. Coste ${money(cost)} (${money(STORYBOARD_IMAGE_COST_USD)} cada uno).${aNote}`,
    warnings,
    "Sí, generarlos",
  );
  if (gate) return gate;
  for (const s of markA) await ctx.repo.updateShot(s.id, { keyframe: { url: null, prompt: "", source: "previous_shot", approved_at: null } });
  const jobIds: string[] = [];
  for (const b of built) {
    // La maestra ya está aprobada y su URL va fija en el payload: no hay que esperar a ningún job (los
    // fotogramas de una escena van en paralelo). Si su maestra se está rehaciendo, el plano se salta arriba.
    const job = await ctx.repo.createJob({
      series_id: sid,
      kind: "image",
      provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
      model: STORYBOARD_IMAGE_MODEL.model,
      node_id: node.id,
      shot_id: b.shot.id,
      label: `${i.node_code} · fotograma del plano ${b.shot.order_index + 1}`,
      target: { entity: "shot_keyframe", id: b.shot.id },
      cost_usd: STORYBOARD_IMAGE_COST_USD,
      payload: b.job.payload,
    });
    jobIds.push(job.id);
  }
  await storyboardDeps.kick();
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `${built.length} fotograma(s) de ${i.node_code} encolado(s) (${money(cost)}). Síguelos con wait_for_jobs y enséñaselos al usuario para que los apruebe.${aNote}`,
    cost_usd: cost,
    warnings,
    data: { job_ids: jobIds, shot_orders: built.map((b) => b.shot.order_index), continues: caseA.map((s) => s.order_index) },
  };
}

// ───────────────────────── prepare_storyboard ─────────────────────────

const PREPARE_SCHEMA = z.object({
  node_code: z.string(),
  scene_ids: z.array(z.string()).optional().describe("Solo estas escenas. Sin ellas: todo el episodio"),
  ...COST_FIELDS,
});

/**
 * Storyboard en un solo paso (modo Sencillo, 25-12-2026): una VIÑETA por plano de corte, con una sola
 * confirmación de coste. La maestra de cada escena es un paso interno (el decorado del que salen sus
 * viñetas): si falta o tiene nota, se encola con `auto_frame_shot_ids` y, al llegar, el motor encola las
 * viñetas de esa escena (ya pagadas en esta confirmación; ver `applySceneMaster`). Si la maestra ya existe,
 * las viñetas que faltan (o tienen nota) se encolan directamente, aunque la maestra no esté aprobada:
 * aprobar una viñeta aprueba también la maestra de su escena (`approve_storyboard_images`).
 */
export async function runPrepareStoryboard(i: z.infer<typeof PREPARE_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, graph, node, shots } = ep;
  if (!shots.length) return { status: "error", code: "no_shots", message: `${i.node_code} no tiene planos.` };
  const known = episodeSceneIds(node, shots);
  const unknown = (i.scene_ids ?? []).filter((sc) => !known.includes(sc));
  if (unknown.length) return { status: "error", code: "no_scene", message: `${i.node_code} no tiene la(s) escena(s) ${unknown.join(", ")} (escenas: ${known.join(", ")}).` };
  const jobs = await ctx.repo.listJobs(sid);
  const busyShots = new Set(activeJobs(jobs, "shot_keyframe").map((j) => j.target?.id));
  const busyMasters = new Set(activeJobs(jobs, "scene_master").filter((j) => j.target?.id === node.id).map((j) => j.target?.slot));
  const seen = new Set<string>();
  const caseA: Shot[] = [];
  const missingSetup: string[] = [];
  const noState: string[] = [];
  const skipped: string[] = [];
  const plans: { setup: SceneSetup; regen: boolean; frames: Shot[] }[] = [];
  for (const sc of i.scene_ids?.length ? i.scene_ids : known) {
    const sceneShots = shotsOfScene(node, shots, sc).filter((s) => !seen.has(s.id));
    sceneShots.forEach((s) => seen.add(s.id));
    const cut: Shot[] = [];
    for (const s of sceneShots) (continuityCase(s, previousShot(s, shots)) === "A" ? caseA : cut).push(s);
    if (!cut.length) continue;
    const setup = (node.scene_setups ?? []).find((s) => s.scene_id === sc);
    if (!setup?.layout.trim()) {
      missingSetup.push(`${sc} (planos ${cut.map(n1).join(", ")})`);
      continue;
    }
    noState.push(...cut.filter((s) => !s.state).map(n1));
    if (busyMasters.has(sc)) {
      skipped.push(`${sc}: su decorado ya se está generando`);
      continue;
    }
    const regen = !setup.master?.url || !!setup.master.notes?.trim();
    const frames: Shot[] = [];
    for (const s of cut) {
      if (busyShots.has(s.id)) skipped.push(`${n1(s)}: su viñeta ya se está generando`);
      else if (regen || !s.keyframe?.url || !!s.keyframe.notes?.trim() || !!s.keyframe.stale) frames.push(s);
    }
    if (regen || frames.length) plans.push({ setup, regen, frames });
  }
  if (missingSetup.length) {
    return {
      status: "blocked",
      code: "missing_scene_setup",
      message:
        `Antes de preparar el storyboard de ${i.node_code} falta el decorado de: ${missingSetup.join("; ")}. ` +
        "Defínelo tú con set_scene_setup (layout con posiciones en cuadro, luz y estado del entorno, desde el guion y la localización) " +
        "y rellena el estado inicial de los planos de corte con update_shot (state); después vuelve a llamar a prepare_storyboard. No hace falta preguntar al usuario por estos detalles.",
      data: { missing_setups: missingSetup },
    };
  }
  const markA = caseA.filter((s) => s.keyframe?.source !== "previous_shot");
  const aNote = caseA.length ? ` Los planos que continúan la acción (${caseA.map(n1).join(", ")}) no llevan viñeta propia: arrancan del final real del anterior.` : "";
  if (!plans.length) {
    if (markA.length && !i.dry_run) {
      for (const s of markA) await ctx.repo.updateShot(s.id, { keyframe: { url: null, prompt: "", source: "previous_shot", approved_at: null } });
      ctx.emit({ type: "patch", seriesId: sid });
    }
    return {
      status: skipped.length ? "blocked" : "ok",
      code: skipped.length ? "nothing_to_generate" : undefined,
      message: `El storyboard de ${i.node_code} ya está preparado: todos los planos de corte tienen viñeta${skipped.length ? `, salvo:\n- ${skipped.join("\n- ")}` : "."} Para cambiar una: redo_storyboard_image con la nota y otra vez prepare_storyboard.${aNote}`,
      data: { continues: caseA.map((s) => s.order_index) },
    };
  }
  const warnings = [...skipped.map((s) => `Sin viñeta nueva: ${s}.`)];
  if (noState.length) warnings.push(`Planos sin estado estructurado (${noState.join(", ")}): su viñeta saldrá solo de la descripción. Mejor rellenarlo antes con update_shot (state).`);
  if (!storyboardActive(graph.series.production_settings)) warnings.push("La serie no tiene el storyboard visual activado (visual_storyboard): el rodaje no usará estas viñetas hasta activarlo.");
  const masters = plans.filter((p) => p.regen);
  const direct = plans.filter((p) => !p.regen);
  const builtMasters = masters.map((p) => ({ ...p, job: buildSceneMasterJob(graph, node, p.setup) }));
  const builtFrames = direct.flatMap((p) => p.frames.map((s) => ({ shot: s, setup: p.setup, job: buildShotKeyframeJob(graph, node, s, p.setup) })));
  warnings.push(...builtMasters.flatMap((b) => b.job.warnings), ...builtFrames.flatMap((b) => b.job.warnings));
  const frameShots = plans.flatMap((p) => p.frames);
  const images = masters.length + frameShots.length;
  const cost = Math.round(images * STORYBOARD_IMAGE_COST_USD * 10000) / 10000;
  const gate = costGate(
    i,
    ctx,
    cost,
    `**Storyboard de ${i.node_code}** · ${frameShots.length} viñeta(s) (planos ${frameShots.map(n1).join(", ")})` +
      (masters.length ? ` y ${masters.length} imagen(es) de decorado (${masters.map((p) => p.setup.scene_id).join(", ")}), de la que salen las viñetas de su escena` : "") +
      `. Coste ${money(cost)} (${money(STORYBOARD_IMAGE_COST_USD)} por imagen).${aNote}`,
    warnings,
    "Sí, preparar el storyboard",
  );
  if (gate) return gate;
  for (const s of markA) await ctx.repo.updateShot(s.id, { keyframe: { url: null, prompt: "", source: "previous_shot", approved_at: null } });
  const jobIds: string[] = [];
  for (const b of builtMasters) {
    const job = await ctx.repo.createJob({
      series_id: sid,
      kind: "image",
      provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
      model: STORYBOARD_IMAGE_MODEL.model,
      node_id: node.id,
      label: `${i.node_code} · decorado de ${b.setup.scene_id}`,
      target: { entity: "scene_master", id: node.id, slot: b.setup.scene_id },
      cost_usd: STORYBOARD_IMAGE_COST_USD,
      // Las viñetas de la escena salen de esta maestra: el motor las encola al llegar (coste ya confirmado).
      payload: { ...b.job.payload, auto_frame_shot_ids: b.frames.map((s) => s.id) },
    });
    jobIds.push(job.id);
  }
  for (const b of builtFrames) {
    const job = await ctx.repo.createJob({
      series_id: sid,
      kind: "image",
      provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
      model: STORYBOARD_IMAGE_MODEL.model,
      node_id: node.id,
      shot_id: b.shot.id,
      label: `${i.node_code} · viñeta del plano ${b.shot.order_index + 1}`,
      target: { entity: "shot_keyframe", id: b.shot.id },
      cost_usd: STORYBOARD_IMAGE_COST_USD,
      payload: b.job.payload,
    });
    jobIds.push(job.id);
  }
  await storyboardDeps.kick();
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message:
      `Storyboard de ${i.node_code} en marcha: ${frameShots.length} viñeta(s) (${money(cost)}).` +
      (masters.length ? ` Primero el decorado de ${masters.map((p) => p.setup.scene_id).join(", ")}; sus viñetas se encolan solas al llegar.` : "") +
      " Síguelas con wait_for_jobs y pide al usuario que las revise en la pestaña Fotogramas: aprobar una viñeta aprueba también el decorado de su escena." +
      aNote,
    cost_usd: cost,
    warnings,
    data: { job_ids: jobIds, shot_orders: frameShots.map((s) => s.order_index), master_scene_ids: masters.map((p) => p.setup.scene_id), continues: caseA.map((s) => s.order_index) },
  };
}

// ───────────────────────── approve_storyboard_images ─────────────────────────

const APPROVE_SCHEMA = z.object({
  node_code: z.string(),
  masters: z.array(z.string()).optional().describe("scene_ids cuyas MAESTRAS se aprueban"),
  shot_orders: z.array(z.number().int()).optional().describe("Índices (0-based) de los planos cuyos FOTOGRAMAS se aprueban"),
  scene_id: z.string().optional().describe("Aprueba todo lo de esa escena: su maestra y los fotogramas que ya tenga"),
  user_confirmation: z.string().describe("Las palabras exactas del usuario con las que aprobó las imágenes"),
});

export async function runApproveStoryboardImages(i: z.infer<typeof APPROVE_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  // El Director solo aprueba cuando el ÚLTIMO mensaje del usuario aprueba imágenes del storyboard por su
  // nombre (no la confirmación de un coste ni un «sí» suelto). Desde la UI (botón), aprueba sin más.
  if (ctx.actor === "director" && !isStoryboardImagesApprovalMessage(ctx.lastUserText)) {
    return {
      status: "blocked",
      code: "not_user_approval",
      message:
        "No apruebo esas imágenes: el último mensaje del usuario no las aprueba (no las nombra o confirma otra cosa, como un coste). " +
        "Enséñaselas y pregúntale («¿Te valen la maestra de S3 y los fotogramas 9 a 13?»); aprueba solo cuando responda que sí, " +
        "o que las apruebe con el botón del storyboard. Nunca las apruebes por tu cuenta.",
    };
  }
  if (!i.masters?.length && !i.shot_orders?.length && !i.scene_id) {
    return { status: "error", code: "nothing_selected", message: "Indica qué aprobar: masters (scene_ids), shot_orders o scene_id." };
  }
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, shots } = ep;
  const login = currentActor().login ?? null;
  const at = new Date().toISOString();
  const skipped: string[] = [];
  return withNodeLock(`node:${ep.node.id}`, async () => {
    const node = (await ctx.repo.getNode(ep.node.id)) ?? ep.node;
    const setups = [...(node.scene_setups ?? [])];
    const masterIds = [...new Set([...(i.masters ?? []), ...(i.scene_id ? [i.scene_id] : [])])];
    const approvedMasters: string[] = [];
    for (const sc of masterIds) {
      const idx = setups.findIndex((s) => s.scene_id === sc);
      const m = idx >= 0 ? setups[idx].master : null;
      if (!m?.url) {
        skipped.push(`maestra de ${sc}: no hay imagen todavía`);
        continue;
      }
      setups[idx] = { ...setups[idx], master: { ...m, approved_at: at, approved_by: login } };
      approvedMasters.push(sc);
    }
    if (approvedMasters.length) await ctx.repo.updateNode(node.id, { scene_setups: setups });
    const after: StoryNode = { ...node, scene_setups: setups };
    let implicitMasters = false;
    const frameTargets = new Map<string, Shot>();
    for (const o of i.shot_orders ?? []) {
      const s = shots.find((x) => x.order_index === o);
      if (s) frameTargets.set(s.id, s);
      else skipped.push(`plano #${o + 1}: no existe`);
    }
    if (i.scene_id) for (const s of shotsOfScene(after, shots, i.scene_id)) if (s.keyframe?.url) frameTargets.set(s.id, s);
    const approvedFrames: Shot[] = [];
    for (const s of frameTargets.values()) {
      const kf = s.keyframe;
      if (kf?.source === "previous_shot" || continuityCase(s, previousShot(s, shots)) === "A") {
        skipped.push(`${n1(s)}: continúa del anterior, no tiene fotograma propio`);
        continue;
      }
      if (!kf?.url) {
        skipped.push(`${n1(s)}: no tiene fotograma todavía`);
        continue;
      }
      if (kf.stale) {
        skipped.push(`${n1(s)}: el plano cambió después de dibujar su viñeta; rehazla (prepare_storyboard)`);
        continue;
      }
      const setup = sceneSetupFor(after, s.scene_id);
      if (!setup?.master?.url) {
        skipped.push(`${n1(s)}: su escena (${setup?.scene_id ?? "?"}) no tiene decorado generado`);
        continue;
      }
      if (setup.master.generated_at && kf.generated_at && kf.generated_at < setup.master.generated_at) {
        skipped.push(`${n1(s)}: su viñeta es de un decorado anterior de ${setup.scene_id}; rehazla (prepare_storyboard)`);
        continue;
      }
      if (!setup.master.approved_at) {
        // Aprobar la viñeta aprueba el decorado del que sale (modo Sencillo: el usuario no ve la maestra aparte).
        const idx = setups.findIndex((x) => x.scene_id === setup.scene_id);
        if (idx >= 0) {
          setups[idx] = { ...setups[idx], master: { ...setups[idx].master!, approved_at: at, approved_by: login } };
          after.scene_setups = setups;
          if (!approvedMasters.includes(setup.scene_id)) approvedMasters.push(setup.scene_id);
          implicitMasters = true;
        }
      }
      const next: ShotKeyframe = { ...kf, approved_at: at, approved_by: login };
      await ctx.repo.updateShot(s.id, { keyframe: next });
      approvedFrames.push(s);
    }
    if (implicitMasters) await ctx.repo.updateNode(node.id, { scene_setups: setups });
    ctx.emit({ type: "patch", seriesId: sid });
    const done = [
      approvedMasters.length ? `maestra(s) ${approvedMasters.join(", ")}` : null,
      approvedFrames.length ? `fotograma(s) ${approvedFrames.map(n1).join(", ")}` : null,
    ].filter(Boolean);
    if (!done.length) {
      return { status: "blocked", code: "nothing_approved", message: `No se ha aprobado nada en ${i.node_code}:\n- ${skipped.join("\n- ")}` };
    }
    return {
      status: "ok",
      message: `✔ Aprobado en ${i.node_code}: ${done.join(" y ")} (confirmación del usuario: «${i.user_confirmation}»).` +
        (approvedMasters.length && !approvedFrames.length ? " Ya se pueden hacer los fotogramas de esas escenas (generate_storyboard_frames)." : ""),
      warnings: skipped.map((s) => `Sin aprobar: ${s}.`),
      data: { masters: approvedMasters, shot_orders: approvedFrames.map((s) => s.order_index) },
    };
  });
}

// ───────────────────────── redo_storyboard_image ─────────────────────────

const REDO_SCHEMA = z.object({
  node_code: z.string(),
  scene_id: z.string().optional().describe("Escena cuya MAESTRA se rehace (sin shot_order)"),
  shot_order: z.number().int().optional().describe("Índice (0-based) del plano cuyo FOTOGRAMA se rehace"),
  notes: z.string().min(1).describe("Qué hay que cambiar, con las palabras del usuario: «la ventana va a la izquierda»"),
});

export async function runRedoStoryboardImage(i: z.infer<typeof REDO_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const notes = i.notes.trim();
  if (!notes) return { status: "error", code: "no_notes", message: "Falta la nota: qué hay que cambiar." };
  if (i.shot_order === undefined && !i.scene_id) return { status: "error", code: "nothing_selected", message: "Indica scene_id (maestra) o shot_order (fotograma)." };
  const ep = await loadEpisode(ctx, i.node_code);
  if (isOutcome(ep)) return ep;
  const { sid, shots } = ep;
  if (i.shot_order !== undefined) {
    const s = shots.find((x) => x.order_index === i.shot_order);
    if (!s) return { status: "error", code: "no_shot", message: `${i.node_code} no tiene el plano #${i.shot_order + 1}.` };
    if (continuityCase(s, previousShot(s, shots)) === "A") {
      return { status: "error", code: "continues", message: `El plano ${n1(s)} continúa la acción del anterior: no tiene fotograma propio (al rodar usa el último fotograma real del anterior). Si debe ser un corte, cambia su transición con update_shot.` };
    }
    const kf: ShotKeyframe = { ...(s.keyframe ?? { url: null, prompt: "" }), source: "scene_master", notes, approved_at: null, approved_by: null };
    await ctx.repo.updateShot(s.id, { keyframe: kf });
    ctx.emit({ type: "patch", seriesId: sid });
    return {
      status: "ok",
      message: `Nota guardada para el fotograma del plano ${n1(s)} («${notes}»); queda sin aprobar. Para rehacerlo: generate_storyboard_frames con shot_orders: [${s.order_index}] (con su coste y la confirmación del usuario).`,
      data: { shot_order: s.order_index },
    };
  }
  const sceneId = i.scene_id!;
  return withNodeLock(`node:${ep.node.id}`, async () => {
    const node = (await ctx.repo.getNode(ep.node.id)) ?? ep.node;
    const setups = [...(node.scene_setups ?? [])];
    const idx = setups.findIndex((s) => s.scene_id === sceneId);
    if (idx < 0) return { status: "error", code: "no_setup", message: `La escena ${sceneId} no tiene decorado: créalo con set_scene_setup.` } satisfies ToolOutcome;
    setups[idx] = { ...setups[idx], master: { ...(setups[idx].master ?? { url: null, prompt: "" }), notes, approved_at: null, approved_by: null } };
    await ctx.repo.updateNode(node.id, { scene_setups: setups });
    ctx.emit({ type: "patch", seriesId: sid });
    return {
      status: "ok",
      message:
        `Nota guardada para la maestra de ${sceneId} («${notes}»); queda sin aprobar. Para rehacerla: generate_storyboard_masters con scene_ids: ["${sceneId}"]. ` +
        "Cuando llegue la nueva, los fotogramas de la escena quedarán sin aprobar y habrá que rehacerlos desde ella.",
      data: { scene_id: sceneId },
    } satisfies ToolOutcome;
  });
}

// ───────────────────────── Catálogo ─────────────────────────

/**
 * Herramientas de la continuidad de escena (las que tiene el Director): decorado con sus cámaras y la
 * comprobación gratuita antes de rodar. Desde el 26-12-2026 la disposición se fija por texto y la pestaña
 * Storyboard ya no existe.
 */
export const SCENE_CONTINUITY_TOOLS: ToolDef[] = [
  def({
    name: "set_scene_setup",
    description:
      "Crea o actualiza el DECORADO de una escena del guion. LLÁMALA ANTES de plan_shots para cada escena. Si la localización tiene " +
      "hoja de referencia (lo normal), el mapa de la habitación y las cámaras SALEN DE LA HOJA (la primera vez la lee, ~20 s): no " +
      "pases layout ni cameras; la respuesta te da el mapa y las cámaras A-D con las que tienes que planificar. Tú pones la luz de " +
      "la escena (lighting), el estado del entorno al empezar (environment: puerta cerrada, lámpara apagada…), si sigue a la anterior " +
      "sin salto (continues_previous_scene) y su localización. Sin hoja, pasa también layout y cameras. Gratis.",
    schema: SET_SCENE_SETUP_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runSetSceneSetup(i, ctx), "set_scene_setup"),
    runStructured: runSetSceneSetup,
  }),
  def({
    name: "check_scene_continuity",
    description:
      "Comprueba GRATIS la continuidad del episodio antes de gastar: escenas sin decorado o sin cámaras, planos sin estado, cámara que no " +
      "es de la escena o sin vista (qué queda delante y al fondo, orden de izquierda a derecha), posiciones escritas respecto al cuadro, " +
      "cruces de eje con la misma cámara y la cadena de estados entre planos (vestuario, accesorios, heridas = bloqueo; manos y objetos = " +
      "aviso). Úsala tras planificar y antes de rodar: con data.ready false no ruedes.",
    schema: CHECK_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runCheckSceneContinuity(i, ctx), "check_scene_continuity"),
    runStructured: runCheckSceneContinuity,
  }),
];

/**
 * «Fotograma primero» (`visual_storyboard: "on"`, 26-12-2026): imagen maestra por escena y viñeta por plano
 * de corte. La viñeta aprobada va al vídeo como @Image1 con un prompt corto (ver `buildStartFramePrompt` en
 * r2v/compiler.ts). El usuario las revisa en la pestaña «Fotogramas» del episodio.
 */
export const STORYBOARD_IMAGE_TOOLS: ToolDef[] = [
  def({
    name: "generate_storyboard_masters",
    description:
      `💰 Storyboard visual: imagen MAESTRA de cada escena (decorado, luz y personajes en su sitio al empezar), con nano-banana-3 ` +
      `(~$${STORYBOARD_IMAGE_COST_USD.toFixed(3)} cada una). Por defecto, las escenas con decorado que no tienen maestra o tienen nota para ` +
      "rehacerla; scene_ids rehace esas. Sin user_confirmed_cost (o con dry_run) devuelve el coste. Llegan SIN aprobar: enséñaselas al usuario.",
    schema: GENERATE_MASTERS_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runGenerateStoryboardMasters(i, ctx), "generate_storyboard_masters"),
    runStructured: runGenerateStoryboardMasters,
  }),
  def({
    name: "generate_storyboard_frames",
    description:
      `💰 Storyboard visual: FOTOGRAMA de cada plano de corte (B: corte en la escena; C: escena nueva), editando la maestra APROBADA de su ` +
      `escena con el encuadre y el estado inicial del plano (~$${STORYBOARD_IMAGE_COST_USD.toFixed(3)} cada uno). Los planos que continúan la ` +
      "acción (A) no llevan fotograma propio. Si la maestra de una escena no está aprobada, sus planos no se encolan. Por defecto, los " +
      "planos sin fotograma o con nota; shot_orders rehace esos. Sin user_confirmed_cost (o con dry_run) devuelve el coste.",
    schema: GENERATE_FRAMES_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runGenerateStoryboardFrames(i, ctx), "generate_storyboard_frames"),
    runStructured: runGenerateStoryboardFrames,
  }),
  def({
    name: "prepare_storyboard",
    description:
      `💰 Storyboard visual EN UN SOLO PASO (lo normal): una VIÑETA por plano de corte del episodio (o de scene_ids), con una sola ` +
      `confirmación de coste (~$${STORYBOARD_IMAGE_COST_USD.toFixed(3)} por imagen). Si una escena no tiene imagen de decorado (maestra) ` +
      "o tiene nota, la genera primero y sus viñetas se encolan solas al llegar; si ya la tiene, encola las viñetas que faltan o tienen nota. " +
      "Antes necesita el decorado de cada escena (set_scene_setup) y conviene el estado de cada plano (update_shot state): si falta un " +
      "decorado, lo dice. Para cambiar una viñeta: redo_storyboard_image con la nota y otra vez prepare_storyboard. Sin user_confirmed_cost " +
      "(o con dry_run) devuelve el coste. Las viñetas llegan SIN aprobar: el usuario las revisa en la pestaña Fotogramas.",
    schema: PREPARE_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runPrepareStoryboard(i, ctx), "prepare_storyboard"),
    runStructured: runPrepareStoryboard,
  }),
  def({
    name: "approve_storyboard_images",
    description:
      "Storyboard visual: APRUEBA maestras (masters: scene_ids), fotogramas (shot_orders) o todo lo de una escena (scene_id). SOLO cuando el " +
      "usuario lo diga con sus palabras en su último mensaje («me valen la maestra y los fotogramas de S3»); nunca por iniciativa propia ni " +
      "con la confirmación de un coste. Aprobar un fotograma (viñeta) aprueba también la maestra de su escena si aún no lo estaba. Sin fotograma aprobado, un plano de corte no se rueda.",
    schema: APPROVE_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runApproveStoryboardImages(i, ctx), "approve_storyboard_images"),
    runStructured: runApproveStoryboardImages,
  }),
  def({
    name: "redo_storyboard_image",
    description:
      "Storyboard visual: guarda la nota del usuario para rehacer una maestra (scene_id) o un fotograma (shot_order) y le quita la aprobación. " +
      "NO genera: después, generate_storyboard_masters / generate_storyboard_frames (con su coste). La nota entra en el prompt de la siguiente versión. Gratis.",
    schema: REDO_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runRedoStoryboardImage(i, ctx), "redo_storyboard_image"),
    runStructured: runRedoStoryboardImage,
  }),
];
