// Tests del MODO del clip: Omni Reference (r2v, por defecto) y Start & end frame (first_last).
// Sin red: el envío a Vulcano se captura con un `fetch` falso. Ejecutar:
//   node --no-warnings scripts/r2v-tests/clip-mode.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Shot, SeriesGraph } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";

register("./_alias-loader.mjs", import.meta.url);

process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";
process.env.DEDALO_VIDEO_MODEL_SOURCE = "json";

const { resolveClipMode, clipModesFor, planClipFrames, buildShotJobData, estimateShotCost } = await import("@/lib/production");
const { getJsonVideoCapabilities } = await import("@/lib/models/video-source");
const { compileShot } = await import("@/lib/r2v/compiler");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { VulcanoVideoProvider } = await import("@/lib/providers/vulcano");
const { makeGraph, makeShot, node } = await import("./_fixtures");
const { reconcileContinuity } = await import("@/lib/continuity");

const video = getJsonVideoCapabilities();
const caps = { video, image: [], audio: [], video_source: "json" as const };
const capsOf = (provider: string, model: string) => video.find((p) => p.provider === provider)!.models.find((m) => m.model === model)!;
const GROK = capsOf("grok", "grok_imagine_video_15");
const WIRO_SEEDANCE_REF = capsOf("wiroai", "bytedance/seedance-2-5-reference");
// Kling 4.5 Preview: el único de la lista blanca sin referencias (solo primer y último fotograma).
const KLING_45 = capsOf("wiroai", "klingai/kling-v4-5-preview");

// 1) Modos que ofrece cada modelo: Omni Reference siempre; Start & end frame según el JSON.
assert.deepEqual(clipModesFor(GROK), ["r2v", "first_last"]);
assert.deepEqual(clipModesFor(WIRO_SEEDANCE_REF), ["r2v"]);
assert.deepEqual(GROK.generation_modes, ["r2v", "first_last"]);
assert.deepEqual(WIRO_SEEDANCE_REF.generation_modes, ["r2v"]);

// 2) Modo efectivo: valores antiguos → Omni Reference; first_last solo si el modelo lo admite.
for (const m of [null, undefined, "t2v", "i2v", "r2v"] as const) assert.equal(resolveClipMode({ generation_mode: m }, GROK), "r2v");
assert.equal(resolveClipMode({ generation_mode: "first_last" }, GROK), "first_last");
assert.equal(resolveClipMode({ generation_mode: "first_last" }, WIRO_SEEDANCE_REF), "r2v");
assert.equal(resolveClipMode({ generation_mode: "first_last" }, null), "first_last"); // sin catálogo: lo guardado

// 3) Plan de fotogramas.
{
  // Omni Reference, corte, modelo CON referencias: sin fotograma (solo referencias).
  const p = planClipFrames({ transition: "cut" }, { modelCaps: GROK, provider: "grok", model: "grok_imagine_video_15" });
  assert.deepEqual([p.mode, p.composeFrame, p.fromPreviousShot], ["r2v", false, false]);
  // Omni Reference, corte, modelo SIN referencias en Dedalo: fotograma compuesto desde las fichas.
  const q = planClipFrames({ transition: "cut" }, { modelCaps: KLING_45, provider: "wiroai", model: "klingai/kling-v4-5-preview" });
  assert.equal(q.composeFrame, true);
  // Omni Reference encadenado: último fotograma del anterior, nunca compuesto.
  const r = planClipFrames({ transition: "continue" }, { modelCaps: KLING_45, provider: "wiroai", model: "klingai/kling-v4-5-preview", hasPreviousShot: true });
  assert.deepEqual([r.composeFrame, r.fromPreviousShot], [false, true]);
  // Primer plano "continue" (sin anterior): se trata como corte.
  const s = planClipFrames({ transition: "continue" }, { modelCaps: GROK, provider: "grok", model: "grok_imagine_video_15", hasPreviousShot: false });
  assert.equal(s.fromPreviousShot, false);
  // Start & end frame: faltan las dos en un corte; en un continue el inicio sale del anterior.
  const t = planClipFrames({ generation_mode: "first_last", transition: "cut" }, { modelCaps: GROK });
  assert.deepEqual(t.missing, ["fotograma inicial", "fotograma final"]);
  const u = planClipFrames({ generation_mode: "first_last", transition: "continue", end_frame_url: "https://x/end.png" }, { modelCaps: GROK, hasPreviousShot: true });
  assert.deepEqual([u.fromPreviousShot, u.missing.length, u.composeFrame], [true, 0, false]);
}

// Grafo de dos planos: A (ya generado, con su último fotograma) y B (encadenado).
const shotA = makeShot({ id: "shot_a", order_index: 0, transition: "cut", provider: "grok", model: "grok_imagine_video_15", last_frame_url: "https://x/a-last.png", clip_video_url: "https://x/a.mp4" });
function graphWith(b: Partial<Shot>): SeriesGraph {
  return makeGraph({ shots: [shotA, makeShot({ id: "shot_b", order_index: 1, provider: "grok", model: "grok_imagine_video_15", ...b })] });
}
const shotB = (g: SeriesGraph) => g.shots.find((s) => s.id === "shot_b")!;

// Repo falso de solo lectura para resolveR2VPayload.
function fakeRepo(g: SeriesGraph) {
  return {
    getGraph: async () => g,
    listShots: async () => g.shots,
    updateShot: async (_id: string, patch: Partial<Shot>) => ({ ...shotB(g), ...patch }),
    updateCharacter: async () => null,
  } as never;
}
const job = (payload: JobPayload) => ({ id: "job_1", series_id: "series_1", kind: "video", shot_id: "shot_b", provider: "grok", model: "grok_imagine_video_15", payload }) as never;

// 3b) Plano antiguo sin @menciones: no tendría referencias que enviar → se compone el fotograma.
{
  const g = graphWith({ transition: "cut", description: "Plano general del colmenar al amanecer." });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  assert.equal(d.payload.frame_source, "composed");
  assert.ok(estimateShotCost(shotB(g), g, caps).frame_cost_usd > 0);
  // En el envío, recoge el fotograma que compuso el job de imagen previo (no existía al encolar).
  const composed = { ...g, shots: g.shots.map((x) => (x.id === "shot_b" ? { ...x, start_frame_url: "https://x/composed.png" } : x)) };
  const res = await resolveR2VPayload(fakeRepo(composed), job(d.payload as JobPayload), d.payload as JobPayload);
  assert.equal(res.payload.frame_image_url, "https://x/composed.png");
}

// 4) Job de vídeo: Omni Reference en un corte NO arrastra un fotograma compuesto antiguo; no cobra fotograma.
{
  const g = graphWith({ transition: "cut", start_frame_url: "https://x/old-frame.png" });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  assert.equal(d.payload.generation_mode, "r2v");
  assert.equal(d.payload.frame_image_url, null);
  assert.equal(d.payload.frame_source, "none");
  assert.equal(estimateShotCost(shotB(g), g, caps).frame_cost_usd, 0);
}
// 5) Job de vídeo: Start & end frame lleva inicio + final y no depende del anterior si hay inicio propio.
{
  const g = graphWith({ transition: "continue", generation_mode: "first_last", start_frame_url: "https://x/start.png", end_frame_url: "https://x/end.png" });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  assert.equal(d.payload.generation_mode, "first_last");
  assert.equal(d.payload.frame_image_url, "https://x/start.png");
  assert.equal(d.payload.last_frame, "https://x/end.png");
  assert.equal(d.payload.depends_on_shot_id, null);
  // Sin inicio y encadenado: espera al anterior.
  const g2 = graphWith({ transition: "continue", generation_mode: "first_last", end_frame_url: "https://x/end.png" });
  assert.equal(buildShotJobData("video", { shot: shotB(g2), graph: g2, caps }).payload.depends_on_shot_id, "shot_a");
  // Modelo sin Start & end frame: se genera en Omni Reference aunque esté guardado.
  const g3 = graphWith({ provider: "wiroai", model: "bytedance/seedance-2-5-reference", generation_mode: "first_last", end_frame_url: "https://x/end.png" });
  const d3 = buildShotJobData("video", { shot: shotB(g3), graph: g3, caps });
  assert.equal(d3.payload.generation_mode, "r2v");
  assert.equal(d3.payload.last_frame, undefined);
}

// 6) Compilador en Start & end frame: las MISMAS referencias y etiquetas que Omni Reference (siempre),
//    empezando en <IMAGE_0> (el inicio va aparte, en `image`) y sin la frase de pose mantenida.
{
  const g = graphWith({ transition: "continue", generation_mode: "first_last" });
  const c = compileShot({ graph: g, node, shot: shotB(g), lines: [], modelId: "grok_imagine_video_15_vulcano", previousShotLastFrameUrl: "https://x/a-last.png", firstLast: true });
  assert.equal(c.blockers.length, 0);
  assert.ok(/<IMAGE_0> is /.test(c.prompt), c.prompt);
  assert.ok(!/holding the exact pose/i.test(c.prompt), c.prompt);
  assert.ok(/Beekeeper|Maria|María/i.test(c.prompt), "los @alias se sustituyen por el nombre");
  const flRefs = (c.payload as Record<string, unknown>).reference_images as unknown[];
  assert.ok(Array.isArray(flRefs) && flRefs.length > 0, "Start & end frame también lleva las referencias");
  assert.ok(!JSON.stringify(flRefs).includes("a-last.png"), "el fotograma anterior no se cuela entre las referencias");
  // Omni Reference del mismo plano sí lleva referencias.
  const r = compileShot({ graph: g, node, shot: { ...shotB(g), generation_mode: "r2v" }, lines: [], modelId: "grok_imagine_video_15_vulcano", previousShotLastFrameUrl: "https://x/a-last.png" });
  assert.ok(Array.isArray((r.payload as Record<string, unknown>).reference_images));
  assert.ok(/holding the exact pose/i.test(r.prompt), "Omni Reference encadenado sí pide mantener la pose");
  assert.ok(/<IMAGE_\d>/.test(r.prompt), "Omni Reference sí etiqueta las referencias");
}

// 7) Envío real (resolveR2VPayload).
{
  const g = graphWith({ transition: "cut", generation_mode: "first_last", start_frame_url: "https://x/start.png", end_frame_url: "https://x/end.png" });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  const res = await resolveR2VPayload(fakeRepo(g), job(d.payload as JobPayload), d.payload as JobPayload);
  assert.equal(res.blockedMessage, undefined);
  assert.equal(res.payload.frame_image_url, "https://x/start.png");
  assert.equal(res.payload.last_frame, "https://x/end.png");
  assert.ok(Array.isArray(res.payload.reference_images) && (res.payload.reference_images as unknown[]).length > 0, "las referencias van siempre");
  assert.equal(res.debug.mode, "first_last");
  // Sin imagen final: bloqueado, sin llamar a nadie.
  const g2 = graphWith({ transition: "cut", generation_mode: "first_last", start_frame_url: "https://x/start.png" });
  const d2 = buildShotJobData("video", { shot: shotB(g2), graph: g2, caps });
  const res2 = await resolveR2VPayload(fakeRepo(g2), job(d2.payload as JobPayload), d2.payload as JobPayload);
  assert.match(res2.blockedMessage ?? "", /fotograma final/);
  // Omni Reference en un corte: va sin fotograma (TextToVideo con referencias).
  const g3 = graphWith({ transition: "cut", start_frame_url: "https://x/old-frame.png" });
  const d3 = buildShotJobData("video", { shot: shotB(g3), graph: g3, caps });
  const res3 = await resolveR2VPayload(fakeRepo(g3), job(d3.payload as JobPayload), d3.payload as JobPayload);
  assert.equal(res3.payload.frame_image_url ?? null, null);
  assert.ok(Array.isArray(res3.payload.reference_images));
}

// 7b) Start & end frame con un modelo SIN compilador R2V (ruta legacy): mismos inicio y final; sin
// imagen inicial propia en un "continue", recoge el último fotograma del anterior.
{
  const g = graphWith({ provider: "openrouter", model: "bytedance/seedance-2.0", transition: "continue", generation_mode: "first_last", end_frame_url: "https://x/end.png" });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  assert.equal(d.payload.generation_mode, "first_last");
  const res = await resolveR2VPayload(fakeRepo(g), job(d.payload as JobPayload), d.payload as JobPayload);
  assert.equal(res.blockedMessage, undefined);
  assert.equal(res.payload.frame_image_url, "https://x/a-last.png");
  assert.equal(res.payload.last_frame, "https://x/end.png");
  // Con imagen de inicio elegida, manda esa (aunque encadene).
  const g2 = graphWith({ provider: "openrouter", model: "bytedance/seedance-2.0", transition: "continue", generation_mode: "first_last", start_frame_url: "https://x/elegida.png", end_frame_url: "https://x/end.png" });
  const d2 = buildShotJobData("video", { shot: shotB(g2), graph: g2, caps });
  const res2 = await resolveR2VPayload(fakeRepo(g2), job(d2.payload as JobPayload), d2.payload as JobPayload);
  assert.equal(res2.payload.frame_image_url, "https://x/elegida.png");
}

// 8) Cuerpo que llega a Vulcano: ImageToVideo con `image` + `last_frame`; en Wiro también inputImageLast.
{
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: 1 } } }), { status: 200 });
  }) as typeof fetch;
  const origLog = console.log;
  console.log = () => {};
  try {
    const provider = new VulcanoVideoProvider();
    await provider.submit({ prompt: "p", generation_mode: "first_last", frame_image_url: "https://x/s.png", last_frame: "https://x/e.png", vulcano_provider: "grok", model: "grok_imagine_video_15", duration_seconds: 6, resolution: "480p", aspect_ratio: "9:16" });
    await provider.submit({ prompt: "p", generation_mode: "first_last", frame_image_url: "https://x/s.png", last_frame: "https://x/e.png", vulcano_provider: "wiroai", model: "wiroai_dynamic", router_model: "klingai/kling-v4-reference", duration_seconds: 6, resolution: "720p", aspect_ratio: "9:16" });
    await provider.submit({ prompt: "p", generation_mode: "r2v", vulcano_provider: "grok", model: "grok_imagine_video_15", reference_images: ["https://x/ref.png"], duration_seconds: 6, resolution: "480p", aspect_ratio: "9:16" });
  } finally {
    globalThis.fetch = realFetch;
    console.log = origLog;
  }
  assert.match(calls[0].url, /model\/ImageToVideo$/);
  assert.equal(calls[0].body.image, "https://x/s.png");
  assert.equal(calls[0].body.last_frame, "https://x/e.png");
  assert.match(calls[1].url, /model\/ImageToVideo$/);
  assert.deepEqual(calls[1].body.extra_params, { inputImageLast: "https://x/e.png" });
  assert.match(calls[2].url, /model\/TextToVideo$/);
  assert.equal(calls[2].body.image, undefined);
}

// 9) Continuidad: en Omni Reference fija `start_frame_url` = último fotograma del anterior; en Start &
// end frame no pisa la imagen elegida; un corte no comparte frontera.
{
  const a = makeShot({ id: "a", order_index: 0, last_frame_url: "https://x/a-last.png" });
  const omni = makeShot({ id: "b", order_index: 1, transition: "continue", start_frame_url: "https://x/viejo.png", clip_video_url: "https://x/b.mp4" });
  const up = reconcileContinuity([a, omni]);
  assert.deepEqual(up, [{ shot_id: "b", patch: { start_frame_url: "https://x/a-last.png", clip_stale: true } }]);
  const fl = makeShot({ id: "b", order_index: 1, transition: "continue", generation_mode: "first_last", start_frame_url: "https://x/elegida.png" });
  assert.deepEqual(reconcileContinuity([a, fl]), []);
  const cut = makeShot({ id: "b", order_index: 1, transition: "cut" });
  assert.deepEqual(reconcileContinuity([a, cut]), []);
}

// 9) Coste por resolución: Seedance 2.5 Reference de Wiro a 480p usa su precio medido (~0,104 $/s), no
//    el de 720p (0,23 $/s), que hacía que la estimación saliera más del doble de lo real.
{
  const g480 = graphWith({ provider: "wiroai", model: "bytedance/seedance-2-5-reference", resolution: "480p", duration_seconds: 10 });
  const e480 = estimateShotCost(shotB(g480), g480, caps);
  assert.ok(Math.abs((e480.video_cost_usd ?? 0) - 1.04) < 0.001, JSON.stringify(e480));
  const g720 = graphWith({ provider: "wiroai", model: "bytedance/seedance-2-5-reference", resolution: "720p", duration_seconds: 10 });
  assert.ok(Math.abs((estimateShotCost(shotB(g720), g720, caps).video_cost_usd ?? 0) - 2.3) < 0.001);
}

console.log("clip-mode.test.ts OK");
