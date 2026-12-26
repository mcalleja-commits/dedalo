// Storyboard visual: casos de continuidad, cadena de estados y lista de comprobación (src/lib/storyboard/state.ts).
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-state.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { ShotState } from "@/lib/types";
register("./_alias-loader.mjs", import.meta.url);
const { continuityCase, endState, stateChainFindings, stateChecklist, keyframeGate, storyboardActive, defaultForbidden, continuityGateFindings, frameRelativePosition, viewTextEs } = await import("@/lib/storyboard/state");

// Casos A/B/C
assert.equal(continuityCase({ transition: "cut", scene_id: "S1", location_id: "L1" }, null), "C", "primer plano");
assert.equal(continuityCase({ transition: null, scene_id: "S1", location_id: "L1" }, { scene_id: "S1", location_id: "L1" }), "A", "continue por defecto");
assert.equal(continuityCase({ transition: "cut", scene_id: "S1", location_id: "L1" }, { scene_id: "S1", location_id: "L1" }), "B");
assert.equal(continuityCase({ transition: "cut", scene_id: "S2", location_id: "L1" }, { scene_id: "S1", location_id: "L1" }), "C", "otra escena");
assert.equal(continuityCase({ transition: "cut", scene_id: "S1", location_id: "L2" }, { scene_id: "S1", location_id: "L1" }), "C", "otro sitio");
assert.equal(storyboardActive({ visual_storyboard: "on" }), true);
assert.equal(storyboardActive(null), false);

const elian = { ref: "@elian", look: "default", accessories: ["gafas negras, puestas"], injuries: [], hands: { left: "vacía", right: "@guante, apagado" }, position: "sentado tras el banco", emotion: "preocupado" };
const s1: ShotState = { characters: [elian], props: [{ ref: "@lampara", state: "encendida sobre el banco" }], environment: [], allowed_changes: ["Elian se pone de pie"], forbidden_changes: [], end: { characters: [{ ref: "@elian", position: "de pie junto al banco" }] } };
const e = endState(s1);
assert.equal(e.characters[0].position, "de pie junto al banco");
assert.deepEqual(e.characters[0].accessories, ["gafas negras, puestas"], "lo que no cambia, sigue");

// Cadena: el plano 2 pierde las gafas → bloqueo; se las quita en el end del 1 → bien.
const s2: ShotState = { characters: [{ ...elian, accessories: [], position: "de pie junto al banco" }], props: [{ ref: "@lampara", state: "encendida sobre el banco" }], environment: [], allowed_changes: [], forbidden_changes: [] };
const shots = [
  { node_id: "n", order_index: 0, scene_id: "S1", transition: "cut" as const, location_id: "L", state: s1 },
  { node_id: "n", order_index: 1, scene_id: "S1", transition: "cut" as const, location_id: "L", state: s2 },
];
const f = stateChainFindings(shots, { scene_setups: null });
assert.equal(f.filter((x) => x.severity === "blocker").length, 1, JSON.stringify(f));
assert.match(f[0].message, /accesorios de @elian/);
const fixed = [{ ...shots[0], state: { ...s1, end: { characters: [{ ref: "@elian", position: "de pie junto al banco", accessories: [] }] } } }, shots[1]];
assert.deepEqual(stateChainFindings(fixed, { scene_setups: null }), [], "quitárselas en el end del 1 lo justifica");
// Otra escena sin continues_previous_scene: no se compara.
assert.deepEqual(stateChainFindings([shots[0], { ...shots[1], scene_id: "S2" }], { scene_setups: null }), []);
assert.equal(stateChainFindings([shots[0], { ...shots[1], scene_id: "S2" }], { scene_setups: [{ scene_id: "S2", layout: "", lighting: "", environment: [], continues_previous_scene: true }] }).filter((x) => /accesorios/.test(x.message)).length, 1, "escena encadenada: sí");

// Lista de comprobación
const setup = { scene_id: "S1", layout: "ventana arriba a la derecha", lighting: "neón cian", environment: [] };
const items = stateChecklist({ state: { ...s1, forbidden_changes: ["quitarse las gafas"] }, keyframe: { url: "https://x/k.png", prompt: "", source: "scene_master" } }, setup);
const keys = items.map((i) => i.check);
for (const k of ["keyframe", "identity:@elian", "look:@elian", "accessory:@elian:0", "hand:@elian:right", "prop:@lampara", "layout", "lighting", "forbidden:0"]) assert.ok(keys.includes(k), k);
assert.ok(!keys.includes("hand:@elian:left"), "mano vacía no se comprueba");
assert.ok(defaultForbidden(s1).some((x) => /gafas/.test(x)));

// Gate del fotograma
const prev = { scene_id: "S1", location_id: "L" };
assert.match(keyframeGate({ transition: "cut", scene_id: "S1", location_id: "L", order_index: 1, keyframe: null }, prev) ?? "", /no tiene fotograma/);
assert.match(keyframeGate({ transition: "cut", scene_id: "S1", location_id: "L", order_index: 1, keyframe: { url: "u", prompt: "", source: "scene_master" } }, prev) ?? "", /no está aprobado/);
assert.equal(keyframeGate({ transition: "cut", scene_id: "S1", location_id: "L", order_index: 1, keyframe: { url: "u", prompt: "", source: "scene_master", approved_at: "x" } }, prev), null);
assert.equal(keyframeGate({ transition: "continue", scene_id: "S1", location_id: "L", order_index: 1, keyframe: null }, prev), null, "caso A no lo necesita");
// Disposición (26-12-2026): cámara de la escena, vista con delante/fondo y orden, posiciones respecto a los
// muebles, eje con la misma cámara y bloqueo antes de rodar.
{
  const camSetup = { scene_id: "S1", layout: "Mirando a la ventana: banco delante de ella", lighting: "neón", environment: [], cameras: [{ id: "A", position: "junto a la puerta, mirando a la ventana" }, { id: "B", position: "junto a la ventana, mirando a la puerta" }] };
  const node = { scene_setups: [camSetup] };
  const oren = { ...elian, ref: "@oren", accessories: [], hands: { left: "vacía", right: "vacía" }, position: "de pie entre el banco y la puerta" };
  const base: ShotState = { characters: [{ ...elian, position: "de pie entre el banco y la puerta, junto a su extremo izquierdo" }, oren], props: [], environment: [], allowed_changes: [], forbidden_changes: [] };
  const view = { camera: "A", foreground: "@elian y @oren", midground: "el banco", background: "la ventana", left_to_right: ["@elian", "@oren"] };
  const mk = (order: number, state: ShotState | null, transition: "cut" | "continue" = "cut") => ({ node_id: "n", order_index: order, scene_id: "S1", transition, location_id: "L", state, shot_type: "Plano medio" });

  const noView = stateChainFindings([mk(0, base)], node);
  assert.ok(noView.some((x) => x.severity === "blocker" && /falta la cámara/.test(x.message)), JSON.stringify(noView));
  const badCam = stateChainFindings([mk(0, { ...base, view: { ...view, camera: "Z" } })], node);
  assert.ok(badCam.some((x) => x.severity === "blocker" && /«Z» no es de la escena/.test(x.message)));
  const missing = stateChainFindings([mk(0, { ...base, view: { ...view, left_to_right: ["@elian"] } })], node);
  assert.ok(missing.some((x) => x.severity === "blocker" && /izquierda a derecha.*@oren/.test(x.message)));
  const noBack = stateChainFindings([mk(0, { ...base, view: { ...view, background: "" } })], node);
  assert.ok(noBack.some((x) => x.severity === "blocker" && /background/.test(x.message)));
  assert.deepEqual(stateChainFindings([mk(0, { ...base, view })], node), [], "plano bien situado");

  assert.equal(frameRelativePosition("sentado tras el banco, a la izquierda del cuadro"), "izquierda del cuadro");
  assert.equal(frameRelativePosition("en primer plano"), "primer plano");
  assert.equal(frameRelativePosition("de pie entre el banco y la puerta"), null);
  const framed = stateChainFindings([mk(0, { ...base, view, characters: [{ ...base.characters[0], position: "a la izquierda del cuadro" }, oren] })], node);
  assert.ok(framed.some((x) => x.severity === "warning" && /se apoya en el cuadro/.test(x.message)));

  // Eje: misma cámara y orden invertido sin moverse → aviso; con otra cámara (contraplano), no.
  const swapped = { ...view, left_to_right: ["@oren", "@elian"] };
  const axis = stateChainFindings([mk(0, { ...base, view }), mk(1, { ...base, view: swapped })], node);
  assert.ok(axis.some((x) => x.severity === "warning" && /se cruza el eje/.test(x.message)), JSON.stringify(axis));
  assert.ok(!stateChainFindings([mk(0, { ...base, view }), mk(1, { ...base, view: { ...swapped, camera: "B" } })], node).some((x) => /eje/.test(x.message)));
  // Si el anterior acaba con el orden cambiado (end.view), no hay cruce.
  const moved = { ...base, view, end: { view: { left_to_right: ["@oren", "@elian"] } } };
  assert.ok(!stateChainFindings([mk(0, moved), mk(1, { ...base, view: swapped })], node).some((x) => /eje/.test(x.message)));
  assert.deepEqual(endState(moved).view?.left_to_right, ["@oren", "@elian"], "endState aplica end.view");

  // Bloqueo antes de rodar: solo en episodios con decorados.
  assert.deepEqual(continuityGateFindings([mk(0, null)], { scene_setups: null }), [], "serie antigua: no bloquea");
  const gate = continuityGateFindings([mk(0, null), { ...mk(1, { ...base, view }), scene_id: "S2" }], node);
  assert.ok(gate.some((x) => x.order === 0 && /falta su estado/.test(x.message)));
  assert.ok(gate.some((x) => x.order === 1 && /no tiene decorado/.test(x.message)));
  const noCams = continuityGateFindings([mk(0, { ...base, view })], { scene_setups: [{ ...camSetup, cameras: [] }] });
  assert.ok(noCams.some((x) => x.severity === "blocker" && /no tiene cámaras situadas/.test(x.message)));
  assert.deepEqual(continuityGateFindings([mk(0, { ...base, view })], node), []);

  // Lista de comprobación: punto «view» con la cámara situada.
  const items2 = stateChecklist({ state: { ...base, view }, keyframe: null }, camSetup);
  const v = items2.find((i) => i.check === "view");
  assert.ok(v);
  assert.match(v!.expected, /Desde la cámara A \(junto a la puerta, mirando a la ventana\): delante, @elian y @oren; en medio, el banco; al fondo, la ventana; de izquierda a derecha: @elian, @oren\./);
  assert.match(viewTextEs(view, null), /^Desde la cámara A: /);
  assert.ok(defaultForbidden(base).some((x) => /ningún mueble ni objeto/.test(x)));
  // Las reglas fijas no contradicen la acción (26-12-2026: «la luz no cambia» frente a «el núcleo late»).
  assert.ok(defaultForbidden(base).includes("la luz de la escena no cambia"));
  const pulse = defaultForbidden(base, ["el núcleo ámbar de la pantalla late más fuerte con cada imagen"]);
  assert.ok(!pulse.includes("la luz de la escena no cambia"));
  assert.ok(pulse.some((x) => /solo cambia el efecto de luz que describe la acción/.test(x)));
  const goggles = defaultForbidden(base, ["@elian se sube las gafas a la frente"]);
  assert.ok(goggles.some((x) => /@elian lleva gafas negras, puestas, salvo lo que la acción le haga a la vista/.test(x)), JSON.stringify(goggles));
  assert.ok(!goggles.some((x) => /no se quita ni cambia: gafas/.test(x)));
  assert.ok(defaultForbidden(base, ["@oren camina hasta la puerta"]).some((x) => /no se quita ni cambia: gafas/.test(x)), "otra acción no toca las gafas");
}
console.log("storyboard-state OK");
