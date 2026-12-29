// Tests de la continuidad entre clips encadenados (src/lib/continuity-check.ts) y de su uso en el
// envío (resolveR2VPayload). Sin red ni LLM (DEDALO_LLM sin definir = modo demo). Ejecutar:
//   node --no-warnings scripts/r2v-tests/continuity-check.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Shot, SeriesGraph } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";

register("./_alias-loader.mjs", import.meta.url);

delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";
process.env.DEDALO_VIDEO_MODEL_SOURCE = "json";

const { startStateFor, parseJsonObject } = await import("@/lib/continuity-check");
const { buildShotJobData } = await import("@/lib/production");
const { getJsonVideoCapabilities } = await import("@/lib/models/video-source");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { makeGraph, makeShot } = await import("./_fixtures");

const caps = { video: getJsonVideoCapabilities(), image: [], audio: [], video_source: "json" as const };
const FRAME = "https://x/a-last.png";
const shotA = makeShot({
  id: "shot_a", order_index: 0, transition: "cut", provider: "grok", model: "grok_imagine_video_15",
  last_frame_url: FRAME, clip_video_url: "https://x/a.mp4",
  last_frame_context: "@maria sentada a la izquierda de la mesa; queda UNA manzana en el plato.",
});
function graphWith(b: Partial<Shot>, extra: Partial<SeriesGraph> = {}): SeriesGraph {
  return makeGraph({
    shots: [shotA, makeShot({ id: "shot_b", order_index: 1, provider: "grok", model: "grok_imagine_video_15", transition: "continue", description: "@maria muerde la manzana.", ...b })],
    ...extra,
  });
}
const shotB = (g: SeriesGraph) => g.shots.find((s) => s.id === "shot_b")!;
function fakeRepo(g: SeriesGraph, saved: Partial<Shot>[] = []) {
  return {
    getGraph: async () => g,
    listShots: async () => g.shots,
    updateShot: async (_id: string, patch: Partial<Shot>) => (saved.push(patch), { ...shotB(g), ...patch }),
    updateCharacter: async () => null,
  } as never;
}
const job = (payload: JobPayload) => ({ id: "job_1", series_id: "series_1", kind: "video", shot_id: "shot_b", provider: "grok", model: "grok_imagine_video_15", payload }) as never;

// 1) Estado inicial: el «así termina» previsto del anterior.
{
  const g = graphWith({});
  assert.deepEqual(startStateFor(shotB(g), g), { text: shotA.last_frame_context, source: "planned" });
  assert.equal(startStateFor(shotB(graphWith({ transition: "cut" })), graphWith({ transition: "cut" })), null, "un corte no hereda estado");
  assert.equal(startStateFor(shotA, g), null, "el primer plano no tiene anterior");
}

// 2) Un "continue" se envía con el «así termina» previsto, alias ya cambiados por nombres.
{
  const g = graphWith({});
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  const res = await resolveR2VPayload(fakeRepo(g), job(d.payload as JobPayload), d.payload as JobPayload);
  assert.equal(res.blockedMessage, undefined);
  const prompt = String(res.payload.prompt);
  assert.ok(prompt.includes("where the previous clip ended: Maria sentada a la izquierda de la mesa; queda UNA manzana en el plato."), prompt);
  assert.ok(!prompt.includes("@maria"), prompt);
}

// 3) Muse (Wiro, sin campo de primer fotograma) en "continue": el fotograma anterior va DETRÁS de las
//    referencias y el prompt dice qué etiqueta es; nada en `image` (con `image` + referencias, pexit=1).
{
  const g = graphWith({ provider: "wiroai", model: "meta/muse-video-2" });
  const d = buildShotJobData("video", { shot: shotB(g), graph: g, caps });
  const res = await resolveR2VPayload(fakeRepo(g), job(d.payload as JobPayload), d.payload as JobPayload);
  assert.equal(res.blockedMessage, undefined);
  const refs = res.payload.reference_images as string[];
  assert.equal(refs.at(-1), FRAME, JSON.stringify(refs));
  assert.equal(res.payload.frame_image_url, undefined);
  assert.ok(String(res.payload.prompt).startsWith(`@Image${refs.length} is the first frame of the video`), String(res.payload.prompt).slice(0, 120));
  // Las referencias conservan sus etiquetas (la ficha de María sigue siendo @Image1).
  assert.ok(String(res.payload.prompt).includes("@Image1 is "), String(res.payload.prompt).slice(0, 400));
}

// JSON casi válido (comillas sin escapar): se rescatan los dos campos.
{
  const r = parseJsonObject('{"observed_state": "Castor holds the "bread" in his left hand.", "conflicts": ["Castor no tiene las manos vacías."]}');
  assert.equal(r?.observed_state, 'Castor holds the "bread" in his left hand.');
  assert.deepEqual(r?.conflicts, ["Castor no tiene las manos vacías."]);
  assert.deepEqual(parseJsonObject('{"observed_state": "ok", "conflicts": []}'), { observed_state: "ok", conflicts: [] });
}

console.log("continuity-check.test.ts OK");
