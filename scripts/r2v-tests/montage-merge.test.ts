// mergeMontageAssets: al reconstruir el montaje se conservan ids y audios de los tramos que no cambian.
// Ejecutar: node --no-warnings scripts/r2v-tests/montage-merge.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { mergeMontageAssets } = await import("@/lib/montage/timeline");
const asset = { url: "https://x/a.mp3", duration_seconds: 3, created_at: "t" };
const base = { version: 1, clips: [], titles: [], subtitles: [], updated_at: "t" };
const prev = { ...base,
  narration: [{ id: "n_old", from: 0, to: 3, line_id: "L1", text: "Hola.", speaker: "narrador", asset }],
  ambience: [{ id: "a_old", from: 0, to: 20, scene_id: "S1", prompt: "forge", asset }],
  music: [{ id: "m_old", from: 0, to: 20, scene_ids: ["S1"], cue_id: "cue_1", prompt: "calm 20s", asset, fade_in: 1 }],
  mix: { ducking: false } } as never;
const next = { ...base,
  narration: [{ id: "n_new", from: 0, to: 3, line_id: "L1", text: "Hola.", speaker: "narrador" }, { id: "n2", from: 5, to: 7, line_id: "L2", text: "Otra.", speaker: "narrador" }],
  ambience: [{ id: "a_new", from: 0, to: 22, scene_id: "S1", prompt: "forge" }],
  music: [{ id: "m_new", from: 0, to: 22, scene_ids: ["S1"], cue_id: "cue_1", prompt: "calm 22s" }],
  mix: null } as never;
const { montage, kept } = mergeMontageAssets(next, prev);
assert.equal(montage.narration[0].id, "n_old"); assert.ok(montage.narration[0].asset);
assert.equal(montage.narration[1].id, "n2"); assert.ok(!montage.narration[1].asset);
assert.equal(montage.ambience[0].id, "a_old"); assert.ok(montage.ambience[0].asset, "mismo prompt: se conserva aunque cambie la duración (va en bucle)");
assert.equal(montage.music[0].id, "m_new"); assert.ok(!montage.music[0].asset, "la música cambia de duración (prompt distinto): no se reutiliza");
assert.equal(kept, 2);
assert.deepEqual(montage.mix, { ducking: false });
assert.equal(mergeMontageAssets(next, null).kept, 0);
console.log("montage-merge OK");

// Recortes manuales: se conservan al reconstruir (plano 25 del E1 cortado a 3 s).
{
  const mk = (out: number) => ({ version: 1, clips: [{ shot_id: "p25", in: 0, out, speed: 1, gain_db: 0 }], titles: [], subtitles: [], narration: [], ambience: [], music: [], mix: null, updated_at: "" });
  const kept = mergeMontageAssets(mk(4) as never, mk(3) as never).montage.clips[0];
  if (kept.out !== 3) throw new Error(`el recorte manual se pierde (${kept.out})`);
  const longer = mergeMontageAssets(mk(4) as never, mk(6) as never).montage.clips[0];
  if (longer.out !== 4) throw new Error("un recorte más largo que el clip nuevo no vale");
  console.log("montage-merge: recortes manuales conservados OK");
}

// Clip regenerado (otra URL): el recorte del vídeo anterior no vale, aunque quepa (clip 18 de «Fuera de
// su tiempo»: de 6 a 8 s, y el montaje lo seguía cortando a 6).
{
  const mk = (out: number, src: string | null) => ({ version: 1, clips: [{ shot_id: "p18", in: 0, out, speed: 1, gain_db: 0, src_url: src }], titles: [], subtitles: [], narration: [], ambience: [], music: [], mix: null, updated_at: "" });
  const regen = mergeMontageAssets(mk(8, "https://x/nuevo.mp4") as never, mk(6, "https://x/viejo.mp4") as never).montage.clips[0];
  if (regen.out !== 8) throw new Error(`un clip regenerado conserva el recorte viejo (${regen.out})`);
  const same = mergeMontageAssets(mk(8, "https://x/a.mp4") as never, mk(5.2, "https://x/a.mp4") as never).montage.clips[0];
  if (same.out !== 5.2) throw new Error("el recorte del mismo clip se pierde");
  console.log("montage-merge: clip regenerado sin recorte viejo OK");
}
