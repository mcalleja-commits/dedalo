// Tests del detector gratuito de cortes escondidos (src/lib/hidden-cuts.ts). Sin red ni FFmpeg:
// series de `scdet` reales del clip 1 de «Puño de Tormenta» E1 (23-12-2026). Ejecutar:
//   node --no-warnings scripts/r2v-tests/hidden-cuts.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { findHiddenCuts, parseSceneScores } = await import("@/lib/hidden-cuts");

const FPS = 24;
// Toma de 14 s casi quieta (0,05-0,15) con dos sucesos reales del clip:
// - 0,83 s: el puñetazo (3,61) con los fotogramas de al lado moviéndose (0,39 / 0,92): NO es un corte.
// - 8,83 s: la roca vuelve a estar entera (4,72) con los vecinos quietos (0,06 / 0,12): SÍ es un corte.
const scores = Array.from({ length: 14 * FPS }, (_, i) => ({ t: i / FPS, score: 0.05 + (i % 3) * 0.04 }));
const put = (t: number, vals: number[]) => {
  const i = Math.round(t * FPS);
  vals.forEach((v, k) => (scores[i - 2 + k].score = v));
};
put(0.833, [0.194, 0.386, 3.611, 0.923, 0.717]);
put(8.833, [0.057, 0.061, 4.715, 0.118, 0.144]);

assert.deepEqual(findHiddenCuts(scores), [8.83]);

// Toma continua: ningún aviso.
assert.deepEqual(findHiddenCuts(scores.map((s) => ({ ...s, score: Math.min(s.score, 1) }))), []);

// Principio y final no cuentan (el primer fotograma siempre "cambia").
const edge = scores.map((s) => ({ ...s, score: 0.05 }));
edge[1].score = 50;
assert.deepEqual(findHiddenCuts(edge), []);

// Lectura del fichero de `metadata=mode=print`.
const parsed = parseSceneScores("frame:0    pts:0       pts_time:0\nlavfi.scd.score=0.000\nframe:1    pts:512     pts_time:0.041667\nlavfi.scd.score=4.715\n");
assert.deepEqual(parsed, [{ t: 0, score: 0 }, { t: 0.041667, score: 4.715 }]);

console.log("hidden-cuts: OK");
