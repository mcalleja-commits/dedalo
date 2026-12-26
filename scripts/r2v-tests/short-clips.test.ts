// Clips cortos (26-12-2026): aviso de plan_shots para clips de más de 6 s que el diálogo no justifica.
// Ejecutar: node --no-warnings scripts/r2v-tests/short-clips.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { longClipWarning, SHORT_CLIP_MAX_S } = await import("@/lib/director/tool-groups/shots");

assert.equal(SHORT_CLIP_MAX_S, 6);
assert.equal(longClipWarning(5, 0, 4), null, "5 s: bien");
assert.equal(longClipWarning(6, 2, 4), null, "6 s: bien");
assert.match(longClipWarning(9, 0, 4)!, /dura 9 s; mejor 5-6 s/, "9 s sin diálogo: aviso");
assert.match(longClipWarning(9, 3, 4)!, /Pártelo/, "9 s con una frase corta: aviso");
assert.equal(longClipWarning(8, 5.6, 4), null, "una frase que no cabe en 6 s justifica 8 s");
assert.equal(longClipWarning(8, 0, 8), null, "si el mínimo del modelo es 8 s, no se avisa");
console.log("short-clips: OK");
