// Tests de la forma de enviar el FOTOGRAMA INICIAL de un "continue" por modelo (registro R2V
// `firstFrame`, `effectiveFirstFrameMode`, `placeFirstFrame`) y del reintento con la forma segura
// (`firstFrameFallbackPatch`). Sin red. Ejecutar:
//   node --no-warnings scripts/r2v-tests/first-frame.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Job } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";

register("./_alias-loader.mjs", import.meta.url);

const { getR2VModel, effectiveFirstFrameMode, defaultFirstFrameMode, R2V_REGISTRY } = await import("@/lib/r2v/registry");
const { placeFirstFrame } = await import("@/lib/jobs/submit");
const { firstFrameFallbackPatch } = await import("@/lib/jobs/first-frame-fallback");

const FRAME = "https://cdn.example/prev-last.jpg";
const REFS = ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"];
const entry = (id: string) => {
  const e = getR2VModel(id);
  assert.ok(e, `falta la entrada ${id}`);
  return e!;
};
const base = (extra: Partial<JobPayload> = {}): JobPayload => ({ prompt: "SCENE: dojo.", frame_image_url: FRAME, generation_mode: "r2v", ...extra });

// 1) Todas las entradas tienen una forma conocida.
for (const e of Object.values(R2V_REGISTRY)) {
  assert.ok(["image", "image_tagged", "in_refs", "wiro_input_image"].includes(defaultFirstFrameMode(e)), e.id);
}

// 2) Wiro con referencias en `inputImage` (Seedance 2.5, Muse, HappyWan): detrás de las referencias.
for (const id of ["seedance_25_vulcano_wiro", "muse_video_2_vulcano_wiro", "happywan_r2v_vulcano_wiro", "minimax_h3_r2v_vulcano_wiro"]) {
  const e = entry(id);
  assert.equal(effectiveFirstFrameMode(e), "in_refs", id);
  const out = placeFirstFrame(base({ reference_images: REFS }), e, "vulcano_wiro");
  assert.deepEqual(out.reference_images, [...REFS, FRAME], id);
  assert.equal(out.frame_image_url, undefined, id);
  assert.equal(out.first_frame_mode, "in_refs", id);
  const tag = e.image!.template.replace("{n}", String(REFS.length + e.image!.start));
  assert.ok(String(out.prompt).startsWith(`${tag} is the first frame of the video`), `${id}: ${out.prompt}`);
  assert.ok(String(out.prompt).endsWith("SCENE: dojo."), id);
}

// 3) Kling 4.0 (referencias en `inputImageReference`): `inputImage` en extra_params, por TextToVideo, y el
//    prompt dice qué etiqueta es (Kling numera los fotogramas detrás de las referencias).
{
  const e = entry("kling_v4_ref_vulcano_wiro");
  assert.equal(effectiveFirstFrameMode(e), "wiro_input_image");
  const out = placeFirstFrame(base({ extra_params: { inputImageReference: REFS } }), e, "vulcano_wiro");
  assert.deepEqual((out.extra_params as Record<string, unknown>).inputImage, [FRAME]);
  assert.deepEqual((out.extra_params as Record<string, unknown>).inputImageReference, REFS);
  assert.equal(out.frame_image_url, undefined);
  if (e.framesTaggedAfterRefs) assert.ok(String(out.prompt).startsWith("@image_3 is the first frame"), String(out.prompt));
  // Sin referencias: el ImageToVideo de siempre (inputImage = image).
  const plain = placeFirstFrame(base(), e, "vulcano_wiro");
  assert.equal(plain.frame_image_url, FRAME);
  // Reintento con la forma segura: detrás de las referencias, en su lista de extra_params.
  const safe = placeFirstFrame(base({ extra_params: { inputImageReference: REFS } }), e, "vulcano_wiro", "in_refs");
  assert.deepEqual((safe.extra_params as Record<string, unknown>).inputImageReference, [...REFS, FRAME]);
  assert.equal((safe.extra_params as Record<string, unknown>).inputImage, undefined);
}

// 4) OpenRouter: `image` (frame_images) solo si está verificado; sin verificar, la forma segura.
{
  const e = entry("seedance_25_vulcano_openrouter");
  assert.equal(defaultFirstFrameMode(e), "image");
  assert.equal(effectiveFirstFrameMode(e), "in_refs");
  assert.equal(effectiveFirstFrameMode({ ...e, firstFrameVerified: "prueba" }), "image");
  const kept = placeFirstFrame(base({ reference_images: REFS }), { ...e, firstFrameVerified: "prueba" }, "vulcano_openrouter");
  assert.equal(kept.frame_image_url, FRAME);
  assert.deepEqual(kept.reference_images, REFS);
  assert.equal(kept.first_frame_mode, "image");
  // Hailuo 3 rechaza fotogramas + referencias juntos: siempre con las referencias.
  assert.equal(defaultFirstFrameMode(entry("hailuo_3_vulcano_openrouter")), "in_refs");
}

// 5) Grok por xAI directo: `<IMAGE_0>` lo resuelve el compilador; `placeFirstFrame` no lo toca.
{
  const e = entry("grok_imagine_video_15_xai_direct");
  assert.equal(effectiveFirstFrameMode(e), "image_tagged");
  const out = placeFirstFrame(base({ reference_images: REFS }), e, "xai_direct");
  assert.equal(out.frame_image_url, FRAME);
}

// 6) Sin hueco en el máximo de imágenes: se queda en `image`.
{
  const e = entry("muse_video_2_vulcano_wiro");
  const full = Array.from({ length: e.image!.max! }, (_, i) => `https://cdn.example/r${i}.jpg`);
  const out = placeFirstFrame(base({ reference_images: full }), e, "vulcano_wiro");
  assert.equal(out.frame_image_url, FRAME);
  assert.equal(out.first_frame_mode, "image");
}

// 7) Reintento: una vez, solo si la forma usada no era la segura, nunca por un fallo de red.
{
  const job = { id: "j1", kind: "video", payload: { prompt: "x" }, attempts: 1 } as unknown as Job;
  const debug = { first_frame_mode: "image", first_frame_fallback: true };
  const patch = firstFrameFallbackPatch(job, debug, "pexit=1");
  assert.equal(patch?.status, "queued");
  assert.equal((patch?.payload as Record<string, unknown>).first_frame_override, "in_refs");
  assert.equal(firstFrameFallbackPatch(job, debug, "fetch failed (ConnectTimeout)"), null);
  assert.equal(firstFrameFallbackPatch(job, { first_frame_mode: "in_refs", first_frame_fallback: false }, "pexit=1"), null);
  const retried = { ...job, payload: { prompt: "x", first_frame_override: "in_refs" } } as unknown as Job;
  assert.equal(firstFrameFallbackPatch(retried, debug, "pexit=1"), null);
}

console.log("first-frame: OK");
