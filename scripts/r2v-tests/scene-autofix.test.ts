// Repaso interno de la planificación (src/lib/scene-autofix.ts): validación de lo que propone el corrector
// y qué hallazgos se intentan arreglar en el clip. La llamada al modelo no se prueba aquí (sin LLM en tests).
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { cleanTimeline, fixableFindings } = await import("@/lib/scene-autofix");

// 1) Tramos: de 0 a la duración, sin solapes; si no, se queda el original (null).
{
  const ok = cleanTimeline([{ from: 3, to: 8, action: "b" }, { from: 0, to: 3, action: "a" }], 8);
  assert.deepEqual(ok?.map((b) => b.action), ["a", "b"], "se ordenan");
  assert.equal(cleanTimeline([{ from: 1, to: 8, action: "a" }], 8), null, "no empieza en 0");
  assert.equal(cleanTimeline([{ from: 0, to: 6, action: "a" }], 8), null, "no llega al final");
  assert.equal(cleanTimeline([{ from: 0, to: 5, action: "a" }, { from: 4, to: 8, action: "b" }], 8), null, "se solapan");
  assert.equal(cleanTimeline("no", 8), null, "no es una lista");
  console.log("scene-autofix 1: OK");
}

// 2) Se corrigen los hallazgos del revisor y los fijos de contenido; no los que no son del clip.
{
  const f = (source: "review" | "compiler", message: string) => ({ severity: "warning" as const, source, message, where: null, fix: null });
  const qa = {
    shot_id: "s", order: 0, review_status: "ok" as const, review: null, prompt: "",
    blockers: [f("compiler", "Falta la hoja de referencia de Kael.")],
    warnings: [
      f("review", "La cámara se detiene dos veces."),
      f("compiler", "la frase de Lyanna necesita ~3.6 s y acaba en 3.9 s, dentro del tramo siguiente: alarga este tramo o acorta la frase."),
      f("compiler", "Kael no tiene voz asignada."),
    ],
  };
  const got = fixableFindings(qa).map((x) => x.message);
  assert.equal(got.length, 2, JSON.stringify(got));
  assert.ok(got.some((m) => m.includes("se detiene dos veces")));
  assert.ok(got.some((m) => m.includes("acorta la frase")));
  console.log("scene-autofix 2: OK");
}

// 3) Estado que propone el corrector (26-12-2026): mismos personajes, sin @alias nuevos, vista completa.
{
  const { cleanState } = await import("@/lib/scene-autofix");
  const old = {
    characters: [{ ref: "@elian", look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "tras el banco" }],
    props: [], environment: [], allowed_changes: ["se levanta"], forbidden_changes: [],
    view: { camera: "A", foreground: "el banco", background: "la ventana", left_to_right: ["@elian"] },
  };
  const allowed = new Set(["elian", "taller"]);
  const fixedPos = cleanState({ ...old, characters: [{ ...old.characters[0], position: "de pie entre el banco y la puerta" }], view: { ...old.view, foreground: "@elian", midground: "el banco", background: "la ventana" } }, old, allowed);
  assert.equal(fixedPos?.characters[0].position, "de pie entre el banco y la puerta");
  assert.equal(fixedPos?.view?.midground, "el banco");
  assert.equal(fixedPos?.view?.camera, "A", "la cámara se conserva");
  assert.equal(cleanState({ ...old, characters: [{ ...old.characters[0], ref: "@oren" }] }, old, allowed), null, "otro personaje");
  assert.equal(cleanState({ ...old, characters: [] }, old, allowed), null, "quita personajes");
  assert.equal(cleanState({ ...old, allowed_changes: ["@oren entra"] }, old, allowed), null, "@alias nuevo");
  assert.equal(cleanState({ ...old, view: { camera: "A", foreground: "x" } }, old, allowed), null, "vista incompleta");
  assert.equal(cleanState("no", old, allowed), null);
  // Lo que no manda se conserva.
  const kept = cleanState({ characters: [{ ref: "elian" }] }, old, allowed);
  assert.deepEqual(kept?.characters[0], { ...old.characters[0], emotion: null });
  assert.deepEqual(kept?.allowed_changes, ["se levanta"]);
  console.log("scene-autofix 3: OK");
}

// 4) Los fallos de decorado de la escena (sin decorado, sin cámaras) son del Director, no del clip; los de
// estado y vista del plano sí los corrige.
{
  const f = (message: string) => ({ severity: "blocker" as const, source: "compiler" as const, message, where: "CONTINUITY", fix: null });
  const qa = {
    shot_id: "s", order: 0, review_status: "ok" as const, review: null, prompt: "", warnings: [],
    blockers: [
      f("Plano 1: su escena S1 no tiene decorado (set_scene_setup con layout, cameras y lighting)."),
      f("Plano 1: la escena S1 no tiene cámaras situadas (set_scene_setup cameras)."),
      f("Plano 1: la cámara «Z» no es de la escena S1 (A, B)."),
      f("Plano 1: falta en el orden de izquierda a derecha (state.view.left_to_right): @oren."),
    ],
  };
  const got = fixableFindings(qa).map((x) => x.message);
  assert.deepEqual(got, ["Plano 1: falta en el orden de izquierda a derecha (state.view.left_to_right): @oren."]);
  console.log("scene-autofix 4: OK");
}

// 5) withContinuityGate añade los fallos de continuidad al QA del clip, sin duplicarlos.
{
  const { withContinuityGate } = await import("@/lib/scene-qa");
  const node = { id: "n", scene_setups: [{ scene_id: "S1", layout: "x", lighting: "y", environment: [], cameras: [{ id: "A", position: "p" }] }] };
  const shots = [{ id: "s0", node_id: "n", order_index: 0, scene_id: "S1", transition: "cut", location_id: null, state: null }];
  const qa = [{ shot_id: "s0", order: 0, review_status: "ok" as const, review: null, prompt: "", blockers: [], warnings: [] }];
  const graph = { shots, nodes: [node] } as never;
  withContinuityGate(qa as never, graph);
  withContinuityGate(qa as never, graph);
  assert.equal(qa[0].blockers.length, 1, JSON.stringify(qa[0].blockers));
  assert.match((qa[0].blockers[0] as { message: string }).message, /falta su estado/);
  console.log("scene-autofix 5: OK");
}
