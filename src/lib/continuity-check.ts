/**
 * Continuidad de los clips encadenados ("continue"): de dónde parte un clip y si su guion choca con
 * el final REAL del anterior.
 *
 * - Al PLANIFICAR no hay fotogramas: el Director escribe en cada clip su «así termina»
 *   (`Shot.last_frame_context`) y el clip siguiente "continue" parte de ahí (`startStateFor`).
 * - Al GENERAR un "continue" ya existe el último fotograma del anterior (el encadenado espera a que
 *   termine). `ensureContinuityCheck` se lo pasa a un modelo de visión junto con el guion del clip:
 *   devuelve lo que se ve (pasa a ser el estado inicial del prompt) y las contradicciones (p. ej. el
 *   guion pide que alguien «entre y se siente» y en el fotograma ya está sentado). Con contradicciones
 *   el envío se bloquea: si se enviara, el modelo de vídeo intentaría cumplir las dos cosas (personaje
 *   duplicado o salto brusco). El compilador NO reescribe la acción: lo resuelve el Director.
 *
 * El resultado se guarda en el propio clip (`Shot.continuity_check`) y se reutiliza mientras no
 * cambien ni el fotograma ni el guion. Desactivable con `DEDALO_CONTINUITY_CHECK=off`; en modo demo
 * (sin LLM) no se comprueba. Un fallo de la llamada nunca bloquea la generación.
 */
import { createHash } from "crypto";
import type { Character, ContinuityCheck, DialogueLine, SeriesGraph, Shot } from "@/lib/types";
import { runOneShot, type OneShotBlock } from "@/lib/director/llm";
import { characterLookSheet, characterRefImage, shotLooksFor } from "@/lib/production";

/** Plano anterior de la misma escena (por `order_index`), o null si es el primero. */
export function previousShotInNode(shot: Shot, shots: Shot[]): Shot | null {
  const siblings = shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
  const idx = siblings.findIndex((s) => s.id === shot.id);
  return idx > 0 ? siblings[idx - 1] : null;
}

/**
 * Plano anterior cuyo ESTADO hereda este plano tras un CORTE: el de la misma escena, o el de otra escena
 * en el mismo lugar (el decorado sigue: cráteres, grietas, destrozos, objetos). null si es "continue"
 * (eso lo cubre la comprobación normal), el primero, o el anterior está en otro lugar. Caso real: E2 de
 * «Puño de Tormenta» (23-12-2026), el clip 13 acababa con el suelo del ring entero y el 14, con un corte
 * a otra escena en la misma arena, abría con un cráter que no se había formado.
 */
export function previousForStateAfterCut(shot: Shot, graph: Pick<SeriesGraph, "shots" | "nodes">): { prev: Shot; newScene: boolean } | null {
  if ((shot.transition ?? "continue") === "continue") return null;
  const prev = previousShotInNode(shot, graph.shots);
  if (!prev) return null;
  if (shot.scene_id && prev.scene_id === shot.scene_id) return { prev, newScene: false };
  const node = graph.nodes.find((n) => n.id === shot.node_id);
  const loc = (s: Shot) => s.location_id ?? node?.location_id ?? null;
  return loc(shot) && loc(prev) === loc(shot) ? { prev, newScene: true } : null;
}

/**
 * Firma de lo que se comprueba (descripción, línea de tiempo y líneas del plano, y el «así termina» del
 * anterior, que es contra lo que el verificador compara): si cambia, la comprobación guardada ya no vale.
 */
export function scriptHash(
  shot: Shot,
  lines: DialogueLine[],
  prev?: Pick<Shot, "last_frame_context"> | null,
  rulesVersion?: string,
): string {
  const text = [
    ...(rulesVersion ? [`rules:${rulesVersion}`] : []),
    shot.description ?? "",
    ...(shot.timeline ?? []).map((b) => `${b.from}-${b.to}:${b.action}`),
    ...lines.map((l) => `${l.character_id ?? l.speaker ?? ""}:${l.text}`),
    prev?.last_frame_context ? `prev:${prev.last_frame_context}` : "",
  ].join("\n");
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

/**
 * Versión de las reglas del verificador tras un corte. Entra en la firma: al cambiarla, las comprobaciones
 * guardadas con las reglas viejas dejan de valer y se repiten al generar. v2 = orden izquierda-derecha (180°); v3 = sitio en el decorado (nadie salta de sitio con el corte); v4 = el fondo según el ángulo de cámara no cuenta como cambio de sitio.
 */
export const CUT_RULES_VERSION = "cut-v4";

export interface StartState {
  text: string;
  /** "observed" = visto en el fotograma real del anterior; "planned" = el «así termina» del planificador. */
  source: "observed" | "planned";
}

/**
 * Estado con el que EMPIEZA un plano "continue": lo observado en el último fotograma real del anterior
 * si ya se comprobó ese mismo fotograma, o si no el «así termina» previsto del anterior. null en un
 * corte, en el primer plano o si no hay ninguno de los dos.
 */
export function startStateFor(shot: Shot, graph: Pick<SeriesGraph, "shots">): StartState | null {
  if ((shot.transition ?? "continue") !== "continue") return null;
  const prev = previousShotInNode(shot, graph.shots);
  if (!prev) return null;
  const check = shot.continuity_check;
  if (check?.observed_state && check.mode !== "cut" && prev.last_frame_url && check.frame_url === prev.last_frame_url) {
    return { text: check.observed_state, source: "observed" };
  }
  const planned = prev.last_frame_context?.trim();
  return planned ? { text: planned, source: "planned" } : null;
}

const SYSTEM = `You check visual continuity between two consecutive clips of a vertical live-action micro-drama.
The next clip starts EXACTLY on the last frame of the previous clip (it is used as its first frame).
You receive the character reference sheets (to recognise who is who), that last frame, and the script of the next clip.
Answer ONLY with one JSON object, no prose, no code fences:
{"observed_state": string, "conflicts": string[]}
- observed_state (English, 2-5 short sentences): who is visible, by name, where in the frame (left / centre / right, foreground / background), posture (standing, sitting, lying), what each one holds, the objects that matter to the script with exact counts when the script depends on a quantity, and which characters of the next clip are NOT in the frame. ALSO the exact position of every removable accessory or garment piece a visible character wears or carries: goggles, glasses, masks, helmets, hats, hoods, scarves, gloves, jackets (e.g. "goggles pushed up on the forehead / on the helmet", "goggles down over the eyes", "goggles hanging at the neck", "mask hanging at the side", "no helmet"). Look closely at the eyes: if you can see the eyes and eyebrows uncovered, the goggles are NOT over the eyes. Describe ONLY what the image shows; the planned ending of the previous clip is what the script expected, NOT a description of the image — it may be wrong, never copy it.
- conflicts (Spanish, one short sentence each): only real contradictions between the frame and what the next clip asks for or takes for granted AS ITS STARTING POINT. Examples: the script makes someone enter, walk in or sit down who is already seated in the frame; the dialogue says "the last apple" while the frame shows a full plate; a character the script needs in shot is missing and is not said to enter; a character is in a different place or posture than the action assumes at its start; an accessory or garment is in a different state than the clip assumes at its start (the script has someone push up goggles that are already up on the forehead, take off a helmet they are not wearing, or starts with "goggles over the eyes" when they are up). Changes that happen DURING the clip are fine (someone seated may stand up). Return [] when there are none. Do not report style, lighting or camera differences.`;

/**
 * Variante para un CORTE: otro encuadre, mismo momento. El estado sí; la pose y la cámara no. Dentro de
 * la MISMA escena, además, el orden izquierda-derecha de los personajes (regla de los 180°): un corte no
 * los cambia de lado. Caso real: E1 de «El arca de los creadores» (24-12-2026), el clip 12 acababa con
 * Oren a la izquierda de Elian y el 13, tras un corte, los ponía al revés; el verificador lo vio y no lo
 * marcó porque tenía prohibido hablar de posiciones.
 */
function systemCut(sameScene: boolean): string {
  return `You check STATE continuity across a camera cut in a vertical live-action micro-drama.
The next clip starts with a CUT: new framing and camera position, but the SAME moment and the SAME place, right after the previous clip ends (unless the script clearly says time has passed).${sameScene ? " Both clips belong to the SAME scene." : ""}
You receive the character reference sheets (to recognise who is who), the LAST FRAME of the previous clip, and the script of the next clip.
Answer ONLY with one JSON object, no prose, no code fences:
{"observed_state": string, "conflicts": string[]}
- observed_state (English, 2-5 short sentences): the STATE of the place and of the characters in that frame. The set: damage, craters, cracks, holes, broken, fallen or moved things, debris, fire, smoke, water, what is lit or open. The objects that matter to the script, with exact counts when the script depends on a quantity. For each visible character: what they hold, their clothing and the position of removable accessories (goggles up / over the eyes / at the neck, helmet, mask, hood), wounds, dirt, burns, wetness.${sameScene ? " Also the LEFT-TO-RIGHT ORDER of the visible characters, by name (e.g. \"left to right: Oren, Elian, Voss\")." : ""} Describe ONLY what the image shows; the planned ending of the previous clip is what the script expected, NOT a description of the image — it may be wrong, never copy it.
- conflicts (Spanish, one short sentence each): only real contradictions between that state and what the next clip describes or takes for granted AT ITS START. Above all, anything NEW the next clip assumes that the frame does not show and that no action of the next clip creates on screen (the script opens on a crater, a broken wall, a fire, a wound or a missing object that is not in the frame: nobody saw it happen). Also anything the frame shows that the script contradicts at its start (an intact floor described where the frame has a crater; goggles over the eyes when they are up). Changes that happen DURING the next clip, on screen, are fine.${
    sameScene
      ? ` SCREEN DIRECTION (180-degree rule): a cut inside the same scene never swaps who is on which side. Take every pair of characters visible in the frame who are also in the next clip; if the next clip puts them in the OPPOSITE left-to-right order at its start (the frame has A left of B and the script puts B on the left of A, or A to the right of B), that IS a conflict: name both characters and both orders. It is fine if the script says the camera moves to the other side of them, or if one of them crosses past the other on screen during the next clip. Ignore pairs whose sides the script does not state. PLACE IN THE SET: what each visible character is at, next to or touching (by the bench, against the shelves, at the door, sitting on the bed) does not jump across a cut either. If the next clip starts with a character at a different piece of the set than the frame shows, or already in the middle or at the end of a move (already pushed against the wall, already fallen) instead of where the frame leaves them, and no action of the next clip takes them there on screen from that spot, that IS a conflict. Where the background appears in the frame (a window behind them, to the left or to the right, sharp or blurred) depends on the new camera angle and is NOT a change of place: never report it. Apart from that order and that place, do NOT report exact positions, posture, framing, camera, lighting or style: the cut changes all of that.`
      : " Do NOT report positions, posture, who is where in the frame, framing, camera, lighting or style: the cut changes all of that."
  } Return [] when there are none.`;
}

/** Descarga una imagen y la devuelve en base64 (null si falla, no es imagen o pesa demasiado). */
async function imageBlock(url: string): Promise<OneShotBlock | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = url.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
    const media =
      type === "image/png" || ext === "png" ? "image/png" : type === "image/webp" || ext === "webp" ? "image/webp" : "image/jpeg";
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 4.5 * 1024 * 1024) return null; // límite de la API: 5 MB por imagen
    return { type: "image", source: { type: "base64", media_type: media, data: buf.toString("base64") } };
  } catch {
    return null;
  }
}

/** `@alias` → nombre (el modelo de visión no conoce los alias). */
function aliasesToNames(text: string, graph: SeriesGraph): string {
  return text.replace(/@([a-z][a-z0-9_]*)/gi, (full, raw: string) => {
    const a = raw.toLowerCase();
    const hit =
      graph.characters.find((c) => c.alias?.toLowerCase() === a) ??
      graph.locations.find((l) => l.alias?.toLowerCase() === a) ??
      graph.props.find((p) => p.alias?.toLowerCase() === a);
    return hit ? hit.name : raw;
  });
}

/** Saca el primer objeto JSON del texto (tolera vallas de código o texto alrededor). */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    // JSON casi válido (una comilla sin escapar, un texto cortado): rescata los dos campos a mano.
    const str = (re: RegExp) => text.match(re)?.[1]?.replace(/\\"/g, '"').trim() ?? null;
    const observed =
      str(/"observed_state"\s*:\s*"([\s\S]*?)"\s*,\s*"conflicts"/) ?? str(/"observed_state"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (!observed) return null;
    const list = text.match(/"conflicts"\s*:\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const conflicts = Array.from(list.matchAll(/"((?:[^"\\]|\\.)*)"/g)).map((m) => m[1].replace(/\\"/g, '"').trim());
    return { observed_state: observed, conflicts };
  }
}

/**
 * Comprueba el plano "continue" contra el fotograma `frameUrl` (último del anterior). Devuelve el
 * resultado (aún sin guardar) o null si la comprobación está desactivada, no hay LLM o falló.
 */
export async function checkContinuity(opts: {
  graph: SeriesGraph;
  shot: Shot;
  lines: DialogueLine[];
  prev: Shot;
  frameUrl: string;
  /** "cut": corte en el mismo sitio (solo estado: decorado, objetos, vestuario, heridas). */
  mode?: "continue" | "cut";
  /** Corte dentro de la MISMA escena: también el orden izquierda-derecha de los personajes (180°). */
  sameScene?: boolean;
}): Promise<ContinuityCheck | null> {
  if ((process.env.DEDALO_CONTINUITY_CHECK ?? "").toLowerCase() === "off") return null;
  // Sin LLM (modo demo) no hay comprobación: ni siquiera se descargan las imágenes.
  if (!["bedrock", "anthropic"].includes((process.env.DEDALO_LLM || "demo").toLowerCase())) return null;
  const { graph, shot, lines, prev, frameUrl } = opts;

  const frame = await imageBlock(frameUrl);
  if (!frame) return null;

  // Fichas de quien sale en este plano o en el anterior (para reconocerlos), como mucho 6.
  const ids = Array.from(new Set([...(shot.character_ids ?? []), ...(prev.character_ids ?? [])]));
  const chars = ids
    .map((id) => graph.characters.find((c) => c.id === id))
    .filter((c): c is Character => !!c && c.kind !== "narrator")
    .slice(0, 6);
  const content: OneShotBlock[] = [];
  for (const c of chars) {
    // La misma imagen que recibe el modelo de vídeo (hoja del vestuario de este plano, o la de siempre).
    const look = shotLooksFor(shot, c.id)[0] ?? null;
    const url = (look ? characterLookSheet(c, look) : null) ?? characterRefImage(c);
    const img = url ? await imageBlock(url) : null;
    if (!img) continue;
    content.push({ type: "text", text: `Reference sheet of ${c.name}:` }, img);
  }
  const cut = opts.mode === "cut";
  content.push({ type: "text", text: cut ? "LAST FRAME of the previous clip (the next clip starts right after it, with a camera cut):" : "LAST FRAME of the previous clip (= first frame of the next clip):" }, frame);

  const names = (list: string[] | null | undefined) =>
    (list ?? []).map((id) => graph.characters.find((c) => c.id === id)?.name).filter(Boolean).join(", ") || "(none)";
  const script = [
    `Previous clip, planned ending: ${prev.last_frame_context ? aliasesToNames(prev.last_frame_context, graph) : "(not written)"}`,
    `Next clip characters: ${names(shot.character_ids)}`,
    `Next clip action (${shot.duration_seconds}s): ${aliasesToNames(shot.description ?? "", graph)}`,
    ...(shot.timeline?.length
      ? ["Next clip timeline:", ...shot.timeline.map((b) => `- ${b.from}-${b.to} s: ${aliasesToNames(b.action, graph)}`)]
      : []),
    ...(shot.camera_motion ? [`Next clip camera: ${shot.camera_motion}`] : []),
    ...(lines.length
      ? ["Next clip spoken lines, in order:", ...lines.map((l) => `- ${graph.characters.find((c) => c.id === l.character_id)?.name ?? l.speaker ?? "Narrator"}: "${l.text}"`)]
      : ["Next clip has no spoken lines."]),
  ].join("\n");
  content.push({ type: "text", text: script });

  try {
    const out = await runOneShot({ system: cut ? systemCut(!!opts.sameScene) : SYSTEM, content, maxTokens: 8000, effort: "low" });
    if (!out) return null;
    const parsed = parseJsonObject(out.text);
    const observed = typeof parsed?.observed_state === "string" ? parsed.observed_state.trim() : "";
    if (!observed) {
      console.warn(`[continuidad] respuesta sin observed_state (stop=${out.stopReason}): ${out.text.slice(0, 600)}`);
      return null;
    }
    const conflicts = Array.isArray(parsed?.conflicts) ? parsed!.conflicts.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
    return {
      frame_url: frameUrl,
      ...(cut ? { mode: "cut" as const } : {}),
      observed_state: observed,
      conflicts,
      script_hash: scriptHash(shot, lines, prev, cut ? CUT_RULES_VERSION : undefined),
      model: out.model,
      cost_usd: Number(out.costUsd.toFixed(4)),
      checked_at: new Date().toISOString(),
    };
  } catch (e) {
    console.warn(`[continuidad] no se pudo comprobar el plano ${shot.id}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * La que usa el envío: reutiliza la comprobación guardada si es del mismo fotograma y del mismo guion;
 * si no, comprueba de nuevo y la guarda en el plano (`updateShot`). Devuelve la vigente o null.
 */
export async function ensureContinuityCheck(opts: {
  graph: SeriesGraph;
  shot: Shot;
  lines: DialogueLine[];
  frameUrl: string;
  updateShot: (id: string, patch: Partial<Shot>) => Promise<unknown>;
}): Promise<ContinuityCheck | null> {
  const { graph, shot, lines, frameUrl } = opts;
  const isContinue = (shot.transition ?? "continue") === "continue";
  const after = isContinue ? null : previousForStateAfterCut(shot, graph);
  const prev = isContinue ? previousShotInNode(shot, graph.shots) : (after?.prev ?? null);
  if (!prev) return null;
  const mode = isContinue ? "continue" : "cut";
  const saved = shot.continuity_check;
  const hash = scriptHash(shot, lines, prev, isContinue ? undefined : CUT_RULES_VERSION);
  if (saved && (saved.mode ?? "continue") === mode && saved.frame_url === frameUrl && saved.script_hash === hash) return saved;
  const fresh = await checkContinuity({ graph, shot, lines, prev, frameUrl, mode, sameScene: !!after && !after.newScene });
  if (!fresh) return null;
  await opts.updateShot(shot.id, { continuity_check: fresh });
  return fresh;
}

/** Mensaje de bloqueo para el Director cuando el guion contradice el fotograma real. */
export function continuityBlockMessage(check: ContinuityCheck): string {
  if (check.mode === "cut") {
    return (
      `Continuidad tras el corte: el último fotograma del clip anterior no cuadra con lo que este clip da por hecho al empezar ` +
      `(${check.conflicts.join(" ")}). En ese fotograma se ve: ${check.observed_state} Opciones: que este clip cree a la vista lo que ` +
      `falta o describa el estado como está (update_shot), regenerar el clip anterior para que lo muestre al terminar, o, si es un ` +
      `falso aviso, generar igualmente (update_shot con ignore_continuity_conflicts:true).`
    );
  }
  return (
    `Continuidad con el clip anterior: su último fotograma no cuadra con este guion (${check.conflicts.join(" ")}). ` +
    `En el fotograma se ve: ${check.observed_state} Opciones: adaptar la acción a ese estado (update_shot), pasar el clip a "cut", ` +
    `regenerar el clip anterior o, si es un falso aviso, generar igualmente (update_shot con ignore_continuity_conflicts:true).`
  );
}

/**
 * ¿Va el fotograma real del anterior como referencia en los cortes de la misma escena? Por defecto SÍ (la
 * prueba A/B del 24-12-2026 lo validó: 12 de 14 cortes mejor). Solo `continuity_frame: "off"` lo apaga, y
 * aun así los planos de `continuity_frame_shot_ids` lo llevan.
 */
export function continuityFrameOn(ps: SeriesGraph["series"]["production_settings"] | null | undefined, shotId: string): boolean {
  return ps?.continuity_frame !== "off" || (ps?.continuity_frame_shot_ids ?? []).includes(shotId);
}

/**
 * Fotograma REAL del plano anterior que va como referencia de continuidad en un CORTE dentro de la misma
 * escena (no en un "continue": ahí ya va como primer fotograma). Ver `continuityFrameOn`.
 */
export function cutContinuityFrame(shot: Shot, graph: Pick<SeriesGraph, "shots" | "nodes" | "series">): { prev: Shot; url: string } | null {
  if ((shot.transition ?? "continue") === "continue") return null;
  if (!continuityFrameOn(graph.series.production_settings, shot.id)) return null;
  const after = previousForStateAfterCut(shot, graph);
  if (!after || after.newScene || !after.prev.last_frame_url) return null;
  return { prev: after.prev, url: after.prev.last_frame_url };
}
