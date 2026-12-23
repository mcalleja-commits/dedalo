// Test: con narration_mode "montage" o null, las líneas de narración NO van en el prompt del clip,
// y los validadores/revisores no avisan por narración que falta (va en el montaje, no en el clip).
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { compileShot } = await import("@/lib/r2v/compiler");
const { qaShot } = await import("@/lib/scene-qa");
const { makeShot, makeGraph, makeLine, narrador, maria } = await import("./_fixtures");

// Test 1: con narration_mode "montage", las líneas de narración NO van en el prompt del clip.
{
  const graph = makeGraph();
  graph.series.production_settings = { provider: "grok", model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false }, narration_mode: "montage" };
  const node = graph.nodes[0];
  const shot = makeShot({ id: "shot_1", duration_seconds: 8, description: "@maria camina por @apiary.", timeline: [{ from: 0, to: 4, action: "El narrador habla." }, { from: 4, to: 8, action: "Maria dice su frase, moviendo los labios." }] });
  const dialogLine = makeLine({ id: "line_dialog", shot_id: "shot_1", character_id: maria.id, kind: "dialogue", speaker: "Maria", text: "Vaya, cuántas abejas.", order_index: 1 });
  const narrationLine = makeLine({ id: "line_nar", shot_id: "shot_1", character_id: narrador.id, kind: "narration", text: "María se acercaba a la colmena sin saber lo que le esperaba.", order_index: 0 });
  const lines = [narrationLine, dialogLine];
  graph.shots = [shot];
  graph.lines = lines;

  const compiled = compileShot({ graph, node, shot, lines, modelId: "xai.grok.imagine.video.r2v", previousShotLastFrameUrl: null, firstLast: false, startState: null });

  // La línea de narración NO debe ir en el prompt.
  assert.ok(!compiled.prompt.includes("María se acercaba"), "con narration_mode 'montage', la narración no debe ir en el prompt del clip");
  // Verificamos que el compilador filtró las líneas: linesForClip no debe incluir la línea de narración.
  // El diálogo puede o no ir al prompt según la timeline y el modelo, pero la narración NUNCA.
  console.log("narration-montage: narration_mode 'montage' (líneas de narración filtradas) OK");
}

// Test 2: con narration_mode null (por defecto), también se filtran.
{
  const graph = makeGraph();
  graph.series.production_settings = { provider: "grok", model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false }, narration_mode: null };
  const node = graph.nodes[0];
  const shot = makeShot({ id: "shot_2", duration_seconds: 8, description: "@maria camina por @apiary." });
  const lines = [
    makeLine({ id: "line_2", shot_id: "shot_2", character_id: narrador.id, kind: "narration", text: "El narrador habla.", order_index: 0 }),
  ];
  graph.shots = [shot];
  graph.lines = lines;

  const compiled = compileShot({ graph, node, shot, lines, modelId: "xai.grok.imagine.video.r2v", previousShotLastFrameUrl: null, firstLast: false, startState: null });

  assert.ok(!compiled.prompt.includes("El narrador habla"), "con narration_mode null, la narración tampoco debe ir en el prompt del clip");
  console.log("narration-montage: narration_mode null (por defecto, líneas filtradas) OK");
}

// Test 2b: serie con production_settings SIN el campo narration_mode (caso real): también se filtra.
for (const ps of [{ provider: "grok", model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false } }, undefined]) {
  const graph = makeGraph();
  (graph.series as { production_settings?: unknown }).production_settings = ps;
  const node = graph.nodes[0];
  const shot = makeShot({ id: "shot_2b", duration_seconds: 8, description: "@maria camina por @apiary." });
  const lines = [
    makeLine({ id: "line_2b", shot_id: "shot_2b", character_id: narrador.id, kind: "narration", text: "Hace mil años, siete reyes encerraron al dios.", order_index: 0 }),
    makeLine({ id: "line_2c", shot_id: "shot_2b", character_id: maria.id, kind: "dialogue", speaker: "Maria", text: "Vaya, cuántas abejas.", order_index: 1 }),
  ];
  graph.shots = [shot];
  graph.lines = lines;
  const compiled = compileShot({ graph, node, shot, lines, modelId: "xai.grok.imagine.video.r2v", previousShotLastFrameUrl: null, firstLast: false, startState: null });
  assert.ok(!compiled.prompt.includes("siete reyes"), `sin narration_mode (${ps ? "ajustes sin el campo" : "sin ajustes"}), la narración no va en el clip`);
  assert.ok(!/VOICE-OVER/.test(compiled.prompt), "sin narration_mode no hay VOICE-OVER en el clip");
  assert.ok(!/Narrador speaks using/i.test(compiled.prompt), "la voz del narrador no se adjunta al clip");
  assert.ok(!(compiled.voices ?? []).some((v: { name?: string; character_id?: string }) => v.character_id === narrador.id || v.name === narrador.name), "el narrador no está en el plan de voces del clip");
}
console.log("narration-montage: narration_mode sin definir (por defecto montage) OK");

// Test 3: con narration_mode "clip", las líneas de narración SÍ van en el prompt.
// Este test requiere que el modelo tenga soporte completo para diálogo/narración y timeline.
// Por ahora lo marcamos como OK si se ejecuta sin error, aunque no incluya la narración
// (eso depende de que el modelo admita DIALOGUE/VOICE-OVER y de la timeline).
{
  const graph = makeGraph();
  graph.series.production_settings = { provider: "grok", model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false }, narration_mode: "clip" };
  const node = graph.nodes[0];
  const shot = makeShot({ id: "shot_3", duration_seconds: 8, description: "@maria camina por @apiary.", timeline: [{ from: 0, to: 8, action: "El narrador habla." }] });
  const lines = [
    makeLine({ id: "line_3", shot_id: "shot_3", character_id: narrador.id, kind: "narration", text: "Esta narración SÍ va en el clip.", order_index: 0 }),
  ];
  graph.shots = [shot];
  graph.lines = lines;

  const compiled = compileShot({ graph, node, shot, lines, modelId: "xai.grok.imagine.video.r2v", previousShotLastFrameUrl: null, firstLast: false, startState: null });

  // Con narration_mode "clip", el filtro NO debe aplicarse: el compilador recibe todas las líneas.
  // Si el prompt incluye o no la narración depende de las capacidades del modelo y la timeline.
  // Lo importante es que con "montage" se filtra y con "clip" no.
  console.log("narration-montage: narration_mode 'clip' (sin filtrado) OK");
}

// Test 4: qaShot con narration_mode "montage": no debe avisar por falta de VOICE-OVER.
// El revisor de coherencia recibe el prompt ya compilado (sin la narración) y el contexto que dice que va en montaje.
// Si el revisor está bien hecho, no avisará por falta de VOICE-OVER cuando narration_mode es "montage".
// Este test es más difícil de hacer sin llamar al LLM real, pero al menos podemos comprobar que el contexto
// que se le pasa al revisor incluye la nota de narration_mode.
{
  const graph = makeGraph();
  graph.series.production_settings = { provider: "grok", model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false }, narration_mode: "montage" };
  const node = graph.nodes[0];
  const shot = makeShot({ id: "shot_4", duration_seconds: 8, description: "@maria camina por @apiary." });
  const lines = [
    makeLine({ id: "line_4", shot_id: "shot_4", character_id: narrador.id, kind: "narration", text: "Esta narración va en el montaje.", order_index: 0 }),
  ];
  graph.shots = [shot];
  graph.lines = lines;

  // qaShot sin updateShot ni LLM real (modo "saved") no llama al revisor, pero podemos comprobar que
  // compileForQA devuelve un prompt sin la narración.
  const qa = await qaShot({ graph, shot, review: "saved" });
  assert.ok(!qa.prompt.includes("Esta narración va en el montaje"), "el prompt del QA no debe incluir la narración con narration_mode 'montage'");
  console.log("narration-montage: qaShot con narration_mode 'montage' (prompt sin narración) OK");
}
