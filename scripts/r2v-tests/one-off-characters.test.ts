// Personajes sin ficha (regla del 23-12-2026): ficha solo para quien sale en VARIOS planos; el puntual
// (un solo plano) va descrito con palabras y habla con la voz del modelo. Ejecutar:
//   node --no-warnings scripts/r2v-tests/one-off-characters.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { oneOffCharacterWarnings } = await import("@/lib/director/one-off-characters");
const { compileShot } = await import("@/lib/r2v/compiler");
const { makeGraph, makeShot, makeLine, maria } = await import("./_fixtures");

// 1) Recuento por planos.
{
  const w = oneOffCharacterWarnings(new Map([["Guardia", new Set([3])], ["Kuro", new Set([2, 5])]]));
  assert.equal(w.length, 2);
  assert.match(w[0], /«Kuro» sale en 2 planos \(clips 2, 5\) y no tiene ficha: créala/);
  assert.match(w[1], /Personajes puntuales.*Guardia \(clip 3\)/);
  assert.deepEqual(oneOffCharacterWarnings(new Map()), []);
}

// 2) El diálogo de un puntual no bloquea un clip con voces de referencia; la narración suelta, sí.
{
  const m = maria;
  const shot = makeShot({ description: "@maria habla con un guardia corpulento a la derecha.", character_ids: [m.id], audio_mode: "references" });
  const lines = [
    makeLine({ shot_id: shot.id, character_id: m.id, text: "Déjame pasar.", order_index: 0 }),
    makeLine({ shot_id: shot.id, character_id: null, speaker: "Guardia", kind: "dialogue", text: "Nadie entra.", order_index: 1 }),
  ];
  const graph = makeGraph({ characters: [m], shots: [shot], lines });
  const node = graph.nodes[0];
  const c = compileShot({ graph, node, shot, lines, modelId: "muse_video_2_vulcano_wiro", previousShotLastFrameUrl: null });
  assert.ok(!c.blockers.some((b) => /no tiene\s+personaje|no tienen personaje/.test(b)), JSON.stringify(c.blockers));
  assert.ok(c.prompt.includes('Guardia says: "Nadie entra."'), c.prompt);

  const narr = [...lines, makeLine({ shot_id: shot.id, character_id: null, kind: "narration", text: "Era tarde.", order_index: 2 })];
  const c2 = compileShot({ graph: { ...graph, lines: narr }, node, shot, lines: narr, modelId: "muse_video_2_vulcano_wiro", previousShotLastFrameUrl: null });
  assert.ok(c2.blockers.some((b) => /Una frase no tiene personaje/.test(b)), JSON.stringify(c2.blockers));
}

console.log("one-off-characters: OK");
