// Encuadre estructurado del plano (src/lib/framing.ts) y sus avisos en la cadena de estados.
// Ejecutar: node --no-warnings scripts/r2v-tests/framing.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { SceneSetup, ShotState } from "@/lib/types";
register("./_alias-loader.mjs", import.meta.url);
const { framingLabel, parseFraming, framingSentence, framingFindings } = await import("@/lib/framing");
const { stateChainFindings } = await import("@/lib/storyboard/state");

// Etiqueta ↔ estructura
const f = { size: "plano_medio_corto" as const, angle: "contrapicado" as const, side: "tres_cuartos" as const };
assert.equal(framingLabel(f), "Plano medio corto · contrapicado · tres cuartos");
assert.deepEqual(parseFraming(framingLabel(f)), f);
assert.deepEqual(parseFraming("Plano general"), { size: "plano_general", angle: null, side: null });
assert.equal(parseFraming("medium shot, bajo"), null, "texto libre antiguo: no es encuadre estructurado");
assert.equal(parseFraming(null), null);
assert.match(framingSentence(f)!, /^medium close-up \(from the chest up\), low angle, looking up, three-quarter angle$/);

// Avisos
const st = (camera: string, ltr: string[] = []): ShotState => ({
  characters: ltr.map((ref) => ({ ref, look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "junto a la mesa del centro" })),
  props: [], environment: [], allowed_changes: [], forbidden_changes: [],
  view: { camera, foreground: "x", background: "y", left_to_right: ltr },
});
const shot = (i: number, shot_type: string | null, camera = "A", scene = "S1", transition: "cut" | "continue" = "cut") => ({ order_index: i, scene_id: scene, shot_type, transition, state: st(camera) });

const sinEncuadre = framingFindings([shot(0, null)]);
assert.equal(sinEncuadre.length, 1);
assert.match(sinEncuadre[0].message, /falta el encuadre/);

const iguales = framingFindings([shot(0, "Plano medio"), shot(1, "Plano medio", "B"), shot(2, "Plano medio", "C")]);
assert.ok(iguales.some((x) => /ningún plano abierto/.test(x.message)), JSON.stringify(iguales));
assert.ok(iguales.some((x) => /los 3 planos son «Plano medio»/.test(x.message)), JSON.stringify(iguales));

const variada = framingFindings([shot(0, "Plano general"), shot(1, "Plano medio", "B"), shot(2, "Primer plano", "C")]);
assert.deepEqual(variada, [], "escena variada y con plano abierto: sin avisos");

const salto = framingFindings([shot(0, "Plano medio · a la altura de los ojos"), shot(1, "Plano medio · a la altura de los ojos", "A")]);
assert.ok(salto.some((x) => /parece un salto/.test(x.message)), JSON.stringify(salto));
assert.deepEqual(framingFindings([shot(0, "Plano medio"), shot(1, "Plano medio", "A", "S1", "continue")]), [], "un continue no es un salto");
assert.deepEqual(framingFindings([shot(0, "Plano medio"), shot(1, "Plano medio", "B")]), [], "otra cámara: no es un salto");
assert.deepEqual(framingFindings([shot(0, "Plano medio"), shot(1, "Primer plano", "A")]), [], "otro tamaño: no es un salto");

// Cámaras enfrentadas de la hoja: el orden de izquierda a derecha se invierte.
const setup: SceneSetup = {
  scene_id: "S1", layout: "mapa", lighting: "neón", environment: [],
  cameras: [
    { id: "A", position: "general", view_index: 1, view_url: "https://x/1.jpg" },
    { id: "B", position: "inversa", view_index: 2, view_url: "https://x/2.jpg" },
    { id: "C", position: "izquierda", view_index: 3, view_url: "https://x/3.jpg" },
  ],
};
const node = { scene_setups: [setup] };
const two = (i: number, camera: string, ltr: string[], shot_type = i === 0 ? "Plano general" : "Plano medio") =>
  ({ node_id: "n", order_index: i, scene_id: "S1", transition: "cut" as const, location_id: "L", shot_type, state: st(camera, ltr) });
const mal = stateChainFindings([two(0, "A", ["@elian", "@oren"]), two(1, "B", ["@elian", "@oren"])], node);
assert.ok(mal.some((x) => /tiene que invertirse/.test(x.message)), JSON.stringify(mal));
const bien = stateChainFindings([two(0, "A", ["@elian", "@oren"]), two(1, "B", ["@oren", "@elian"])], node);
assert.ok(!bien.some((x) => /invertirse/.test(x.message)), JSON.stringify(bien));
const noOpuesta = stateChainFindings([two(0, "A", ["@elian", "@oren"]), two(1, "C", ["@elian", "@oren"])], node);
assert.ok(!noOpuesta.some((x) => /invertirse/.test(x.message)), "A y C no están enfrentadas");
// Los avisos de encuadre llegan por la cadena de estados en un episodio con decorados.
assert.ok(stateChainFindings([{ ...two(0, "A", []), shot_type: null }], node).some((x) => /falta el encuadre/.test(x.message)));
assert.ok(!stateChainFindings([{ ...two(0, "A", []), shot_type: null }], { scene_setups: null }).some((x) => /encuadre/.test(x.message)), "episodios antiguos sin decorados: sin avisos");

console.log("framing: OK");
