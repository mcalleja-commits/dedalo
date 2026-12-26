/**
 * Storyboard visual: reglas PURAS (sin repo ni red) del estado estructurado de los planos, los tres casos de
 * continuidad y qué se comprueba en cada toma. Diseño: docs/storyboard-visual-y-continuidad.md (25-12-2026).
 *
 * Idea: cada clip se mide contra el PLAN aprobado (estado + fotograma), no contra el clip anterior real.
 * Así solo esperan al anterior los planos que continúan la acción sin corte (caso A).
 */
import type {
  Character, CharacterState, ProductionSettings, SceneSetup, SetItem, Shot, ShotState, ShotView, StoryNode,
} from "@/lib/types";
import { framingFindings, parseFraming } from "@/lib/framing";
import { feasibilityFindings } from "@/lib/shot-feasibility";

/** ¿Usa el episodio el storyboard visual? (ajuste de la serie). */
/** ¿Los decorados y viñetas se aprueban solos al llegar (por defecto) en lugar de esperar al usuario? */
export function framesAutoApproved(ps: Pick<ProductionSettings, "frame_review"> | null | undefined): boolean {
  return ps?.frame_review !== "manual";
}

/**
 * ¿Hay que (re)hacer la viñeta de este plano de corte antes de rodarlo? Sin imagen, con nota, desfasada
 * (el plano cambió) o de un decorado anterior al actual de su escena.
 */
export function keyframeNeedsImage(shot: Pick<Shot, "keyframe">, setup: Pick<SceneSetup, "master"> | null | undefined): boolean {
  const kf = shot.keyframe;
  if (!kf?.url || kf.notes?.trim() || kf.stale) return true;
  // No pasó la revisión automática y nadie la aprobó a mano: la siguiente generación la rehace.
  if (!kf.approved_at && kf.review?.verdict === "retake" && kf.review.url === kf.url) return true;
  const m = setup?.master;
  return !!(m?.generated_at && kf.generated_at && kf.generated_at < m.generated_at);
}

export function storyboardActive(ps: Pick<ProductionSettings, "visual_storyboard"> | null | undefined): boolean {
  return ps?.visual_storyboard === "on";
}

/**
 * Caso de continuidad del plano respecto al anterior del episodio:
 * - "A": continúa la acción sin corte (`transition` "continue", el valor por defecto): espera al vídeo anterior.
 * - "B": corte dentro de la misma escena (mismo decorado, otro encuadre).
 * - "C": primer plano del episodio, escena nueva o localización distinta.
 */
export type ContinuityCase = "A" | "B" | "C";

export function continuityCase(shot: Pick<Shot, "transition" | "scene_id" | "location_id">, prev: Pick<Shot, "scene_id" | "location_id"> | null | undefined): ContinuityCase {
  if (!prev) return "C";
  if ((shot.transition ?? "continue") === "continue") return "A";
  const sameScene = !shot.scene_id || !prev.scene_id || shot.scene_id === prev.scene_id;
  const sameLocation = !shot.location_id || !prev.location_id || shot.location_id === prev.location_id;
  return sameScene && sameLocation ? "B" : "C";
}

/** Planos de un episodio en orden. */
export function nodeShots<T extends Pick<Shot, "node_id" | "order_index">>(shots: T[], nodeId: string): T[] {
  return shots.filter((s) => s.node_id === nodeId).sort((a, b) => a.order_index - b.order_index);
}

/** Plano anterior del mismo episodio. */
export function previousShot<T extends Pick<Shot, "node_id" | "order_index">>(shot: T, shots: T[]): T | null {
  return nodeShots(shots, shot.node_id).filter((o) => o.order_index < shot.order_index).pop() ?? null;
}

export function sceneSetupFor(node: Pick<StoryNode, "scene_setups"> | null | undefined, sceneId: string | null | undefined): SceneSetup | null {
  if (!node?.scene_setups?.length) return null;
  return node.scene_setups.find((s) => s.scene_id === (sceneId ?? null)) ?? (sceneId ? null : node.scene_setups[0] ?? null);
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const sameList = (a: string[], b: string[]) => {
  const x = a.map(norm).sort();
  const y = b.map(norm).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
const refKey = (r: string) => norm(r).replace(/^@/, "");

/**
 * Personajes del plano que NO están en cuadro al empezar: salen en `character_ids` pero no en el estado inicial
 * (`state.characters`), es decir, entran durante el plano. Sin estado no se sabe: [] (salen todos). Prueba del
 * 26-12-2026: VOSS salía ya dentro del taller en el fotograma y el vídeo abría la puerta detrás de él.
 */
export function enteringCharacters<C extends Pick<Character, "id" | "name" | "alias" | "kind">>(
  graph: { characters: C[] },
  shot: Pick<Shot, "state" | "character_ids">,
): C[] {
  const st = shot.state;
  if (!st) return [];
  const keys = new Set(st.characters.map((cs) => refKey(cs.ref)));
  const atStart = (c: C) => (!!c.alias && keys.has(refKey(c.alias))) || keys.has(norm(c.name));
  return (shot.character_ids ?? [])
    .map((id) => graph.characters.find((c) => c.id === id))
    .filter((c): c is C => !!c && c.kind !== "narrator" && !atStart(c));
}

function mergeItems(base: SetItem[], over: SetItem[] | null | undefined): SetItem[] {
  const out = base.map((i) => ({ ...i }));
  for (const o of over ?? []) {
    const k = norm(o.item);
    const idx = out.findIndex((i) => norm(i.item) === k);
    if (idx >= 0) out[idx] = { ...o };
    else out.push({ ...o });
  }
  return out;
}

/** Estado al ACABAR el plano: el inicial con los cambios de `end` aplicados. */
export function endState(state: ShotState): ShotState {
  const end = state.end;
  if (!end) return { ...state, end: null };
  const characters: CharacterState[] = state.characters.map((c) => {
    const ch = end.characters?.find((e) => refKey(e.ref) === refKey(c.ref));
    if (!ch) return c;
    return {
      ...c,
      ...Object.fromEntries(Object.entries(ch).filter(([k, v]) => k !== "ref" && v !== undefined && v !== null)),
      hands: { ...c.hands, ...(ch.hands ?? {}) },
    } as CharacterState;
  });
  for (const e of end.characters ?? []) {
    if (!characters.some((c) => refKey(c.ref) === refKey(e.ref))) {
      characters.push({ ref: e.ref, look: e.look ?? "default", accessories: e.accessories ?? [], injuries: e.injuries ?? [], hands: { left: e.hands?.left ?? "vacía", right: e.hands?.right ?? "vacía" }, position: e.position ?? "", emotion: e.emotion ?? null });
    }
  }
  const props = state.props.map((p) => end.props?.find((e) => refKey(e.ref) === refKey(p.ref)) ?? p);
  for (const e of end.props ?? []) if (!props.some((p) => refKey(p.ref) === refKey(e.ref))) props.push(e);
  const ev = end.view;
  const view: ShotView | null | undefined =
    state.view && ev
      ? {
          ...state.view,
          ...(ev.foreground?.trim() ? { foreground: ev.foreground } : {}),
          ...(ev.midground !== undefined ? { midground: ev.midground } : {}),
          ...(ev.background?.trim() ? { background: ev.background } : {}),
          ...(ev.left_to_right?.length ? { left_to_right: ev.left_to_right } : {}),
        }
      : state.view;
  return { ...state, characters, props, environment: mergeItems(state.environment, end.environment), view, end: null };
}

/** Posición escrita respecto al CUADRO (no vale tras un cambio de plano): «a la izquierda del cuadro», «en primer plano». */
const FRAME_RELATIVE = /\b(?:del|en el|en) (?:cuadro|encuadre|pantalla)\b|\b(?:izquierda|derecha|centro|fondo) del (?:plano|cuadro|encuadre)\b|\bprimer plano\b|\bsegundo plano\b/i;

/** ¿La posición se apoya en el cuadro en vez de en los muebles? Devuelve el trozo culpable o null. */
export function frameRelativePosition(position: string | null | undefined): string | null {
  const m = (position ?? "").match(FRAME_RELATIVE);
  return m ? m[0] : null;
}

/** Cámara de la escena que usa el plano (o null si no la tiene o no existe). */
export function shotCamera(setup: SceneSetup | null | undefined, view: ShotView | null | undefined): { id: string; position: string } | null {
  if (!view?.camera?.trim()) return null;
  const k = norm(view.camera);
  return setup?.cameras?.find((c) => norm(c.id) === k) ?? null;
}

/** «Desde la cámara A (junto a la puerta…): delante, …; en medio, …; al fondo, …; de izquierda a derecha: …». */
export function viewTextEs(view: ShotView, setup: SceneSetup | null | undefined): string {
  const cam = shotCamera(setup, view);
  const parts = [
    view.foreground?.trim() ? `delante, ${view.foreground.trim()}` : null,
    view.midground?.trim() ? `en medio, ${view.midground.trim()}` : null,
    view.background?.trim() ? `al fondo, ${view.background.trim()}` : null,
    view.left_to_right?.length ? `de izquierda a derecha: ${view.left_to_right.join(", ")}` : null,
  ].filter(Boolean);
  return `Desde la cámara ${view.camera}${cam ? ` (${cam.position})` : ""}: ${parts.join("; ")}.`;
}

/** Hallazgo de la cadena de estados (al planificar, antes de gastar). */
export interface StateChainFinding {
  /** order_index del plano que EMPIEZA con el estado que no cuadra. */
  order: number;
  severity: "blocker" | "warning";
  message: string;
}

/**
 * Comprueba que cada plano empiece como acabó el anterior de su escena (o el último de la escena anterior si
 * la escena es `continues_previous_scene`). Vestuario, accesorios y heridas distintos = bloqueo (es lo que el
 * modelo «se inventa»: gafas que desaparecen); manos y objetos = aviso.
 */
export function stateChainFindings(
  shots: (Pick<Shot, "order_index" | "scene_id" | "state" | "transition" | "location_id" | "node_id"> & Partial<Pick<Shot, "shot_type" | "description" | "timeline" | "duration_seconds">>)[],
  node: Pick<StoryNode, "scene_setups">,
): StateChainFinding[] {
  const out: StateChainFinding[] = [];
  const list = [...shots].sort((a, b) => a.order_index - b.order_index);
  // Disposición de cada plano (25-12-2026): cámara situada en la habitación, cómo se ve desde ella y
  // posiciones respecto a los muebles. Sin esto el modelo elige qué queda delante (la mesa del clip 10).
  for (const cur of list) {
    if (!cur.state) continue;
    const n = cur.order_index + 1;
    const setup = sceneSetupFor(node, cur.scene_id);
    const view = cur.state.view;
    if (setup?.cameras?.length) {
      if (!view) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: falta la cámara y cómo se ve el decorado desde ella (state.view: camera, foreground, background, left_to_right). Cámaras de la escena: ${setup.cameras.map((c) => c.id).join(", ")}.` });
      } else if (!shotCamera(setup, view)) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: la cámara «${view.camera}» no es de la escena ${setup.scene_id} (${setup.cameras.map((c) => c.id).join(", ")}).` });
      }
    } else if (setup && !view) {
      out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: la escena ${setup.scene_id} no tiene cámaras situadas (set_scene_setup cameras) ni el plano dice cómo se ve el decorado (state.view).` });
    }
    if (view) {
      if (!view.foreground?.trim() || !view.background?.trim()) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: state.view tiene que decir qué queda delante (foreground) y qué al fondo (background).` });
      }
      const inFrame = cur.state.characters.map((c) => refKey(c.ref));
      const listed = (view.left_to_right ?? []).map(refKey);
      const missing = cur.state.characters.filter((c) => !listed.includes(refKey(c.ref)));
      if (inFrame.length >= 2 && missing.length) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: falta en el orden de izquierda a derecha (state.view.left_to_right): ${missing.map((c) => c.ref).join(", ")}.` });
      }
    }
    const pos = [...cur.state.characters.map((c) => ({ ref: c.ref, p: c.position })), ...(cur.state.end?.characters ?? []).map((c) => ({ ref: c.ref, p: c.position ?? "" }))];
    for (const { ref, p } of pos) {
      const bad = frameRelativePosition(p);
      if (bad) out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: la posición de ${ref} («${p}») se apoya en el cuadro («${bad}»): sitúalo respecto a los muebles y la habitación; lo que se ve delante o a la izquierda va en state.view.` });
    }
  }
  for (let i = 1; i < list.length; i++) {
    const cur = list[i];
    const prev = list[i - 1];
    if (!cur.state || !prev.state) continue;
    const sameScene = !cur.scene_id || !prev.scene_id || cur.scene_id === prev.scene_id;
    if (!sameScene && !sceneSetupFor(node, cur.scene_id)?.continues_previous_scene) continue;
    const before = endState(prev.state);
    const n = cur.order_index + 1;
    const p = prev.order_index + 1;
    for (const c of cur.state.characters) {
      const b = before.characters.find((x) => refKey(x.ref) === refKey(c.ref));
      if (!b) continue;
      if (norm(b.look) !== norm(c.look)) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: ${c.ref} empieza con el vestuario «${c.look}», pero el plano ${p} acaba con «${b.look}». Si se cambia, ponlo en el final (end) del plano ${p}.` });
      }
      if (!sameList(b.accessories, c.accessories)) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: los accesorios de ${c.ref} (${c.accessories.join(", ") || "ninguno"}) no son los del final del plano ${p} (${b.accessories.join(", ") || "ninguno"}).` });
      }
      if (!sameList(b.injuries, c.injuries)) {
        out.push({ order: cur.order_index, severity: "blocker", message: `Plano ${n}: las heridas o marcas de ${c.ref} (${c.injuries.join(", ") || "ninguna"}) no son las del final del plano ${p} (${b.injuries.join(", ") || "ninguna"}).` });
      }
      for (const side of ["left", "right"] as const) {
        if (norm(b.hands[side]) !== norm(c.hands[side])) {
          out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: la mano ${side === "left" ? "izquierda" : "derecha"} de ${c.ref} («${c.hands[side]}») no es la del final del plano ${p} («${b.hands[side]}»).` });
        }
      }
    }
    // Eje: con la MISMA cámara, dos personajes no cambian de lado entre planos sin que nadie se mueva.
    const bv = before.view;
    const cv = cur.state.view;
    if (bv && cv && norm(bv.camera) === norm(cv.camera)) {
      const a = (bv.left_to_right ?? []).map(refKey);
      const b2 = (cv.left_to_right ?? []).map(refKey);
      const common = a.filter((x) => b2.includes(x));
      const order2 = b2.filter((x) => common.includes(x));
      if (common.length >= 2 && common.join("|") !== order2.join("|")) {
        out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: con la misma cámara (${cv.camera}) el orden de izquierda a derecha cambia respecto al final del plano ${p} (${bv.left_to_right.join(", ")} → ${cv.left_to_right.join(", ")}) sin que nadie se mueva: se cruza el eje.` });
      }
    } else if (bv && cv && oppositeCameras(sceneSetupFor(node, cur.scene_id), bv.camera, cv.camera)) {
      // Cámaras enfrentadas de la hoja (general ↔ inversa, izquierda ↔ derecha): desde la opuesta, el orden se invierte.
      const a = (bv.left_to_right ?? []).map(refKey);
      const b2 = (cv.left_to_right ?? []).map(refKey);
      const common = a.filter((x) => b2.includes(x));
      const order2 = b2.filter((x) => common.includes(x));
      if (common.length >= 2 && common.join("|") === order2.join("|")) {
        out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: la cámara ${cv.camera} mira desde el lado opuesto a la ${bv.camera} (plano ${p}), así que el orden de izquierda a derecha tiene que invertirse (${[...bv.left_to_right].reverse().join(", ")}) y no repetirse (${cv.left_to_right.join(", ")}), salvo que alguien se mueva: no cuadra con la habitación.` });
      }
    }
    for (const pr of cur.state.props) {
      const b = before.props.find((x) => refKey(x.ref) === refKey(pr.ref));
      if (b && norm(b.state) !== norm(pr.state)) {
        out.push({ order: cur.order_index, severity: "warning", message: `Plano ${n}: ${pr.ref} empieza «${pr.state}», pero el plano ${p} lo deja «${b.state}».` });
      }
    }
  }
  // Encuadre (26-12-2026): plano sin encuadre, escena sin plano abierto o con todos iguales, cortes que parecen saltos.
  // Solo en episodios planificados con decorados de escena o que ya usan el encuadre estructurado (los antiguos, sin avisos).
  if (node.scene_setups?.length || list.some((s) => parseFraming(s.shot_type))) out.push(...framingFindings(list));
  // Planos que el modelo sabe rodar (26-12-2026): mirada a cámara, demasiadas acciones, entradas con más acción.
  if (node.scene_setups?.length) out.push(...feasibilityFindings(list));
  return out;
}

/** Pares de cámaras enfrentadas, si las dos salen de la hoja (vista 1 ↔ 2: general/inversa; 3 ↔ 4: izquierda/derecha). */
function oppositeCameras(setup: SceneSetup | null, a: string | null | undefined, b: string | null | undefined): boolean {
  const cam = (id: string | null | undefined) => setup?.cameras?.find((c) => norm(c.id) === norm(id ?? ""));
  const ia = cam(a)?.view_index;
  const ib = cam(b)?.view_index;
  if (!ia || !ib || ia === ib) return false;
  const pair = (i: number) => (i === 1 ? 2 : i === 2 ? 1 : i === 3 ? 4 : i === 4 ? 3 : null);
  return pair(ia) === ib;
}

/**
 * Bloqueos de continuidad antes de rodar (26-12-2026, «obligatoriamente debemos mantener la consistencia»):
 * en un episodio con decorados de escena, cada plano necesita su estado, su escena decorado con cámaras, y la
 * cadena sin bloqueos (`stateChainFindings`). Un episodio sin ningún decorado (series antiguas) no se bloquea.
 */
export function continuityGateFindings(
  shots: Pick<Shot, "order_index" | "scene_id" | "state" | "transition" | "location_id" | "node_id">[],
  node: Pick<StoryNode, "scene_setups">,
): StateChainFinding[] {
  if (!node.scene_setups?.length) return [];
  const out: StateChainFinding[] = [];
  const list = [...shots].sort((a, b) => a.order_index - b.order_index);
  for (const s of list) {
    const n = s.order_index + 1;
    const setup = sceneSetupFor(node, s.scene_id);
    if (!setup || !setup.layout?.trim()) {
      out.push({ order: s.order_index, severity: "blocker", message: `Plano ${n}: su escena${s.scene_id ? ` ${s.scene_id}` : ""} no tiene decorado (set_scene_setup con layout, cameras y lighting).` });
    } else if (!setup.cameras?.length) {
      out.push({ order: s.order_index, severity: "blocker", message: `Plano ${n}: la escena ${setup.scene_id} no tiene cámaras situadas (set_scene_setup cameras).` });
    }
    if (!s.state) out.push({ order: s.order_index, severity: "blocker", message: `Plano ${n}: falta su estado (update_shot state: cámara y vista, personajes con posición respecto a los muebles, objetos y cómo acaba).` });
  }
  out.push(...stateChainFindings(list, node).filter((f) => !(f.severity === "warning" && /no tiene cámaras situadas/.test(f.message))));
  return out;
}

/**
 * Acciones del plano que pueden cambiar algo a la vista: los cambios permitidos y, si se pasan, los tramos de
 * la línea de tiempo. Sirve para que las reglas fijas no contradigan lo que el propio plano hace (26-12-2026:
 * «la luz de la escena no cambia» chocaba con «el núcleo ámbar late más fuerte», y el revisor lo marcaba en
 * cada ronda sin que el corrector pudiera tocar esa frase).
 */
export function shotActions(state: Pick<ShotState, "allowed_changes">, timeline?: { action: string }[] | null): string[] {
  return [...(state.allowed_changes ?? []), ...(timeline ?? []).map((b) => b.action)].filter((x) => x?.trim());
}

/** ¿Alguna acción enciende, apaga, hace latir o brillar una luz? */
const LIGHT_CHANGE = /(\bluz\b|\bluces\b|brill|destell|parpade|\blate\b|\blaten\b|latid|pulsa|enciend|encend|apag|resplandor|ilumin|fogonazo|chispaz|centelle|reluc|fulgor|relampag)/i;
export function changesLight(actions: string[]): boolean {
  return actions.some((a) => LIGHT_CHANGE.test(norm(a)) || LIGHT_CHANGE.test(a));
}

/** Palabra clave de un accesorio («gafas rectangulares negras, puestas» → «gafas»). */
function accessoryKey(a: string): string {
  return norm(a).split(/[\s,]+/).find((w) => w.length > 2 && !["las", "los", "una", "unos", "unas", "del"].includes(w)) ?? norm(a);
}

/** ¿La acción del plano toca este accesorio? (entonces no se puede exigir «no se quita ni cambia»). */
export function actionTouches(actions: string[], accessory: string): boolean {
  const k = accessoryKey(accessory);
  return !!k && actions.some((a) => norm(a).includes(k));
}

/**
 * Prohibiciones de serie (siempre), en español como el resto del estado; se suman a `forbidden_changes`.
 * Nunca contradicen al plano: con `actions` (cambios permitidos y tramos), un accesorio que la acción toca y
 * una luz que la acción cambia quedan como excepción explícita, y el mobiliario solo se mueve si alguien lo
 * mueve a la vista.
 */
export function defaultForbidden(state: ShotState, actions: string[] = shotActions(state)): string[] {
  const out: string[] = [];
  for (const c of state.characters) {
    out.push(`${c.ref} no cambia de vestuario`);
    for (const a of c.accessories) {
      out.push(actionTouches(actions, a) ? `${c.ref} lleva ${a}, salvo lo que la acción le haga a la vista` : `${c.ref} no se quita ni cambia: ${a}`);
    }
    for (const inj of c.injuries) out.push(`${c.ref} mantiene: ${inj}`);
  }
  out.push(
    "el mobiliario y la distribución del decorado no se mueven, salvo lo que un personaje mueva a la vista",
    "no aparece ningún mueble ni objeto que no esté en el decorado descrito",
    changesLight(actions)
      ? "la luz general de la escena es la misma de principio a fin; solo cambia el efecto de luz que describe la acción, como lo describe"
      : "la luz de la escena no cambia",
  );
  return out;
}

/** Un punto de la lista de comprobación de la toma. */
export interface ChecklistItem {
  /** Clave estable: "identity:@elian", "look:@elian", "accessory:@elian:0", "layout", "keyframe"… */
  check: string;
  /** Qué se comprueba, en español (lo que ve el usuario). */
  label: string;
  /** Qué tiene que verse, para el revisor. */
  expected: string;
}

/**
 * Lista de comprobación de la toma, punto por punto, a partir del estado y el decorado: identidad, vestuario,
 * accesorios, heridas, manos, objetos, decorado, luz, composición del fotograma y prohibiciones.
 */
export function stateChecklist(shot: Pick<Shot, "state" | "keyframe">, setup: SceneSetup | null): ChecklistItem[] {
  const st = shot.state;
  const items: ChecklistItem[] = [];
  if (shot.keyframe?.url && shot.keyframe.source === "scene_master") {
    items.push({ check: "keyframe", label: "Empieza como el fotograma del storyboard", expected: "El primer fotograma del clip tiene la misma composición que el fotograma aprobado: encuadre, posiciones y decorado." });
  }
  for (const c of st?.characters ?? []) {
    items.push({ check: `identity:${c.ref}`, label: `Identidad de ${c.ref}`, expected: `${c.ref} es la misma persona que su ficha en todo el clip.` });
    items.push({ check: `look:${c.ref}`, label: `Vestuario de ${c.ref}`, expected: `${c.ref} lleva el vestuario «${c.look}» en todo el clip.` });
    c.accessories.forEach((a, i) => items.push({ check: `accessory:${c.ref}:${i}`, label: `${c.ref}: ${a}`, expected: `${c.ref}: ${a}, durante todo el clip.` }));
    c.injuries.forEach((inj, i) => items.push({ check: `injury:${c.ref}:${i}`, label: `${c.ref}: ${inj}`, expected: `${c.ref}: ${inj}, visible y en el mismo sitio.` }));
    for (const side of ["left", "right"] as const) {
      const h = c.hands[side];
      if (h && norm(h) !== "vacia") items.push({ check: `hand:${c.ref}:${side}`, label: `${c.ref}, mano ${side === "left" ? "izquierda" : "derecha"}: ${h}`, expected: `Mano ${side === "left" ? "izquierda" : "derecha"} de ${c.ref}: ${h} (salvo que el plano lo cambie).` });
    }
  }
  for (const p of st?.props ?? []) items.push({ check: `prop:${p.ref}`, label: `${p.ref}: ${p.state}`, expected: `${p.ref}: ${p.state}.` });
  if (setup?.layout?.trim()) items.push({ check: "layout", label: "Distribución del decorado", expected: setup.layout });
  if (st?.view) {
    items.push({ check: "view", label: "Qué queda delante y detrás (y quién a qué lado)", expected: `Al empezar el clip. ${viewTextEs(st.view, setup)}` });
  }
  if (setup?.lighting?.trim()) items.push({ check: "lighting", label: "Luz de la escena", expected: setup.lighting });
  (st?.forbidden_changes ?? []).forEach((f, i) => items.push({ check: `forbidden:${i}`, label: `Prohibido: ${f}`, expected: `No ocurre: ${f}.` }));
  return items;
}

/**
 * Bloqueo del rodaje de un plano con storyboard visual: los B/C necesitan su fotograma aprobado. null = puede
 * rodarse. Los A no llevan fotograma propio (va el último real del anterior).
 */
export function keyframeGate(shot: Pick<Shot, "keyframe" | "transition" | "scene_id" | "location_id" | "order_index">, prev: Pick<Shot, "scene_id" | "location_id"> | null): string | null {
  if (continuityCase(shot, prev) === "A") return null;
  const kf = shot.keyframe;
  if (!kf?.url) return `El plano ${shot.order_index + 1} aún no tiene fotograma del storyboard (generate_storyboard_frames).`;
  if (!kf.approved_at && kf.review?.verdict === "retake" && kf.review.url === kf.url) {
    const why = kf.review.findings.filter((f) => f.severity === "blocker").map((f) => f.message).join(" ");
    return (
      `El fotograma del plano ${shot.order_index + 1} no pasó la revisión automática tras ${kf.review.attempt} intento(s)${why ? `: ${why}` : ""} ` +
      "No se rueda el vídeo para no pagarlo con un inicio que no cuadra: cambia el plano (update_shot) o, si el fotograma vale, apruébalo en la pestaña Fotogramas."
    );
  }
  if (!kf.approved_at) return `El fotograma del plano ${shot.order_index + 1} no está aprobado: apruébalo en el storyboard (approve_storyboard_images) antes de rodarlo.`;
  return null;
}
