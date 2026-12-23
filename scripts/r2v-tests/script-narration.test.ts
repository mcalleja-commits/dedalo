// La voz en off del guion (on_screen:false) se completa como línea de narración del plano que cubre su beat,
// una sola vez por episodio, aunque el Director no la pase. Ejecutar: node --no-warnings scripts/r2v-tests/script-narration.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { scriptNarrationsFor } = await import("@/lib/script-room/narration");
const script = {
  scenes: [
    { id: "S1", beats: [
      { id: "S1.B1", action: "x", seconds: 3, dialogue: [{ speaker: "narrador", text: "Kael, herrero de Breval.", on_screen: false }] },
      { id: "S1.B2", action: "y", seconds: 3, dialogue: [{ speaker: "eira", text: "Esta noche el rey…", on_screen: true }] },
    ] },
    { id: "S2", beats: [{ id: "S2.B1", action: "z", seconds: 4, dialogue: [
      { speaker: "narrador", text: "Hace mil años.", on_screen: false },
      { speaker: "narrador", text: "Los guiaba Aeron.", on_screen: false },
    ] }] },
  ],
} as never;

const taken = new Set<string>();
const a = scriptNarrationsFor(script, ["S1.B1", "S1.B2"], taken);
assert.deepEqual(a.map((d) => d.text), ["Kael, herrero de Breval."], "solo narración, no el diálogo en cuadro");
assert.equal(scriptNarrationsFor(script, ["S1.B1"], taken).length, 0, "no duplica si otro plano cubre el mismo beat");
const pre = new Set(["hace mil anos"]);
assert.deepEqual(scriptNarrationsFor(script, ["S2.B1"], pre).map((d) => d.text), ["Los guiaba Aeron."], "respeta las ya pasadas (sin tildes ni puntuación)");
assert.equal(scriptNarrationsFor(null, ["S1.B1"], new Set()).length, 0);
assert.equal(scriptNarrationsFor(script, null, new Set()).length, 0);
console.log("script-narration OK");
