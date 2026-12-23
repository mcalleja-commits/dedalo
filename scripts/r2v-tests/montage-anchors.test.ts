// Rótulos, música y ambientes anclados a sus planos (montage/anchors.ts). Caso real del E1 (22-12-2026):
// al poner un plano a 0,8×, el rótulo «BREVAL · ESA MISMA NOCHE» y el cambio de música salían 1,5 s antes
// de su escena. Sin red. Ejecutar: node --no-warnings scripts/r2v-tests/montage-anchors.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { anchorItems, retimeAnchored } = await import("@/lib/montage/anchors");
import type { EpisodeMontage } from "../../src/lib/types.ts";

const clip = (id: string, out: number) => ({ shot_id: id, in: 0, out, speed: 1, gain_db: 0 });
const base: EpisodeMontage = {
  version: 1,
  // Escena A: a1 (0-6) a2 (6-12) · Escena B: b1 (12-16) b2 (16-22)
  clips: [clip("a1", 6), clip("a2", 6), clip("b1", 4), clip("b2", 6)],
  titles: [{ id: "t", from: 12, to: 15, text: "BREVAL · ESA MISMA NOCHE", kind: "place_time", position: "top" }],
  subtitles: [],
  narration: [],
  ambience: [{ id: "amb", from: 12, to: 22, prompt: "forge", scene_id: "B", kind: "bed" }],
  music: [{ id: "mus", from: 10.5, to: 22, prompt: "theme", scene_ids: ["B"] }],
  mix: { ducking: true, loudness_lufs: -14, burn_subtitles: true },
  updated_at: "",
} as EpisodeMontage;

const anchored = anchorItems(base);
assert.deepEqual(anchored.titles[0].start_anchor, { shot_id: "b1", offset: 0 });
assert.deepEqual(anchored.music[0].start_anchor, { shot_id: "b1", offset: -1.5 }, "preludio: anclado a la escena que anuncia, 1,5 s antes del corte");
assert.deepEqual(anchored.music[0].end_anchor, { shot_id: "b2", offset: 0 });

// a2 pasa a 0,8×: 6 s → 7,5 s. Todo lo de detrás se retrasa 1,5 s.
const slowed = { ...anchored, clips: anchored.clips.map((c) => (c.shot_id === "a2" ? { ...c, speed: 0.8 } : c)) };
const r = retimeAnchored(slowed);
assert.equal(r.titles[0].from, 13.5, "el rótulo entra con su escena");
assert.equal(r.titles[0].to, 16.5, "y dura lo mismo");
assert.deepEqual([r.ambience[0].from, r.ambience[0].to], [13.5, 23.5], "el ambiente cambia en el corte");
assert.deepEqual([r.music[0].from, r.music[0].to], [12, 23.5], "la música conserva su preludio de 1,5 s");

// Plano del rótulo recortado a 2 s: el rótulo no pasa a la escena siguiente.
const trimmed = retimeAnchored({ ...anchored, clips: anchored.clips.map((c) => (c.shot_id === "b1" ? { ...c, out: 2 } : c)) });
assert.deepEqual([trimmed.titles[0].from, trimmed.titles[0].to], [12, 14], "acaba con su plano");

// Sin anclas (montajes antiguos): no se toca nada.
assert.deepEqual(retimeAnchored(slowed === anchored ? base : { ...base, clips: slowed.clips }).titles[0].from, 12);
console.log("✓ rótulos, música y ambientes siguen a sus planos al cambiar recortes o velocidades");
