// Tests del guion del clip como un solo texto (src/lib/clip-script.ts): ida y vuelta, frases bajo su
// tramo, voz en off, errores y qué frases se conservan. Ejecutar:
//   node --no-warnings scripts/r2v-tests/clip-script.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { serializeClipScript, parseClipScript, planLineChanges } = await import("@/lib/clip-script");
const { makeGraph, makeShot, makeLine, maria, beekeeper, narrador } = await import("./_fixtures");

const graph = makeGraph({ characters: [maria, beekeeper, narrador] });
const shot = makeShot({
  duration_seconds: 8,
  description: "Plano medio de @maria y @beekeeper junto a la colmena.",
  timeline: [
    { from: 4, to: 8, action: "@beekeeper contesta moviendo los labios" },
    { from: 0, to: 4, action: "@maria dice algo mirando la miel" },
  ],
  last_frame_context: "@maria sonríe con el tarro en la mano.",
  sound: "Zumbido de abejas.",
  on_screen_text: null,
});
const lines = [
  makeLine({ id: "l1", order_index: 0, beat_index: 0, character_id: maria.id, speaker: "Maria", text: "Mira cuánta miel." }),
  makeLine({ id: "l2", order_index: 1, beat_index: 1, character_id: beekeeper.id, speaker: "Beekeeper", text: "Ha sido un buen año.", direction: "orgulloso", audio_url: "https://x/a.mp3" }),
  makeLine({ id: "l3", order_index: 2, beat_index: 1, kind: "narration", character_id: narrador.id, speaker: "Narrador", text: "Y así empezó todo." }),
];
const timings = [
  { line_id: "l1", start: 0.3, end: 2 },
  { line_id: "l2", start: 4.2, end: 6 },
  { line_id: "l3", start: 6.3, end: 7.8 },
];

// 1. Serializa en orden: escena, tramos ordenados con sus frases debajo, secciones finales.
const text = serializeClipScript(shot, lines, graph, timings);
assert.match(text, /^ESCENA\nPlano medio de @maria/);
assert.ok(text.indexOf("[0–4 s] @maria dice") < text.indexOf("MARIA: Mira cuánta miel."));
assert.ok(text.indexOf("MARIA: Mira") < text.indexOf("[4–8 s]"));
assert.match(text, /BEEKEEPER \(orgulloso\): Ha sido un buen año\./);
assert.match(text, /NARRADOR: Y así empezó todo\./);
assert.match(text, /ASÍ TERMINA\n@maria sonríe/);
assert.match(text, /SONIDO\nZumbido de abejas\./);

// 2. Ida y vuelta sin cambios: mismos campos y ninguna frase tocada.
const back = parseClipScript(text, graph, 8);
assert.deepEqual(back.errors, []);
assert.equal(back.description, shot.description);
assert.deepEqual(back.timeline, [
  { from: 0, to: 4, action: "@maria dice algo mirando la miel" },
  { from: 4, to: 8, action: "@beekeeper contesta moviendo los labios" },
]);
assert.equal(back.last_frame_context, shot.last_frame_context);
assert.equal(back.sound, shot.sound);
assert.equal(back.on_screen_text, null);
assert.equal(back.lines[2].kind, "narration");
const none = planLineChanges(lines, back.lines);
assert.deepEqual(none, { update: [], create: [], remove: [] });

// 3. Editar: nombre sin acentos/minúsculas, comillas, voz en off, tramo que se pasa de la duración,
//    acción en varias líneas, una frase nueva y otra borrada.
const edited = `ESCENA
Plano medio de @maria.

[0-4 s] @maria dice algo
mirando la miel
maria: «Mira cuánta miel.»
[4 – 9 s] @beekeeper responde
Beekeeper (voz en off, cansado): Otro año más.

ASI TERMINA
@maria sola.
RÓTULO
GRECIA`;
const p = parseClipScript(edited, graph, 8);
assert.deepEqual(p.errors, []);
assert.equal(p.timeline?.[0].action, "@maria dice algo mirando la miel");
assert.equal(p.timeline?.[1].to, 8, "se recorta a la duración del clip");
assert.equal(p.lines.length, 2);
assert.equal(p.lines[0].text, "Mira cuánta miel.");
assert.deepEqual([p.lines[1].kind, p.lines[1].direction], ["narration", "cansado"]);
assert.equal(p.sound, null);
assert.equal(p.on_screen_text, "GRECIA");
const ch = planLineChanges(lines, p.lines);
assert.equal(ch.update.length, 1, "l1 sigue igual; l2 cambia de texto");
assert.equal(ch.update[0].id, "l2");
assert.equal(ch.update[0].data.audio_url, null, "el audio de una frase cambiada se descarta");
assert.deepEqual(ch.remove, ["l3"]);
assert.equal(ch.create.length, 0);

// 4. Errores: personaje inexistente en mayúsculas y tramos que se pisan. Un «Plano medio:» es escena.
const bad = parseClipScript("ESCENA\nPlano medio: dos personas.\n[0–4 s] x\nPEPE: hola\n[3–6 s] y", graph, 8);
assert.equal(bad.description, "Plano medio: dos personas.");
assert.ok(bad.errors.some((e) => e.includes("PEPE")));
assert.ok(bad.errors.some((e) => e.includes("se pisan")));

console.log("clip-script: OK");
