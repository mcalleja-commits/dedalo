// Cuerpo EXACTO de la petición a Vulcano (lo que enseña «Debug · payload a Vulcano») y frenos de voz.
// Sin red. Ejecutar: node --no-warnings scripts/r2v-tests/vulcano-request.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { JobPayload } from "@/lib/providers/types";

register("./_alias-loader.mjs", import.meta.url);

delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";
process.env.DEDALO_VIDEO_MODEL_SOURCE = "json";

const { compileShot } = await import("@/lib/r2v/compiler");
const { buildShotJobData } = await import("@/lib/production");
const { getJsonVideoCapabilities } = await import("@/lib/models/video-source");
const { resolveR2VPayload, assembleR2VJobPayload } = await import("@/lib/jobs/submit");
const { buildVulcanoVideoRequest } = await import("@/lib/providers/vulcano");
const { getR2VModel } = await import("@/lib/r2v/registry");
const { makeGraph, makeShot, makeLine, maria, node } = await import("./_fixtures");

const caps = { video: getJsonVideoCapabilities(), image: [], audio: [], video_source: "json" as const };
const SEEDANCE = { provider: "wiroai", model: "bytedance/seedance-2-5-reference" };

// 1) Seedance vía Wiro: el cuerpo es el de Vulcano (config + modelo real), sin nada interno del compilador.
{
  const shot = makeShot({ id: "s1", transition: "cut", ...SEEDANCE, resolution: "480p", duration_seconds: 6, description: "@maria mira la colmena." });
  const g = makeGraph({ shots: [shot], characters: [maria] });
  const d = buildShotJobData("video", { shot, graph: g, caps });
  const repo = { getGraph: async () => g, listShots: async () => g.shots, updateShot: async () => shot, updateCharacter: async () => null } as never;
  const job = { id: "j1", series_id: g.series.id, kind: "video", shot_id: "s1", provider: "wiroai", model: d.model, payload: d.payload } as never;
  const res = await resolveR2VPayload(repo, job, d.payload as JobPayload);
  assert.equal(res.blockedMessage, undefined);
  const { route, body } = buildVulcanoVideoRequest(res.payload);
  assert.equal(route, "model/TextToVideo");
  assert.deepEqual(body.config, { provider: "wiroai", model: "wiroai_dynamic", project: "dedalo", description: "Dedalo" });
  assert.equal(body.model, "bytedance/seedance-2-5-reference");
  assert.equal(body.resolution, "480p");
  assert.equal(body.duration_seconds, 6);
  assert.deepEqual(body.reference_images, [maria.sheet_url]);
  assert.match(String(body.prompt), /^REFERENCES:/);
  for (const k of ["aliasMap", "refs", "warnings", "blockers", "voiceCheck", "voices", "line_timings"]) assert.ok(!(k in body), `${k} no viaja a Vulcano`);

  // La vista previa monta lo mismo que el envío (misma función compartida).
  const entry = getR2VModel("seedance_25_vulcano_wiro")!;
  const compiled = compileShot({ graph: g, node, shot, lines: [], modelId: entry.id });
  const preview = buildVulcanoVideoRequest(assembleR2VJobPayload({ payload: d.payload as JobPayload, compiled, entry, shot, frames: null, previousFrame: null }));
  assert.deepEqual(preview.body, body);
}

// 2) Narración sin personaje: con voz por referencia es un freno; con voz del modelo, un aviso.
{
  const line = makeLine({ id: "n1", shot_id: "s2", kind: "narration", character_id: null, speaker: "Narrador", text: "Antigua Grecia." });
  const refs = makeShot({ id: "s2", ...SEEDANCE, audio_mode: "references", description: "Vista del mar." });
  const g = makeGraph({ shots: [refs], characters: [maria], lines: [line] });
  const a = compileShot({ graph: g, node, shot: refs, lines: [line], modelId: "seedance_25_vulcano_wiro" });
  assert.ok(a.blockers.some((b) => /no tiene personaje/.test(b)), "con voz por referencia frena");
  const b = compileShot({ graph: g, node, shot: { ...refs, audio_mode: "model" }, lines: [line], modelId: "seedance_25_vulcano_wiro" });
  assert.ok(!b.blockers.some((x) => /no tiene personaje/.test(x)));
  assert.ok(b.warnings.some((w) => /no tiene personaje/.test(w)), "con voz del modelo solo avisa");
}

// 3) Voz por referencia que falta (voiceCheck) → freno.
{
  const line = makeLine({ id: "d1", shot_id: "s3", character_id: "char_beekeeper", text: "Hola." });
  const { beekeeper } = await import("./_fixtures");
  const shot = makeShot({ id: "s3", ...SEEDANCE, audio_mode: "references", description: "@beekeeper saluda." });
  const g = makeGraph({ shots: [shot], characters: [beekeeper], lines: [line] });
  const c = compileShot({ graph: g, node, shot, lines: [line], modelId: "seedance_25_vulcano_wiro" });
  assert.ok(c.blockers.some((b) => /voz por referencia/.test(b) && /Beekeeper/.test(b)));
}

console.log("vulcano-request: OK");
