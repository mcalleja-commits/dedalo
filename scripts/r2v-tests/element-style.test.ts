// Tests del ESTILO de la serie en los prompts de imagen de elementos (retratos, hojas, maestras).
// Sin red. Ejecutar:
//   node --no-warnings scripts/r2v-tests/element-style.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { VisualStyleSpec } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);

const { isPhotorealStyle, withSeriesStyle, seriesVisualStyleText } = await import("@/lib/production");

const ANIME: VisualStyleSpec = {
  medium: "1990s shonen anime TV cel animation, clean bold black lineart, flat colour fills",
  palette: "turquoise and white marble",
  light: "bright Mediterranean sun",
  texture: "flat 2D finish",
  references: "90s TV anime",
  identity: "mythic Greece drawn like a 90s anime",
  avoid: "Photorealism, live-action look, 35mm photographic look",
};
const PHOTO: VisualStyleSpec = { ...ANIME, medium: "photorealistic cinematic live action, 35mm film still", avoid: null };

// 1) Detección del medio: el "avoid" con la palabra Photorealism no convierte en foto una serie anime.
assert.equal(isPhotorealStyle({ visual_style_spec: ANIME, visual_style: null }), false);
assert.equal(isPhotorealStyle({ visual_style_spec: PHOTO, visual_style: null }), true);
assert.equal(isPhotorealStyle({ visual_style_spec: null, visual_style: null }), true, "sin estilo: comportamiento histórico (foto)");
assert.equal(isPhotorealStyle(null), true);

// 2) withSeriesStyle añade el estilo completo y, en series dibujadas, la nota anti-foto.
const anime = { visual_style_spec: ANIME, visual_style: null };
const out = withSeriesStyle("A professional location reference sheet.", anime);
assert.ok(out.includes(`Visual style of the whole series, mandatory: ${seriesVisualStyleText(anime)}`));
assert.ok(out.includes("NOT a photograph and NOT a 3D render"));

// 3) No duplica si el prompt ya lo lleva; sin estilo, no toca nada.
assert.equal(withSeriesStyle(out, anime), out);
assert.equal(withSeriesStyle("x", { visual_style_spec: null, visual_style: null }), "x");

// 4) Serie fotorrealista: lleva el estilo, pero sin la nota anti-foto.
const photoOut = withSeriesStyle("Portrait.", { visual_style_spec: PHOTO, visual_style: null });
assert.ok(photoOut.includes("Visual style of the whole series"));
assert.ok(!photoOut.includes("NOT a photograph"));

console.log("element-style: OK");
