// «Que salga bien desde el principio» (26-12-2026, tras la prueba PRUEBA del E1):
// 1) quien entra durante el plano no sale en el fotograma inicial ni en @Image1; 2) la cámara fija se pide como
// trípode; 3) planos que el modelo sabe rodar (mirada a cámara, demasiadas acciones); 4) el fotograma se revisa
// antes del vídeo y, si no cuadra, se rehace solo y el vídeo espera a la nueva. Sin red ni LLM reales.
// Ejecutar: node --no-warnings scripts/r2v-tests/keyframe-review.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-kf-review-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);
(globalThis as { __dedaloJobsEngine?: unknown }).__dedaloJobsEngine = { kick() {}, startHeartbeat() {} };

const { JsonRepo } = await import("@/lib/repo/json");
const { buildShotKeyframeJob } = await import("@/lib/storyboard/prompts");
const { cameraMotionText } = await import("@/lib/r2v/compiler");
const { feasibilityFindings, eyelineToCamera } = await import("@/lib/shot-feasibility");
const kr = await import("@/lib/storyboard/keyframe-review");
const { applyJobResult } = await import("@/lib/jobs/targets");
const { keyframeGate, keyframeNeedsImage, enteringCharacters } = await import("@/lib/storyboard/state");
import type { SceneSetup, ShotState } from "@/lib/types";

const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES", aspect_ratio: "9:16" });
const sid = series.id;
await repo.updateSeries(sid, { production_settings: { provider: "vulcano", model: "muse", resolution: "720p", aspect_ratio: "9:16", visual_storyboard: "on" } as never });
const elian = await repo.createCharacter({ series_id: sid, name: "Elian", alias: "elian", sheet_url: "https://cdn.x/elian-sheet.png" });
const voss = await repo.createCharacter({ series_id: sid, name: "VOSS", alias: "voss", sheet_url: "https://cdn.x/voss-sheet.png" });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const setup: SceneSetup = {
  scene_id: "S1", layout: "frente: la puerta metálica; fondo: la ventana redonda", lighting: "neón cian", environment: [],
  cameras: [{ id: "B", position: "junto a la ventana, mirando a la puerta", view_index: 2, view_url: "https://cdn.x/view2.jpg" }],
} as never;
await repo.updateNode(node.id, { scene_setups: [setup] });
const st: ShotState = {
  characters: [{ ref: "@elian", look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "sentado a la mesa, de espaldas a la cámara B" }],
  props: [], environment: [{ item: "puerta metálica", state: "cerrada" }],
  view: { camera: "B", foreground: "@elian de espaldas", background: "la puerta metálica, cerrada", left_to_right: ["@elian"] },
  allowed_changes: ["la puerta se abre", "@voss entra"], forbidden_changes: [],
  end: { characters: [{ ref: "@voss", position: "en el umbral" }] },
};
const s3 = await repo.createShot({
  series_id: sid, node_id: node.id, order_index: 2, scene_id: "S1", transition: "cut", character_ids: [elian.id, voss.id],
  shot_type: "Plano general · a la altura de los ojos · por detrás", duration_seconds: 5, camera_motion: "Static camera.",
  description: "De espaldas, @elian sigue sentado; al fondo la puerta se abre y entra @voss.", state: st,
  timeline: [{ from: 0, to: 2, action: "la puerta se abre" }, { from: 2, to: 5, action: "@voss entra y se detiene en el umbral" }],
} as never);

// 1. Quien entra no está en el fotograma inicial.
{
  const graph = (await repo.getGraph(sid))!;
  const shot = graph.shots.find((s) => s.id === s3.id)!;
  assert.deepEqual(enteringCharacters(graph, shot).map((c) => c.name), ["VOSS"]);
  const job = buildShotKeyframeJob(graph, graph.nodes[0], shot, setup);
  assert.match(job.prompt, /NOT in frame yet: VOSS/);
  assert.doesNotMatch(job.prompt.split("NOT in frame yet")[0], /VOSS/, "VOSS no está en «In frame at the start»");
  assert.ok(!(job.payload.reference_image_urls as string[]).includes("https://cdn.x/voss-sheet.png"), "su ficha no va al fotograma");
  assert.match(job.prompt, /What we see at the start of the shot: in the foreground, @elian de espaldas; at the back, la puerta metálica, cerrada/);
  assert.doesNotMatch(job.prompt, /entra @voss/, "la descripción (que cuenta la acción) no entra en el fotograma");
  console.log("✓ quien entra durante el plano no sale en el fotograma");
}

// 2. Cámara fija = trípode.
assert.match(cameraMotionText("Static camera.")!, /locked off on a tripod: no zoom, no push-in/);
assert.match(cameraMotionText("Cámara fija")!, /tripod/);
assert.equal(cameraMotionText("Slow dolly in to a close-up."), "Slow dolly in to a close-up.");
assert.equal(cameraMotionText("Static, then a slow push in."), "Static, then a slow push in.");
assert.equal(cameraMotionText(null), null);
console.log("✓ cámara fija como trípode");

// 2b. Lo que se lleva en la mano, aunque no tenga ficha, se mantiene en todo el clip (el destornillador).
{
  const { compileShot } = await import("@/lib/r2v/compiler");
  const graph = (await repo.getGraph(sid))!;
  const base = graph.shots.find((s) => s.id === s3.id)!;
  const shot = {
    ...base,
    keyframe: { url: "https://cdn.x/kf.jpg", prompt: "", source: "scene_master" as const, approved_at: "2026-12-26T00:00:00Z" },
    state: { ...st, characters: [{ ...st.characters[0], hands: { left: "un destornillador", right: "vacía" } }] },
  };
  const c = compileShot({ graph, node: graph.nodes[0], shot, lines: [], modelId: "seedance_25_vulcano_wiro" } as never);
  assert.match(c.prompt, /left hand: un destornillador/, c.prompt);
  assert.doesNotMatch(c.prompt, /right hand: vacía/);
  const touched = compileShot({ graph, node: graph.nodes[0], shot: { ...shot, timeline: [{ from: 0, to: 5, action: "@elian deja el destornillador en la mesa" }] }, lines: [], modelId: "seedance_25_vulcano_wiro" } as never);
  assert.match(touched.prompt, /left hand: un destornillador \(until the action changes it\)/);
  console.log("✓ lo que se lleva en la mano se mantiene");
}

assert.match((await import("@/lib/storyboard/keyframe-review")).keyframeReviewModel(), /claude-sonnet-5-5$/);

// 3. Planos que el modelo sabe rodar.
{
  assert.ok(eyelineToCamera("Elian mira por encima de la cámara, hacia la puerta."));
  assert.equal(eyelineToCamera("Elian sigue trabajando, sin mirar a cámara."), null, "negada: no cuenta");
  assert.equal(eyelineToCamera("Elian habla a cámara y mira al objetivo."), null, "hablar a cámara a propósito");
  const base = { order_index: 0, duration_seconds: 5, state: null };
  const eye = feasibilityFindings([{ ...base, description: "Llaman; Elian levanta la vista hacia la cámara." }]);
  assert.equal(eye[0]?.severity, "blocker", JSON.stringify(eye));
  const busy = feasibilityFindings([{ ...base, timeline: [{ from: 0, to: 2, action: "deja el destornillador" }, { from: 2, to: 3.5, action: "susurra" }, { from: 3.5, to: 5, action: "mano al pecho" }] }]);
  assert.ok(busy.some((f) => f.severity === "blocker" && /3 acciones en 5 s/.test(f.message)), JSON.stringify(busy));
  const short = feasibilityFindings([{ ...base, timeline: [{ from: 0, to: 1, action: "se gira" }, { from: 1, to: 5, action: "habla" }] }]);
  assert.ok(short.some((f) => f.severity === "warning" && /menos de 1,5 s/.test(f.message)), JSON.stringify(short));
  const graph = (await repo.getGraph(sid))!;
  const enter = feasibilityFindings([graph.shots.find((s) => s.id === s3.id)!]);
  assert.ok(enter.some((f) => f.severity === "warning" && /@voss entra durante el plano/.test(f.message)), JSON.stringify(enter));
  assert.ok(enter.some((f) => /tiene que pararse/.test(f.message)), "entra y se detiene en el umbral: el modelo no frena");
  const walksIn = feasibilityFindings([{ ...graph.shots.find((s) => s.id === s3.id)!, timeline: [{ from: 0, to: 5, action: "@voss entra hasta la mesa" }], state: { ...st, end: { characters: [{ ref: "@voss", position: "junto a la mesa" }] } } }]);
  assert.ok(!walksIn.some((f) => /tiene que pararse/.test(f.message)), JSON.stringify(walksIn));
  const profile = feasibilityFindings([{ ...base, shot_type: "Plano medio corto · a la altura de los ojos · perfil", timeline: [{ from: 0, to: 5, action: "@elian levanta la cabeza hacia la puerta" }] }]);
  assert.ok(profile.some((f) => f.severity === "warning" && /perfil/.test(f.message)), JSON.stringify(profile));
  assert.deepEqual(feasibilityFindings([{ ...base, shot_type: "Primer plano · perfil", timeline: [{ from: 0, to: 5, action: "@elian respira hondo" }] }]), [], "perfil sin mirada dirigida: sin aviso");
  assert.deepEqual(feasibilityFindings([{ ...base, description: "Elian ajusta el guante.", timeline: [{ from: 0, to: 5, action: "ajusta el guante" }] }]), []);
  console.log("✓ planos que el modelo sabe rodar");
}

// 4. Revisión del fotograma: si no cuadra, se rehace y el vídeo espera a la nueva.
{
  let answer = { findings: [{ severity: "blocker", message: "VOSS ya está dentro del taller." }], fix: "Remove VOSS from the image; the door stays closed." };
  let calls = 0;
  kr.keyframeReviewDeps.llm = async (opts) => {
    calls++;
    assert.match(JSON.stringify(opts.content), /NOT in frame yet \(they come in later, must not be visible\):\*\* VOSS/);
    assert.match(JSON.stringify(opts.content), /\[Set from this camera\]/);
    assert.equal(opts.model, kr.keyframeReviewModel(), "la revisión del fotograma va con Sonnet");
    return { text: JSON.stringify(answer), model: "fake", costUsd: 0.01, stopReason: "end_turn" };
  };
  kr.keyframeReviewDeps.loadImage = async () => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AA==" } });

  const kf1 = await repo.createJob({ series_id: sid, kind: "image", node_id: node.id, shot_id: s3.id, label: "Viñeta · plano 3", target: { entity: "shot_keyframe", id: s3.id }, payload: { lazy_keyframe: true, node_id: node.id, scene_id: "S1" }, batch_id: "B1" });
  const video = await repo.createJob({ series_id: sid, kind: "video", node_id: node.id, shot_id: s3.id, target: { entity: "shot_clip", id: s3.id }, depends_on_job_ids: [kf1.id], batch_id: "B1" });
  await applyJobResult(repo, kf1, "https://cdn.x/kf-1.jpg");
  let shot = (await repo.listShots(sid)).find((s) => s.id === s3.id)!;
  assert.equal(calls, 1);
  assert.equal(shot.keyframe?.approved_at, null, "no se aprueba un fotograma que no cuadra");
  assert.equal(shot.keyframe?.review?.verdict, "retake");
  assert.match(shot.keyframe?.notes ?? "", /Remove VOSS/, "la corrección va al prompt de la siguiente");
  const retry = (await repo.listJobs(sid)).find((j) => j.target?.entity === "shot_keyframe" && j.id !== kf1.id)!;
  assert.ok(retry, "se encola otra viñeta");
  assert.equal((retry.payload as { keyframe_attempt?: number }).keyframe_attempt, 2);
  assert.equal(retry.batch_id, "B1");
  assert.deepEqual((await repo.getJob(video.id))!.depends_on_job_ids, [retry.id], "el vídeo espera a la nueva");
  const graph = (await repo.getGraph(sid))!;
  const rebuilt = buildShotKeyframeJob(graph, graph.nodes[0], graph.shots.find((s) => s.id === s3.id)!, setup);
  assert.match(rebuilt.prompt, /Correction for this version \(mandatory\): Remove VOSS/);

  // Segundo intento bueno: se aprueba sola y no se encola nada más.
  answer = { findings: [{ severity: "warning", message: "Falta la lupa." }], fix: "" };
  await applyJobResult(repo, retry, "https://cdn.x/kf-2.jpg");
  shot = (await repo.listShots(sid)).find((s) => s.id === s3.id)!;
  assert.equal(shot.keyframe?.approved_by, "auto");
  assert.equal(shot.keyframe?.notes, null);
  assert.equal(shot.keyframe?.review?.verdict, "ok");
  assert.equal((await repo.listJobs(sid)).filter((j) => j.target?.entity === "shot_keyframe").length, 2);
  assert.equal(keyframeGate(shot, null), null);

  // Tercer intento malo: no se rehace más y el vídeo no se rueda (el gate lo dice); la próxima generación la rehace.
  answer = { findings: [{ severity: "blocker", message: "Elian mira al objetivo." }], fix: "Elian looks at the door, not at the lens." };
  const kf3 = await repo.createJob({ series_id: sid, kind: "image", node_id: node.id, shot_id: s3.id, target: { entity: "shot_keyframe", id: s3.id }, payload: { lazy_keyframe: true, keyframe_attempt: 3 } });
  await applyJobResult(repo, kf3, "https://cdn.x/kf-3.jpg");
  shot = (await repo.listShots(sid)).find((s) => s.id === s3.id)!;
  assert.equal(shot.keyframe?.approved_at, null);
  assert.equal(shot.keyframe?.notes, null, "sin más intentos, no queda corrección pendiente");
  assert.equal((await repo.listJobs(sid)).filter((j) => j.target?.entity === "shot_keyframe").length, 3, "no encola un cuarto intento");
  assert.match(keyframeGate(shot, null)!, /no pasó la revisión automática tras 3 intento\(s\): Elian mira al objetivo/);
  assert.equal(keyframeNeedsImage(shot, setup), true);

  // Sin revisor (falla o no hay LLM): se aprueba como antes.
  kr.keyframeReviewDeps.llm = async () => null;
  const kf4 = await repo.createJob({ series_id: sid, kind: "image", node_id: node.id, shot_id: s3.id, target: { entity: "shot_keyframe", id: s3.id }, payload: { lazy_keyframe: true } });
  await applyJobResult(repo, kf4, "https://cdn.x/kf-4.jpg");
  shot = (await repo.listShots(sid)).find((s) => s.id === s3.id)!;
  assert.equal(shot.keyframe?.approved_by, "auto");
  assert.equal(shot.keyframe?.review, null);
  console.log("✓ el fotograma se revisa antes del vídeo y se rehace si no cuadra");
}

console.log("keyframe-review OK");
