/**
 * Storyboard visual: prompt y referencias de la IMAGEN MAESTRA de una escena y del FOTOGRAMA de un plano.
 * Diseño: docs/storyboard-visual-y-continuidad.md (25-12-2026). Puro (sin repo ni red): recibe el grafo.
 *
 * - Maestra: vista general del decorado de la escena (`SceneSetup`: layout, luz, entorno) con los personajes
 *   en su sitio al empezar la escena y su estado (vestuario, accesorios, heridas, manos). Referencias: la
 *   localización, la hoja del vestuario de cada personaje y los objetos (`collectShotReferences`).
 * - Fotograma: edita la maestra (Image 1) con el encuadre del plano y su estado inicial (`Shot.state`), más
 *   las hojas de quien sale y sus objetos. La localización no se adjunta: ya está en la maestra.
 *
 * Modelo: el del fotograma de plano de hoy (nano-banana-3 en Wiro, multi-referencia; Wiro usa `model` +
 * `resolution` y `image` admite un array de URLs, ver `FRAME_IMAGE_MODEL` en src/lib/production.ts).
 */
import type { CharacterState, Character, Prop, SceneSetup, ScriptScene, SeriesGraph, Shot, ShotState, StoryNode } from "@/lib/types";
import { FRAME_IMAGE_COST_USD, NANO_BANANA_3_MAX_REFERENCE_IMAGES } from "@/lib/pricing/vulcano-prices";
import { collectShotReferences, frameVisualPrompt, seriesVisualStyleText, isPhotorealStyle, shotLooksFor, isDefaultLook, findWardrobeVariant, type SceneRef } from "@/lib/production";
import { enteringCharacters, nodeShots, sceneSetupFor } from "./state";
import { framingSentence, parseFraming } from "@/lib/framing";
import { keyframeBase } from "./sheet-views";

/** Mismo modelo que el fotograma de plano (`FRAME_IMAGE_MODEL`, no exportado en production.ts). */
export const STORYBOARD_IMAGE_MODEL = {
  vulcano_provider: "wiroai",
  model: "wiroai_dynamic", // alias del router (Job.model / config.model)
  router_model: "google/nano-banana-3", // modelo real que Wiro espera en `model`
  resolution: "2K", // Wiro exige resolution ∈ {1K,2K,4K,8K}
  catalog_cost: FRAME_IMAGE_COST_USD,
} as const;

/**
 * Coste estimado de una imagen del storyboard (maestra o fotograma): el del fotograma de plano en 2K
 * (`FRAME_IMAGE_COST_USD`, pricing/vulcano-prices.ts). Ojo: allí consta que el coste real observado en 2K
 * fue 0,0504 $ (1,5× el catálogo).
 */
export const STORYBOARD_IMAGE_COST_USD = FRAME_IMAGE_COST_USD;

const NO_TEXT = "No subtitles, no captions, no on-screen text or words, no watermark, no panel borders.";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const refKey = (r: string) => norm(r).replace(/^@/, "");
const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\.+$/, "");

/** Personaje de un `ref` del estado («@elian», «Elian»): por alias o por nombre. */
export function characterForRef(graph: Pick<SeriesGraph, "characters">, ref: string): Character | null {
  const k = refKey(ref);
  return graph.characters.find((c) => (c.alias && refKey(c.alias) === k) || norm(c.name) === k) ?? null;
}

/** Objeto de un `ref` del estado («@guante_resonancia»). */
export function propForRef(graph: Pick<SeriesGraph, "props">, ref: string): Prop | null {
  const k = refKey(ref);
  return graph.props.find((p) => (p.alias && refKey(p.alias) === k) || norm(p.name) === k) ?? null;
}

/** Escena del guion del episodio (si hay guion estructurado). */
export function scriptSceneFor(node: Pick<StoryNode, "script_doc">, sceneId: string | null | undefined): ScriptScene | null {
  return node.script_doc?.scenes?.find((s) => s.id === sceneId) ?? null;
}

/** Planos de una escena del episodio (los de `scene_id` null van con la primera escena, como `sceneSetupFor`). */
export function sceneShotsOf(graph: Pick<SeriesGraph, "shots">, node: Pick<StoryNode, "id" | "scene_setups">, sceneId: string): Shot[] {
  return nodeShots(graph.shots, node.id).filter((s) => (s.scene_id ?? null) === sceneId || (!s.scene_id && sceneSetupFor(node, null)?.scene_id === sceneId));
}

/** Personaje de la maestra: su estado al aparecer por primera vez en la escena (null = sin estado). */
export interface MasterCharacter {
  character: Character;
  state: CharacterState | null;
}

/**
 * Quién sale en la maestra y cómo: cada personaje de la escena con el estado del PRIMER plano en el que
 * aparece (su posición inicial). Los que salen en algún plano sin estado van con su vestuario del plano.
 * Sin narradores.
 */
export function sceneMasterCharacters(graph: SeriesGraph, node: StoryNode, sceneId: string): MasterCharacter[] {
  const out: MasterCharacter[] = [];
  const has = (id: string) => out.some((m) => m.character.id === id);
  for (const shot of sceneShotsOf(graph, node, sceneId)) {
    for (const cs of shot.state?.characters ?? []) {
      const c = characterForRef(graph, cs.ref);
      if (c && c.kind !== "narrator" && !has(c.id)) out.push({ character: c, state: cs });
    }
    for (const cid of shot.character_ids ?? []) {
      const c = graph.characters.find((x) => x.id === cid);
      if (c && c.kind !== "narrator" && !has(c.id)) out.push({ character: c, state: null });
    }
  }
  return out;
}

function lookName(c: Character, look: string | null | undefined): string | null {
  if (!look || isDefaultLook(look)) return null;
  return findWardrobeVariant(c, look)?.name ?? look;
}

/** Una línea por personaje: posición, vestuario, accesorios, heridas, manos y expresión. */
function characterLine(c: Character, st: CharacterState | null, imageNo: number | null, fallbackLook: string | null): string {
  const look = st?.look ?? fallbackLook;
  const variant = look && !isDefaultLook(look) ? findWardrobeVariant(c, look) : null;
  const outfit = clean(variant?.wardrobe ?? c.wardrobe);
  const parts: string[] = [];
  if (st?.position?.trim()) parts.push(`position: ${clean(st.position)}`);
  const ln = lookName(c, look);
  if (ln || outfit) parts.push(`outfit${ln ? ` "${ln}"` : ""}${outfit ? `: ${outfit}` : ""}`);
  if (st) {
    parts.push(st.accessories.length ? `accessories (keep exactly): ${st.accessories.map(clean).join("; ")}` : "no accessories");
    if (st.injuries.length) parts.push(`visible marks (same place): ${st.injuries.map(clean).join("; ")}`);
    parts.push(`left hand: ${clean(st.hands.left) || "empty"}; right hand: ${clean(st.hands.right) || "empty"}`);
    if (st.emotion?.trim()) parts.push(`expression: ${clean(st.emotion)}`);
  }
  return `- ${c.name}${imageNo ? ` (Image ${imageNo})` : ""}: ${parts.join(". ")}.`;
}

/** Plano sintético para reutilizar `collectShotReferences` con los vestuarios del estado (un look por personaje). */
function refShot(base: Shot, characters: { character: Character; look: string | null }[], propIds: string[], locationId: string | null): Shot {
  return {
    ...base,
    character_ids: characters.map((c) => c.character.id),
    wardrobe_looks: characters.map((c) => ({ character_id: c.character.id, looks: [c.look && c.look.trim() ? c.look : "default"] })),
    prop_ids: propIds,
    location_id: locationId,
    reference_image_urls: null,
  };
}

/** Objetos que nombra un estado (por alias), como ids de Prop. */
function statePropIds(graph: SeriesGraph, st: ShotState | null | undefined): string[] {
  const ids: string[] = [];
  const add = (ref: string) => {
    const p = propForRef(graph, ref);
    if (p && !ids.includes(p.id)) ids.push(p.id);
  };
  for (const p of st?.props ?? []) add(p.ref);
  for (const c of st?.characters ?? []) {
    for (const h of [c.hands.left, c.hands.right]) for (const m of h.match(/@[a-z0-9_]+/gi) ?? []) add(m);
  }
  return ids;
}

function styleBlock(graph: SeriesGraph): string {
  const style = seriesVisualStyleText(graph.series);
  if (!style) return "";
  const drawn = isPhotorealStyle(graph.series) ? "" : " It is NOT a photograph and NOT a 3D render: keep that drawn look in the whole image.";
  return `\n\nVisual style of the whole series, mandatory: ${style}${drawn}`;
}

function legend(refs: SceneRef[], first?: { label: string; note: string }): string {
  const lines = refs.map((r, i) => `Image ${i + 1 + (first ? 1 : 0)} — ${r.label}${r.note ? `: ${r.note}` : ""}`);
  if (first) lines.unshift(`Image 1 — ${first.label}: ${first.note}`);
  return lines.length ? `\n\nReference images, in order:\n${lines.join("\n")}` : "";
}

/** Ratio de la serie (ajustes de producción o el de la serie). */
export function seriesAspectRatio(graph: Pick<SeriesGraph, "series">): string {
  return graph.series.production_settings?.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16";
}

/** Lo que se encola: prompt, referencias (en orden) y payload del job de imagen. */
export interface StoryboardImageJob {
  prompt: string;
  references: { label: string; url: string }[];
  payload: Record<string, unknown>;
  warnings: string[];
}

function payloadFor(prompt: string, refUrls: string[], aspectRatio: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    prompt,
    generation_mode: refUrls.length ? "i2v" : "t2v",
    aspect_ratio: aspectRatio,
    resolution: STORYBOARD_IMAGE_MODEL.resolution,
    model: STORYBOARD_IMAGE_MODEL.model,
    vulcano_provider: STORYBOARD_IMAGE_MODEL.vulcano_provider,
    router_model: STORYBOARD_IMAGE_MODEL.router_model,
    catalog_cost: STORYBOARD_IMAGE_MODEL.catalog_cost,
    // Varias referencias → `image` como array (ver VulcanoImageProvider.submit). Sin `frame_image_url`:
    // con él solo se mandaría esa imagen.
    ...(refUrls.length ? { reference_image_urls: refUrls } : {}),
    ...extra,
  };
}

const httpsOnly = (refs: SceneRef[]) => refs.filter((r) => r.url.startsWith("https://"));

// ───────────────────────────── Maestra de escena ─────────────────────────────

const LOCATION_VS_LAYOUT =
  "The location reference gives the materials, objects, colours and look of the place. WHERE each element is (walls, window, door, furniture) is fixed by the set layout above, even if the reference shows it elsewhere.";

/**
 * Referencias de la maestra: de la localización, solo su imagen principal (una foto del lugar), no la hoja de
 * vistas ni los ángulos sueltos. Un collage de 6 vistas no le dice al modelo el tamaño ni la orientación de la
 * habitación (prueba del 26-12-2026 con el taller de Elian: con la foto única y la disposición escrita, sí).
 */
function masterLocationRefs(graph: SeriesGraph, locationId: string | null, refs: SceneRef[]): SceneRef[] {
  const loc = locationId ? graph.locations.find((l) => l.id === locationId) : null;
  const main = loc?.image_url?.startsWith("https://") ? loc.image_url : null;
  let placed = false;
  return refs.flatMap((r) => {
    if (r.kind !== "location") return [r];
    if (placed) return [];
    placed = true;
    return [main ? { ...r, url: main } : r];
  });
}

/** Prompt + referencias + payload de la imagen MAESTRA de la escena `setup.scene_id`. */
export function buildSceneMasterJob(graph: SeriesGraph, node: StoryNode, setup: SceneSetup): StoryboardImageJob {
  const warnings: string[] = [];
  const scene = scriptSceneFor(node, setup.scene_id);
  const shots = sceneShotsOf(graph, node, setup.scene_id);
  const people = sceneMasterCharacters(graph, node, setup.scene_id);
  const base = shots[0] ?? ({ id: `master-${setup.scene_id}`, node_id: node.id, order_index: 0 } as Shot);
  const locationId = setup.location_id ?? scene?.location_id ?? shots[0]?.location_id ?? node.location_id ?? null;
  const propIds = [...new Set([...shots.flatMap((s) => statePropIds(graph, s.state)), ...shots.flatMap((s) => s.prop_ids ?? [])])];
  const firstLook = (c: Character) => {
    const s = shots.find((x) => (x.character_ids ?? []).includes(c.id));
    return s ? shotLooksFor(s, c.id)[0] ?? null : null;
  };
  const looks = people.map((p) => ({ character: p.character, look: p.state?.look ?? firstLook(p.character) }));
  const refs = httpsOnly(masterLocationRefs(graph, locationId, collectShotReferences(graph, node, refShot(base, looks, propIds, locationId)))).slice(0, NANO_BANANA_3_MAX_REFERENCE_IMAGES);
  if (!locationId) warnings.push(`La escena ${setup.scene_id} no tiene localización: la maestra sale solo del texto del decorado.`);
  const imageOf = (c: Character) => {
    const i = refs.findIndex((r) => r.kind === "character" && (r.label === c.name || r.label.startsWith(`${c.name} ·`)));
    return i >= 0 ? i + 1 : null;
  };
  const env = setup.environment.filter((e) => e.item.trim());
  const lines: string[] = [
    "Storyboard MASTER image of one scene: a wide establishing view of the whole set at the START of the scene, showing where everything and everyone is. " +
      "Every shot of this scene will be framed from this image, so the set layout must be clear, complete and readable.",
  ];
  if (scene?.heading) lines.push(`Scene: ${clean(scene.heading)}${scene.time_of_day ? ` (${clean(scene.time_of_day)})` : ""}.`);
  if (setup.continues_previous_scene) lines.push("It continues the previous scene in the same place without a time jump: same light and the same state of the set.");
  if (setup.layout.trim()) {
    lines.push(`Set layout, FIXED (keep every element exactly in this position of the room): ${clean(setup.layout)}.`);
    if (locationId) lines.push(LOCATION_VS_LAYOUT);
  }
  else warnings.push(`La escena ${setup.scene_id} no tiene distribución del decorado (layout): fíjala con set_scene_setup.`);
  if (setup.lighting.trim()) lines.push(`Lighting: ${clean(setup.lighting)}.`);
  if (env.length) lines.push(`State of the set:\n${env.map((e) => `- ${clean(e.item)}: ${clean(e.state)}`).join("\n")}`);
  if (people.length) {
    lines.push(`Characters at the start of the scene (each one exactly once):\n${people.map((p) => characterLine(p.character, p.state, imageOf(p.character), looks.find((l) => l.character.id === p.character.id)?.look ?? null)).join("\n")}`);
  } else {
    lines.push("No characters in this image: only the empty set.");
  }
  const props = shots.flatMap((s) => s.state?.props ?? []).filter((p, i, all) => all.findIndex((x) => refKey(x.ref) === refKey(p.ref)) === i);
  if (props.length) {
    lines.push(`Objects:\n${props.map((p) => `- ${propForRef(graph, p.ref)?.name ?? p.ref.replace(/^@/, "")}: ${clean(p.state)}`).join("\n")}`);
  }
  if (setup.master?.notes?.trim()) lines.push(`Correction requested by the user for this version (mandatory): ${clean(setup.master.notes)}.`);
  const prompt = `${lines.join("\n\n")}${legend(refs)}${styleBlock(graph)}\n\n${NO_TEXT}`;
  const urls = refs.map((r) => r.url);
  return {
    prompt,
    references: refs.map((r) => ({ label: r.label, url: r.url })),
    payload: payloadFor(prompt, urls, seriesAspectRatio(graph), { node_id: node.id, scene_id: setup.scene_id }),
    warnings,
  };
}

// ───────────────────────────── Fotograma de plano ─────────────────────────────

/** La vista del plano al empezar, en una frase: delante, en medio, al fondo y quién a qué lado. */
export function openingViewSentence(view: NonNullable<ShotState["view"]>): string {
  const parts = [
    view.foreground?.trim() ? `in the foreground, ${clean(view.foreground)}` : null,
    view.midground?.trim() ? `in the middle, ${clean(view.midground)}` : null,
    view.background?.trim() ? `at the back, ${clean(view.background)}` : null,
  ].filter(Boolean);
  const order = (view.left_to_right ?? []).length >= 2 ? `; from left to right: ${view.left_to_right.join(", ")}` : "";
  return `${parts.join("; ")}${order}`;
}

const MASTER_NOTE =
  "the approved MASTER image of this scene. Keep its set: layout, furniture, lighting, colours and the state of every element, and the same characters with the same outfits and accessories. Only the camera changes.";

const VIEW_NOTE =
  "the set of this scene, empty, seen from this shot's camera: a panel of the location reference sheet. It IS the room: keep every wall, window, door, piece of furniture and object exactly where it is, with the same materials, colours and light. Do not move the camera to another side of the room.";

/**
 * Prompt + referencias + payload del FOTOGRAMA de un plano B/C. Parte de la vista de la hoja de su cámara
 * (`keyframeBase`, 26-12-2026: el fotograma es fiel a la hoja) o, si la cámara no sale de la hoja, edita la
 * maestra de su escena.
 */
export function buildShotKeyframeJob(graph: SeriesGraph, node: StoryNode, shot: Shot, setup: SceneSetup): StoryboardImageJob {
  const warnings: string[] = [];
  const base = keyframeBase(setup, shot);
  if (!base) throw new Error(`La escena ${setup.scene_id} no tiene de dónde sacar el fotograma (ni vista de la hoja para la cámara ${shot.state?.view?.camera ?? "?"} ni maestra).`);
  const fromView = base.source === "sheet_view";
  const masterUrl = base.url;
  const st = shot.state ?? null;
  const fromState = (st?.characters ?? [])
    .map((cs) => ({ cs, c: characterForRef(graph, cs.ref) }))
    .filter((x): x is { cs: CharacterState; c: Character } => !!x.c && x.c.kind !== "narrator");
  const people: { character: Character; state: CharacterState | null; look: string | null }[] = fromState.map((x) => ({ character: x.c, state: x.cs, look: x.cs.look }));
  // Quien entra durante el plano no está en el fotograma inicial (prueba del 26-12-2026: VOSS salía ya dentro
  // del taller y el vídeo abría la puerta detrás de él). Sin estado, salen todos los del plano, como siempre.
  const entering = enteringCharacters(graph, shot);
  for (const cid of shot.character_ids ?? []) {
    const c = graph.characters.find((x) => x.id === cid);
    if (c && c.kind !== "narrator" && !people.some((p) => p.character.id === c.id) && !entering.some((e) => e.id === c.id)) people.push({ character: c, state: null, look: shotLooksFor(shot, c.id)[0] ?? null });
  }
  for (const cs of st?.characters ?? []) if (!characterForRef(graph, cs.ref)) warnings.push(`Plano ${shot.order_index + 1}: ${cs.ref} no es ningún personaje de la serie.`);
  const propIds = [...new Set([...statePropIds(graph, st), ...(shot.prop_ids ?? [])])];
  // Sin localización: ya está en la maestra (y una segunda vista del lugar compite con ella).
  const refs = httpsOnly(collectShotReferences(graph, node, refShot(shot, people, propIds, null)))
    .filter((r) => r.kind !== "location")
    .slice(0, NANO_BANANA_3_MAX_REFERENCE_IMAGES - 1);
  const imageOf = (c: Character) => {
    const i = refs.findIndex((r) => r.kind === "character" && (r.label === c.name || r.label.startsWith(`${c.name} ·`)));
    return i >= 0 ? i + 2 : null;
  };
  // Lo que se ve al EMPEZAR: el fotograma pedido o, con estado, la vista del plano (la descripción cuenta la
  // acción entera, «se abre la puerta y entra @voss», y el modelo de imagen la dibuja ya ocurrida).
  const what = clean(shot.frame_prompt ?? (st?.view ? openingViewSentence(st.view) : frameVisualPrompt(shot.description ?? "")));
  const lines: string[] = [
    fromView
      ? "Turn Image 1, the empty set seen from this shot's camera, into the OPENING frame of one shot of the storyboard: keep the room exactly as in Image 1 " +
        "(every wall, window, door and piece of furniture in the same place) and place the characters in it. Reframe it to the vertical frame of the shot " +
        "from the same camera position and direction (closer or wider as the shot type says), without inventing or removing parts of the room."
      : "Edit Image 1, the master image of this scene, into the OPENING frame of one shot of the storyboard. " +
        "Same set, same lighting, same characters with the same outfits and accessories: only the camera position and framing change.",
  ];
  const framing = framingSentence(parseFraming(shot.shot_type)) ?? (shot.shot_type ? clean(shot.shot_type) : null);
  lines.push(`Shot ${shot.order_index + 1}${framing ? `, framing: ${framing}` : ""}.${shot.camera_motion ? ` The camera then moves (${clean(shot.camera_motion)}): show the frame BEFORE the move.` : ""}`);
  if (what) lines.push(`What we see at the start of the shot: ${what}.`);
  if (!fromView && setup.layout.trim()) lines.push(`The set layout does not move; from this angle it is still: ${clean(setup.layout)}.`);
  if (fromView && setup.lighting.trim()) lines.push(`Light of the scene: ${clean(setup.lighting)}.`);
  if (people.length) {
    lines.push(`In frame at the start of the shot:\n${people.map((p) => characterLine(p.character, p.state, imageOf(p.character), p.look)).join("\n")}`);
  } else {
    lines.push("No characters in frame.");
  }
  if (entering.length) {
    lines.push(
      `NOT in frame yet: ${entering.map((c) => c.name).join(", ")}. They come in later in the shot: ` +
        "do not draw them anywhere in the image, not even small, in the background or in a doorway.",
    );
  }
  if (st?.props?.length) lines.push(`Objects:\n${st.props.map((p) => `- ${propForRef(graph, p.ref)?.name ?? p.ref.replace(/^@/, "")}: ${clean(p.state)}`).join("\n")}`);
  if (st?.environment?.length) lines.push(`Changes to the set compared with the master:\n${st.environment.map((e) => `- ${clean(e.item)}: ${clean(e.state)}`).join("\n")}`);
  if (st?.allowed_changes?.length) lines.push(`This is the frame BEFORE the action: these have NOT happened yet: ${st.allowed_changes.map(clean).join("; ")}.`);
  if (shot.keyframe?.notes?.trim()) lines.push(`Correction for this version (mandatory): ${clean(shot.keyframe.notes)}.`);
  const prompt = `${lines.join("\n\n")}${legend(refs, fromView ? { label: "set from this camera", note: VIEW_NOTE } : { label: "scene master", note: MASTER_NOTE })}${styleBlock(graph)}\n\n${NO_TEXT}`;
  const urls = [masterUrl, ...refs.map((r) => r.url).filter((u) => u !== masterUrl)];
  return {
    prompt,
    references: [{ label: fromView ? `Vista ${shot.state?.view?.camera ?? ""} de la hoja` : "Maestra de la escena", url: masterUrl }, ...refs.map((r) => ({ label: r.label, url: r.url }))],
    payload: payloadFor(prompt, urls, seriesAspectRatio(graph), { node_id: node.id, scene_id: setup.scene_id, master_url: masterUrl, keyframe_base: base.source }),
    warnings,
  };
}
