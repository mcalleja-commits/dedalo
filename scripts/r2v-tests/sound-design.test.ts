// Diseño de sonido del montaje: impactos detectados en el vídeo, respuesta del diseñador (LLM) y
// conservación de ambientes al reconstruir. Sin red ni ffmpeg. QA E1, 22-12-2026.
// Ejecutar: node --no-warnings scripts/r2v-tests/sound-design.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { impactsFromLuma } = await import("@/lib/montage/audio-analysis");
const { parseSoundPrompts } = await import("@/lib/montage/sound-design");
const { mergeMontageAssets } = await import("@/lib/montage/timeline");

// Brillo medio por fotograma del plano 1 del E1 (24 fps): dos martillazos con chispas.
{
  const luma = [68.29, 68.37, 68.38, 68.44, 69.65, 71.14, 71.3, 75.55, 75.46, 74.2, 73.72, 72.0, 70.05, 68.45, 68.45, 68.58, 68.7, 69.43, 70.31, 71.31, 72.04, 76.32, 77.24, 76.8, 75.73, 74.6, 73.85, 73.34, 72.74, 72.5, ...Array(66).fill(72)];
  assert.deepEqual(impactsFromLuma(luma, 24), [0.29, 0.88]);
  assert.deepEqual(impactsFromLuma(Array(96).fill(70), 24), [], "imagen estable: sin impactos");
  console.log("✓ impactos: los dos martillazos del plano 1 a 0,29 y 0,88 s");
}

// Respuesta del diseñador de sonido.
{
  assert.deepEqual(parseSoundPrompts('{"bed": "embers crackling, bellows", "impact": null}'), { bed: "embers crackling, bellows", impact: null });
  assert.deepEqual(parseSoundPrompts('Aquí va: {"bed": null, "impact": "single hammer strike"}'), { bed: null, impact: "single hammer strike" });
  assert.equal(parseSoundPrompts("sin json"), null);
  console.log("✓ respuesta del diseñador de sonido");
}

// Reconstruir: el ambiente con las mismas notas conserva id; su audio solo si el prompt no cambió.
{
  const amb = (prompt: string, src: string | null, asset: boolean) => ({ id: asset ? "old" : "new", scene_id: "s1", kind: "bed" as const, from: 0, to: 20, prompt, source_text: src, gain_db: -14, asset: asset ? { url: "a.mp3", duration_seconds: 20, created_at: "" } : null });
  const base = { version: 1, clips: [], titles: [], subtitles: [], narration: [], music: [], mix: null, updated_at: "" };
  const prevOld = { ...base, ambience: [amb("Martillazos sobre el yunque, brasas", null, true)] };
  const next = { ...base, ambience: [amb("embers crackling, bellows", "Martillazos sobre el yunque, brasas", false)] };
  const r = mergeMontageAssets(next as never, prevOld as never).montage.ambience[0];
  assert.equal(r.id, "old", "mismo tramo");
  assert.equal(r.asset, null, "el audio viejo (con martillazos) no vale para el prompt nuevo");
  const prevSame = { ...base, ambience: [{ ...amb("embers crackling, bellows", "Martillazos sobre el yunque, brasas", true) }] };
  assert.ok(mergeMontageAssets(next as never, prevSame as never).montage.ambience[0].asset, "mismo prompt: conserva el audio");
  console.log("✓ al reconstruir, el ambiente conserva su audio solo si el prompt no cambia");
}

console.log("sound-design: OK");
