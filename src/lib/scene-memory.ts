/**
 * MEMORIA DE LA ESCENA (rama v5_memoria, 27-12-2026).
 *
 * Origen: en la prueba de consistencia de E1 S3 el guante cambiaba de mano entre clips. Cada fotograma se
 * hacía por separado y nada los comparaba: el del plano 2 lo puso en la otra mano y el vídeo lo siguió. El
 * método acordado con el usuario:
 * - CONTINUIDAD (mismo encuadre, la acción sigue): el plano arranca en el último fotograma del anterior.
 * - CORTE (o primer plano de la escena): NO se usa el último fotograma. El fotograma de partida se compone
 *   desde la memoria de la escena (plató, disposición, eje, vestuario, objetos y en qué mano por POSICIÓN EN
 *   PANTALLA, posiciones) y va al vídeo como primer fotograma. La memoria pasa al plano 2, luego al 3…
 * Probado a mano con Muse (3 planos, ~1,64 $): el guante no cambia de mano y el decorado no se mueve.
 *
 * Solo funciones puras (sin repo ni red) para que las usen el planificador de fotogramas (`production.ts`),
 * el compilador (`r2v/compiler.ts`) y el envío (`jobs/submit.ts`) sin ciclos de importación.
 */
import type {
  Character, SceneCharacterState, SceneFacing, SceneMemory, SceneMemoryCharacter, SceneMemoryProp, SceneObjectState,
  SceneStateChange, SeriesGraph, Shot,
} from "@/lib/types";

type GraphLike = Pick<SeriesGraph, "nodes" | "shots" | "characters" | "locations" | "props">;

/**
 * Altura de un personaje en metros, leída de su ficha (`build`, si no `description`): «About 1.80 m»,
 * «2.1 m tall», «a 2.4-meter-tall…», «70 cm», «1,65 metros». null si no la dice.
 */
export function characterHeightM(c: Pick<Character, "build" | "description">): number | null {
  for (const text of [c.build, c.description]) {
    const m = (text ?? "").match(/(\d+(?:[.,]\d+)?)\s*-?\s*(cm|centímetros|m|metros?|meters?|metres?)\b/i);
    if (!m) continue;
    const n = Number(m[1].replace(",", "."));
    const h = /^c/i.test(m[2]) ? n / 100 : n;
    if (h >= 0.1 && h <= 10) return Math.round(h * 100) / 100;
  }
  return null;
}

/** «Heights: O-17 2.1 m, Elian 1.8 m; keep these proportions…» con dos o más alturas conocidas; si no, null. */
export function heightsSentence(onScreen: Character[]): string | null {
  const known = onScreen
    .map((c) => ({ c, h: characterHeightM(c) }))
    .filter((x): x is { c: Character; h: number } => x.h != null)
    .sort((a, b) => b.h - a.h);
  if (known.length < 2) return null;
  const fmt = (h: number) => (h < 1 ? `${Math.round(h * 100)} cm` : `${h.toFixed(h * 10 === Math.round(h * 10) ? 1 : 2)} m`);
  return `Heights: ${known.map((x) => `${x.c.name} ${fmt(x.h)}`).join(", ")}; keep these proportions.`;
}

const norm = (a: string | null | undefined) => (a ?? "").trim().replace(/^@/, "").toLowerCase();

/** `@alias` → nombre (personaje, localización u objeto) en un texto libre. */
export function aliasesToNames(text: string, graph: Pick<SeriesGraph, "characters" | "locations" | "props">): string {
  return text.replace(/@([a-z][a-z0-9_]*)/gi, (_full, raw: string) => {
    const a = raw.toLowerCase();
    const hit =
      graph.characters.find((c) => c.alias?.toLowerCase() === a) ??
      graph.locations.find((l) => l.alias?.toLowerCase() === a) ??
      graph.props.find((p) => p.alias?.toLowerCase() === a);
    return hit ? hit.name : raw;
  });
}

/** Frase terminada en punto (sin duplicarlo). */
export function sentence(text: string): string {
  const raw = text.trim();
  const t = raw ? raw[0].toUpperCase() + raw.slice(1) : raw;
  return !t ? "" : /[.!?…]$/.test(t) ? t : `${t}.`;
}

/**
 * Memoria que rige el plano: la de su escena (`node.scene_memories` por `scene_id`). Solo plano a plano: una
 * escena montada (clip_kind "scene") lleva varios planos dentro de una generación y no compone fotogramas.
 */
export function sceneMemoryFor(graph: Pick<SeriesGraph, "nodes">, shot: Pick<Shot, "node_id" | "scene_id" | "clip_kind">): SceneMemory | null {
  if (!shot.scene_id) return null;
  const node = graph.nodes.find((n) => n.id === shot.node_id);
  return node?.scene_memories?.find((m) => m.scene_id === shot.scene_id) ?? null;
}

/** Planos de la misma escena (mismo nodo y `scene_id`), en orden. */
export function sceneShotsOf(graph: Pick<SeriesGraph, "shots">, shot: Pick<Shot, "node_id" | "scene_id">): Shot[] {
  return graph.shots
    .filter((s) => s.node_id === shot.node_id && !!shot.scene_id && s.scene_id === shot.scene_id)
    .sort((a, b) => a.order_index - b.order_index);
}

export function previousShotInScene(graph: Pick<SeriesGraph, "shots">, shot: Pick<Shot, "id" | "node_id" | "scene_id" | "order_index">): Shot | null {
  const before = sceneShotsOf(graph, shot).filter((s) => s.order_index < shot.order_index);
  return before.length ? before[before.length - 1] : null;
}

/**
 * ¿El plano compone su fotograma de partida desde la memoria? Sí en el primer plano de la escena y en cada
 * corte; no en una continuidad (arranca en el último fotograma del anterior) ni en Start & end frame.
 */
export function composesFromMemory(graph: Pick<SeriesGraph, "nodes" | "shots">, shot: Shot): boolean {
  // Un clip con cortes dentro (clip_kind "scene") no compone fotograma: en un corte va con el plató, las
  // fichas y el bloque de estado; en una continuidad, con el último fotograma real del anterior (28-12-2026).
  if (shot.generation_mode === "first_last" || shot.clip_kind === "scene") return false;
  if (!sceneMemoryFor(graph, shot)) return false;
  const prev = previousShotInScene(graph, shot);
  return !prev || (shot.transition ?? "continue") !== "continue";
}

/** La entrada de la memoria de un personaje (por su @alias). */
export function memoryCharacter(mem: SceneMemory, c: Pick<Character, "alias" | "name">): SceneMemoryCharacter | null {
  return mem.characters.find((m) => norm(m.ref) === norm(c.alias) || norm(m.ref) === norm(c.name)) ?? null;
}

/** Personajes en cuadro de un plano con memoria: los fijados en el plano (`character_ids`), sin narradores. */
export function memoryOnScreen(graph: Pick<SeriesGraph, "characters">, shot: Pick<Shot, "character_ids">): Character[] {
  const ids = new Set(shot.character_ids ?? []);
  return graph.characters.filter((c) => ids.has(c.id) && c.kind !== "narrator");
}

/** Objetos de la memoria que llevan los personajes en cuadro (con su dueño). */
export function memoryPropsOnScreen(mem: SceneMemory, onScreen: Character[]): { owner: Character; prop: SceneMemoryProp }[] {
  const out: { owner: Character; prop: SceneMemoryProp }[] = [];
  for (const c of onScreen) for (const p of memoryCharacter(mem, c)?.props ?? []) out.push({ owner: c, prop: p });
  return out;
}

/** Alias (sin @, en minúsculas) de los objetos con hoja de la memoria que salen en el plano. */
export function memoryPropAliases(graph: GraphLike, mem: SceneMemory, shot: Pick<Shot, "character_ids">): string[] {
  const aliases: string[] = [];
  for (const { prop } of memoryPropsOnScreen(mem, memoryOnScreen(graph, shot))) {
    const a = norm(prop.ref);
    if (a && graph.props.some((p) => p.alias?.toLowerCase() === a) && !aliases.includes(a)) aliases.push(a);
  }
  return aliases;
}

/**
 * Estado al PRIMER instante del plano (en inglés, con nombres): su «así empieza» si lo tiene; si no, el «así
 * termina» del plano anterior de la escena; en el primero, las posiciones de inicio de la memoria y el ambiente.
 */
export function memoryStartText(graph: GraphLike, shot: Shot, mem: SceneMemory): string {
  if (shot.start_context?.trim()) return sentence(aliasesToNames(shot.start_context, graph));
  const prev = previousShotInScene(graph, shot);
  if (prev?.last_frame_context?.trim()) return sentence(aliasesToNames(prev.last_frame_context, graph));
  const parts: string[] = [];
  for (const m of mem.characters) {
    if (!m.start?.trim()) continue;
    const c = graph.characters.find((x) => norm(x.alias) === norm(m.ref) || norm(x.name) === norm(m.ref));
    parts.push(sentence(`${c?.name ?? m.ref.replace(/^@/, "")}: ${aliasesToNames(m.start, graph)}`));
  }
  if (mem.start_ambience?.trim()) parts.push(sentence(aliasesToNames(mem.start_ambience, graph)));
  return parts.join(" ");
}

/** Línea del decorado: «{tag} is {sitio}: … Fixed layout: … Light: …». */
export function memorySetLine(tag: string, placeName: string, mem: SceneMemory, graph: GraphLike, forFrame: boolean): string {
  const layout = sentence(aliasesToNames(mem.layout, graph));
  const light = mem.light?.trim() ? ` Light: ${sentence(aliasesToNames(mem.light, graph))}` : "";
  return forFrame
    ? `${tag} is ${placeName}: ${layout}${light} Use only what fits this framing; nothing added.`
    : `${tag} is ${placeName}: the same place, layout and materials. Fixed layout: ${layout}${light}`;
}

/**
 * La hoja es sagrada (decisión del usuario, 29-12-2026): con hoja adjunta, el aspecto físico (cara, pelo,
 * cuerpo, ropa, colores, detalles) sale SOLO de la imagen; el texto nunca lo redescribe (el resumen de la
 * memoria de VOSS quitó su insignia, no decía dónde va la capa y añadió costuras doradas que Muse exageró).
 * El texto solo dice la acción, el encuadre, las posiciones, qué hay en cada mano y cómo se llevan los
 * accesorios (en qué lado, encendido, quitado).
 */
export const SHEET_APPEARANCE = "take the whole appearance from this sheet: face, hair, body, outfit, colours and every detail exactly as drawn";
export const PROP_SHEET_APPEARANCE = "its shape, size, colours and materials exactly as in this sheet";

/** Trozos del vestuario que dicen en qué LADO va algo («worn copper LEFT shoulder plate»): eso es colocación, no aspecto. */
function sidedWardrobeBits(text: string): string[] {
  return text.split(/[;,]/).map((s) => s.trim()).filter((s) => s && /\b(left|right)\b/i.test(s));
}

/**
 * Línea de un personaje. Con hoja (`tag`): «el aspecto, de la hoja» + solo la colocación (lado de un
 * accesorio) y el estado visible de la escena («visor glows AMBER», «goggles pushed up on the forehead»).
 * Sin hoja (no hay imagen que mirar): el vestuario y el estado de la memoria como texto.
 */
export function memoryCharacterLine(tag: string | null, c: Character, mem: SceneMemory, graph: GraphLike, look?: string | null): string {
  const m = memoryCharacter(mem, c);
  const state = m?.state?.trim() ? aliasesToNames(m.state, graph).replace(/\.+$/, "") : null;
  if (tag) {
    const altLook = !!look && look.toLowerCase() !== "default";
    const outfit = altLook ? ` in the ${look} outfit` : "";
    // El `wardrobe` de la memoria es el de siempre: con otro vestuario (la armadura) sus lados no aplican.
    const sided = altLook ? [] : sidedWardrobeBits(m?.wardrobe ?? "").map((b) => aliasesToNames(b, graph).replace(/\.+$/, ""));
    const placement = [...sided, ...(state ? [state] : [])];
    return `${tag} is ${c.name}${outfit}: ${SHEET_APPEARANCE}.${placement.length ? ` How it is worn now: ${placement.join("; ")}.` : ""}`;
  }
  const bits = [m?.wardrobe?.trim() ? aliasesToNames(m.wardrobe, graph) : null, state].filter(Boolean);
  return bits.length ? `${c.name}: the same face, hair and build; ${bits.join("; ").replace(/\.+$/, "")}.` : `${c.name}: the same face, hair, build and outfit.`;
}

/** Línea de un objeto de la memoria: con hoja, su aspecto de la hoja; sin hoja, su descripción. Y en qué mano va. */
export function memoryPropLine(tag: string | null, owner: Character, prop: SceneMemoryProp, graph: GraphLike): string {
  const desc = tag
    ? `: ${PROP_SHEET_APPEARANCE}`
    : prop.description?.trim() ? `: ${aliasesToNames(prop.description, graph).replace(/\.+$/, "")}` : ": the same shape, size, colours and materials";
  const head = tag ? `${tag} is ${owner.name}'s ${prop.name}` : `${owner.name}'s ${prop.name}`;
  return `${head}${desc}. ${sentence(aliasesToNames(prop.how, graph))}`;
}

/**
 * Profundidad del decorado (02-01-2027): con la cámara delante del piloto, Muse y HappyWan ponían el panel de
 * instrumentos DETRÁS de Jack en los planos de lado o de tres cuartos (la hoja de la cabina es el panel visto
 * desde el asiento). Lo que el decorado pone delante de alguien no se cuela a su espalda.
 */
export const AXIS_DEPTH_RULE =
  "Whatever the set places in front of a person stays in front of them (between them and the camera, or out of frame), never behind them or beside their head.";

/** Eje de cámara de la escena (la memoria manda sobre el `axis` del plano), con la regla de profundidad. */
export function memoryAxis(mem: SceneMemory, graph: GraphLike): string {
  return `${sentence(aliasesToNames(mem.camera_axis, graph))} ${AXIS_DEPTH_RULE}`;
}

/** Encuadre del plano (en inglés): `shot_type`; sin él, null (el llamante decide). */
export function memoryFraming(shot: Pick<Shot, "shot_type">, graph: GraphLike): string | null {
  return shot.shot_type?.trim() ? sentence(aliasesToNames(shot.shot_type, graph)) : null;
}

/**
 * Plano anterior de la escena con el MISMO encuadre (mismo `shot_type`) y fotograma de partida: su imagen
 * viaja como referencia solo de encuadre (misma cámara, mismo cuarto), nunca de poses. El plano 3 de la prueba
 * («wide shot, the same framing as shot 1») salió a la primera con el fotograma del plano 1 como referencia.
 */
export function sameFramingShot(graph: Pick<SeriesGraph, "shots">, shot: Shot): Shot | null {
  const key = (s: Pick<Shot, "shot_type">) => (s.shot_type ?? "").trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).slice(0, 3).join(" ");
  const k = key(shot);
  if (!k) return null;
  const before = sceneShotsOf(graph, shot).filter((s) => s.order_index < shot.order_index && key(s) === k);
  return before.length ? before[before.length - 1] : null;
}

export function sameFramingFrame(graph: Pick<SeriesGraph, "shots">, shot: Shot): string | null {
  return sameFramingShot(graph, shot)?.start_frame_url ?? null;
}

/** Problemas de una memoria contra el inventario (alias que no existen, objetos sin hoja). */
export function sceneMemoryIssues(mem: SceneMemory, graph: Pick<SeriesGraph, "characters" | "props">): string[] {
  const issues: string[] = [];
  for (const m of mem.characters) {
    const c = graph.characters.find((x) => norm(x.alias) === norm(m.ref) || norm(x.name) === norm(m.ref));
    if (!c) issues.push(`Personaje «${m.ref}» no existe en el inventario (usa su @alias).`);
    for (const p of m.props ?? []) {
      if (!p.ref) continue;
      const prop = graph.props.find((x) => norm(x.alias) === norm(p.ref));
      if (!prop) issues.push(`Objeto «${p.ref}» de ${m.ref} no existe en el inventario.`);
      else if (!prop.sheet_url && !prop.image_url) issues.push(`Objeto «${p.ref}» sin imagen ni hoja: solo viaja el texto.`);
      // Solo si dice un lado («right hand») sin su posición en pantalla; «with both arms» no tiene lado.
      if (/\b(left|right|izquierd[ao]|derech[ao])\b/i.test(p.how) && !/\bframe\b|\bscreen\b|\bcuadro\b|\bpantalla\b/i.test(p.how)) {
        issues.push(`«${p.name}» de ${m.ref}: di la mano por su POSICIÓN EN PANTALLA («… on the LEFT side of the frame»), no solo «derecha/izquierda» del personaje.`);
      }
    }
  }
  if (!mem.layout?.trim()) issues.push("Falta la disposición del decorado (layout).");
  if (!mem.camera_axis?.trim()) issues.push("Falta el eje de cámara (camera_axis).");
  return issues;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// ESTADO DE ESCENA (rama v5_memoria, 28-12-2026). Petición del usuario: «cada clip debe tener el contexto de todo:
// si el personaje está sentado a la izquierda de la mesa y el siguiente clip es un corte, el modelo debe saberlo;
// haz un bloque en el prompt y luego indica la acción». El estado al empezar un clip = el inicial de la memoria +
// los cambios (`state_after`) de los clips anteriores de la escena. El código lo escribe siempre (no depende de que
// el planificador se acuerde) y traduce cada mano al lado del cuadro según hacia dónde mira el personaje.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const CHAR_FIELDS = ["in_scene", "place", "posture", "facing", "looks_at", "right_hand", "left_hand", "look"] as const;
const said = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && !v.trim());

/** Suma un cambio a un estado: por personaje (`ref`) y por objeto (`name`), lo que dice el cambio manda. */
export function mergeSceneState(base: SceneStateChange | null | undefined, change: SceneStateChange | null | undefined): SceneStateChange {
  const chars = new Map<string, SceneCharacterState>();
  // El gesto a medias (`moving`) es de UN instante: solo sobrevive el del cambio que se suma ahora.
  for (const c of base?.characters ?? []) {
    const { moving: _moving, ...rest } = c;
    void _moving;
    chars.set(norm(c.ref), { ...rest });
  }
  for (const c of change?.characters ?? []) {
    const key = norm(c.ref);
    if (!key) continue;
    const next: SceneCharacterState = { ...(chars.get(key) ?? { ref: c.ref }) };
    for (const f of CHAR_FIELDS) if (said(c[f])) (next as unknown as Record<string, unknown>)[f] = c[f];
    if (said(c.moving)) next.moving = c.moving;
    chars.set(key, next);
  }
  const objects = new Map<string, SceneObjectState>();
  for (const o of [...(base?.objects ?? []), ...(change?.objects ?? [])]) if (o?.name?.trim() && o.where?.trim()) objects.set(o.name.trim().toLowerCase(), o);
  return {
    characters: [...chars.values()],
    objects: [...objects.values()],
    light: change?.light?.trim() || base?.light?.trim() || null,
  };
}

const hasState = (s: SceneStateChange | null | undefined) => !!s && ((s.characters?.length ?? 0) > 0 || (s.objects?.length ?? 0) > 0 || !!s.light?.trim());

type StateGraph = Pick<SeriesGraph, "nodes" | "shots">;
const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toLowerCase().replace(/[.\s]+$/, "") === (b ?? "").trim().toLowerCase().replace(/[.\s]+$/, "");

const LIGHT_STOP = new Set(["the", "and", "with", "from", "into", "through", "outside", "inside", "canopy", "whole", "light", "lit", "of", "a", "an", "on", "in", "at", "its"]);
const lightWords = (t: string) => new Set(t.toLowerCase().split(/[^a-záéíóúñü]+/).filter((w) => w.length > 2 && !LIGHT_STOP.has(w)));
/**
 * Misma luz dicha con otras palabras («clear blue midday sky, clean sunlight» y «clear blue midday sky outside
 * the canopy, clean sunlight»): casi todas las palabras de una están en la otra. Así no se anuncia un cambio de luz
 * que no existe (31-12-2026).
 */
export function sameLight(a: string | null | undefined, b: string | null | undefined): boolean {
  if (sameText(a, b)) return true;
  const wa = lightWords(a ?? ""), wb = lightWords(b ?? "");
  if (!wa.size || !wb.size) return false;
  const [small, big] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  return [...small].filter((w) => big.has(w)).length >= 0.8 * small.size;
}

/**
 * Último clip del episodio ANTES de la escena de `shot`, en el MISMO lugar y con memoria (31-12-2026). Mira
 * hacia atrás saltando los planos de otros sitios (un exterior intercalado, un flashback): la cabina sigue
 * como se dejó. null si la escena es la primera en ese sitio o su memoria dice `fresh_start` (salto de tiempo).
 */
export function previousShotSameLocation(graph: StateGraph, shot: Shot): Shot | null {
  const mem = sceneMemoryFor(graph, shot);
  if (!mem || mem.fresh_start) return null;
  const node = graph.nodes.find((n) => n.id === shot.node_id);
  const loc = (s: Shot) => s.location_id ?? node?.location_id ?? null;
  const first = sceneShotsOf(graph, shot)[0] ?? shot;
  const where = loc(first);
  if (!where) return null;
  const siblings = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
  for (let k = siblings.findIndex((s) => s.id === first.id) - 1; k >= 0; k--) {
    const s = siblings[k];
    if (s.scene_id === first.scene_id) continue;
    if (loc(s) === where) return sceneMemoryFor(graph, s) ? s : null;
  }
  return null;
}

/**
 * Cómo acabó el sitio antes de esta escena (estado al terminar el clip de `previousShotSameLocation`), con solo
 * los personajes de esta escena. Con él la escena NO arranca de cero: el primer clip parte de ahí.
 */
function inheritedStart(graph: StateGraph, shot: Shot, mem: SceneMemory): SceneStateChange | null {
  const prev = previousShotSameLocation(graph, shot);
  if (!prev) return null;
  const end = sceneStateAfter(graph, prev) ?? { characters: [], objects: [], light: null };
  const keep = new Set([...mem.characters.map((m) => norm(m.ref)), ...(mem.start_state?.characters ?? []).map((c) => norm(c.ref))]);
  // La luz del sitio al acabar: la del estado si algún clip la cambió; si no, la de la memoria de esa escena.
  const light = end.light?.trim() || sceneMemoryFor(graph, prev)?.light?.trim() || null;
  return { characters: (end.characters ?? []).filter((c) => keep.has(norm(c.ref))), objects: end.objects ?? [], light };
}

/**
 * Cambio de luz al entrar en la escena: el sitio venía con una luz (la del final del clip anterior en el mismo
 * lugar) y la escena tiene otra. El primer clip de la escena EMPIEZA con la de antes y el cambio ocurre dentro
 * del clip (la luz verde se vuelve blanca), en vez de abrir ya con la nueva. null si no hay cambio.
 */
export function sceneLightChange(graph: StateGraph, shot: Shot): { from: string; to: string } | null {
  const mem = sceneMemoryFor(graph, shot);
  if (!mem?.light?.trim()) return null;
  const first = sceneShotsOf(graph, shot)[0];
  if (!first || first.id !== shot.id) return null;
  const from = inheritedStart(graph, shot, mem)?.light?.trim();
  if (!from || sameLight(from, mem.light) || sameLight(from, shot.state_after?.light)) return null;
  return { from, to: shot.state_after?.light?.trim() || mem.light.trim() };
}

/** Estado de la escena al EMPEZAR el clip (null si la escena no tiene estado). */
export function sceneStateAt(graph: StateGraph, shot: Shot): SceneStateChange | null {
  const mem = sceneMemoryFor(graph, shot);
  if (!mem) return null;
  const scene = sceneShotsOf(graph, shot);
  const before = scene.filter((s) => s.order_index < shot.order_index);
  let state = mergeSceneState(null, mem.start_state);
  // La continuidad manda: lo que dejó el clip anterior en este sitio pisa el inicio escrito de la escena.
  const inherited = inheritedStart(graph, scene[0] ?? shot, mem);
  if (inherited) state = mergeSceneState(state, inherited);
  for (const s of before) {
    state = mergeSceneState(state, s.state_after);
    const change = s.id === scene[0]?.id ? sceneLightChange(graph, s) : null;
    if (change && !s.state_after?.light?.trim()) state = { ...state, light: change.to };
  }
  return hasState(state) ? state : null;
}

/** Estado al TERMINAR el clip (el de inicio + sus cambios). */
export function sceneStateAfter(graph: StateGraph, shot: Shot): SceneStateChange | null {
  const at = sceneStateAt(graph, shot);
  let after = mergeSceneState(at, shot.state_after);
  const change = sceneLightChange(graph, shot);
  if (change && !shot.state_after?.light?.trim()) after = { ...after, light: change.to };
  return hasState(after) ? after : null;
}

// Solo el CUERPO: «faces the camera» hacía que Elian hablara mirando al objetivo en plena conversación (28-12-2026).
const FACING_TEXT: Record<SceneFacing, string> = {
  camera: "body turned toward the camera",
  away: "back to the camera",
  frame_left: "body turned toward the LEFT of the frame",
  frame_right: "body turned toward the RIGHT of the frame",
};

/** Nadie mira al objetivo: cada uno mira a quien le habla o a la acción. Va siempre en el bloque de estado. */
export const GAZE_RULE_LINE =
  "Eyes: nobody ever looks into the camera lens. In a conversation each person looks at the one they talk to or listen to, also in a close-up (eyes off-lens, toward that person off frame).";

/** Dónde queda en el cuadro la mano (la del personaje) según hacia dónde mira. */
export function handSideNow(hand: "right" | "left", facing: SceneFacing | null | undefined): string | null {
  const near = "the near hand, closest to the camera";
  const far = "the far hand, away from the camera";
  switch (facing) {
    case "camera": return hand === "right" ? "on the LEFT side of the frame" : "on the RIGHT side of the frame";
    case "away": return hand === "right" ? "on the RIGHT side of the frame" : "on the LEFT side of the frame";
    case "frame_left": return hand === "right" ? far : near;
    case "frame_right": return hand === "right" ? near : far;
    default: return null;
  }
}

/** La regla para cualquier ángulo (en un clip con cortes el personaje se ve de frente, girado…): una vez por bloque. */
export const HAND_RULE_LINE =
  "Left and right: a person's RIGHT side (hand, arm, shoulder) is on the LEFT side of the frame when they face the camera, the far side when they turn toward the left of the frame and the near side when they turn toward the right; the LEFT side is the opposite. Each hand keeps what it holds or wears, and each shoulder its armour, in every shot.";
const plainHand = (t: string) => /^(bare|empty|free)\b/i.test(t.trim());

function characterFor(graph: Pick<SeriesGraph, "characters">, ref: string): Character | null {
  return graph.characters.find((x) => norm(x.alias) === norm(ref) || norm(x.name) === norm(ref)) ?? null;
}

/** Línea de un personaje en el estado: sitio, postura, mirada, aspecto y cada mano con su lado del cuadro. */
export function sceneCharacterStateLine(graph: GraphLike, c: SceneCharacterState, full: boolean): string {
  const name = characterFor(graph, c.ref)?.name ?? c.ref.replace(/^@/, "");
  if (c.in_scene === false) return full ? `${name}: not in the room.` : `${name} is no longer in the room.`;
  const where = [c.posture, c.place].filter((x): x is string => said(x)).map((x) => aliasesToNames(x.trim().replace(/\.+$/, ""), graph));
  const bits: string[] = [];
  if (where.length) bits.push(where.join(", "));
  if (c.facing) bits.push(FACING_TEXT[c.facing]);
  if (said(c.looks_at)) bits.push(`eyes on ${aliasesToNames(c.looks_at!.trim().replace(/\.+$/, ""), graph)}`);
  if (said(c.look)) bits.push(aliasesToNames(c.look!.trim().replace(/\.+$/, ""), graph));
  let out = `${name}: ${bits.join("; ") || "in the room"}.`;
  for (const hand of ["right", "left"] as const) {
    const what = hand === "right" ? c.right_hand : c.left_hand;
    if (!said(what)) continue;
    const label = hand === "right" ? "RIGHT hand" : "LEFT hand";
    const text = aliasesToNames(what!.trim().replace(/\.+$/, ""), graph);
    if (plainHand(text)) { out += ` ${label}: ${text}.`; continue; }
    const now = handSideNow(hand, c.facing);
    out += ` ${label}${now ? ` (now ${now})` : ""}: ${text}.`;
  }
  if (said(c.moving)) {
    const what = aliasesToNames(c.moving!.trim().replace(/\.+$/, ""), graph);
    out += full
      ? ` Already in motion at the first frame: ${what}; it carries on from that point, never restarted.`
      : ` Still in motion at the last frame: ${what}.`;
  }
  return out;
}

/**
 * El bloque «SCENE STATE AT THE START»: el decorado fijo y el eje, cada personaje del sitio (también el que no
 * sale en cuadro: Bibo escondido tras el banco sigue ahí), los objetos que se mueven y la luz.
 */
export function sceneStateStartBlock(graph: GraphLike, mem: SceneMemory, state: SceneStateChange, lightChange?: { from: string; to: string } | null): string {
  const lines = [
    "SCENE STATE AT THE START (the same moment for every camera angle of this clip; keep all of it exactly unless the action below changes it):",
    `Set (fixed, never changes): ${sentence(aliasesToNames(mem.layout, graph))}`,
    `Camera axis: ${memoryAxis(mem, graph)}`,
  ];
  for (const c of state.characters ?? []) lines.push(sceneCharacterStateLine(graph, c, true));
  const handItems = (state.characters ?? []).some((c) => c.in_scene !== false && [c.right_hand, c.left_hand].some((h) => said(h) && !plainHand(String(h))));
  // También si el vestuario tiene lado («copper LEFT shoulder plate»): sin la regla, girado sale en el otro hombro.
  const sidedWardrobe = mem.characters.some((m) => /\b(left|right)\b/i.test(m.wardrobe ?? ""));
  if (handItems || sidedWardrobe) lines.push(HAND_RULE_LINE);
  lines.push(GAZE_RULE_LINE);
  const objs = (state.objects ?? []).map((o) => `${aliasesToNames(o.name, graph)}: ${aliasesToNames(o.where.trim().replace(/\.+$/, ""), graph)}`);
  if (objs.length) lines.push(`Objects: ${objs.join("; ")}.`);
  if (lightChange) {
    lines.push(
      `Light at the first frame: ${aliasesToNames(lightChange.from.trim().replace(/\.+$/, ""), graph)} (exactly as the previous shot ended). ` +
        `During this clip it gradually turns into: ${aliasesToNames(lightChange.to.trim().replace(/\.+$/, ""), graph)}.`,
    );
    return lines.join("\n");
  }
  const light = state.light?.trim() || mem.light?.trim();
  if (light) lines.push(`Light: ${sentence(aliasesToNames(light, graph))}`);
  return lines.join("\n");
}

/** «AT THE END»: solo lo que cambia en el clip (sus `state_after`), con las manos traducidas igual. */
export function sceneStateEndLines(graph: GraphLike, before: SceneStateChange | null, rawChange: SceneStateChange | null | undefined, lightChange?: { from: string; to: string } | null): string[] {
  // Con cambio de luz al entrar en la escena, el final lleva la luz nueva aunque el clip no la escriba.
  const change = lightChange && !rawChange?.light?.trim() ? { ...(rawChange ?? {}), light: lightChange.to } : rawChange;
  if (!hasState(change ?? null)) return [];
  const merged = mergeSceneState(before, change);
  const out: string[] = [];
  for (const c of change?.characters ?? []) {
    const full = merged.characters?.find((m) => norm(m.ref) === norm(c.ref));
    if (!full) continue;
    // Las manos y la mirada del final con el estado completo (la mano depende de hacia dónde mira).
    // Solo lo que cambia; la mirada de antes solo sirve para saber de qué lado queda cada mano.
    const shown: SceneCharacterState = { ref: c.ref, in_scene: c.in_scene, place: c.place, posture: c.posture, look: c.look, facing: c.facing, looks_at: c.looks_at, moving: c.moving };
    if (said(c.right_hand) || (said(c.facing) && said(full.right_hand))) shown.right_hand = full.right_hand;
    if (said(c.left_hand) || (said(c.facing) && said(full.left_hand))) shown.left_hand = full.left_hand;
    out.push(sceneCharacterStateLine(graph, shown, false));
  }
  const objs = (change?.objects ?? []).filter((o) => o.name?.trim() && o.where?.trim()).map((o) => `${aliasesToNames(o.name, graph)}: ${aliasesToNames(o.where.trim().replace(/\.+$/, ""), graph)}`);
  if (objs.length) out.push(`Objects: ${objs.join("; ")}.`);
  if (change?.light?.trim()) out.push(`Light: ${sentence(aliasesToNames(change.light, graph))}`);
  return out;
}

/** Problemas del estado contra el inventario (alias que no existen, mirada inválida). */
export function sceneStateIssues(state: SceneStateChange | null | undefined, graph: Pick<SeriesGraph, "characters">, where: string): string[] {
  const issues: string[] = [];
  for (const c of state?.characters ?? []) {
    if (!characterFor(graph, c.ref)) issues.push(`${where}: el personaje «${c.ref}» no existe en el inventario (usa su @alias).`);
    if (c.facing && !(c.facing in FACING_TEXT)) issues.push(`${where}: «facing» de ${c.ref} debe ser camera, away, frame_left o frame_right.`);
    for (const t of [c.right_hand, c.left_hand]) {
      if (t && /\b(left|right) side of the frame\b/i.test(t)) issues.push(`${where}: en la mano de ${c.ref} di solo qué lleva; el lado del cuadro lo pone el código según «facing».`);
    }
  }
  return issues;
}
