// «Fotograma primero» automático (frame_review por defecto): generate_episode encola, en la MISMA cadena,
// decorado de la escena → viñeta de cada corte → vídeo, sin pedir aprobar nada; la viñeta se compone al
// enviarse (lazy, desde el decorado ya generado) y decorado y viñeta se aprueban solos al llegar. En
// "manual", un corte sin viñeta aprobada no se encola. Contra un repo JSON temporal, sin red ni motor.
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-auto.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-sb-auto-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);
(globalThis as { __dedaloJobsEngine?: unknown }).__dedaloJobsEngine = { kick() {}, startHeartbeat() {} };

const { JsonRepo } = await import("@/lib/repo/json");
const sb = await import("@/lib/director/tool-groups/storyboard");
const { SHOT_TOOLS } = await import("@/lib/director/tool-groups/shots");
const { applyJobResult } = await import("@/lib/jobs/targets");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { Job, ShotState } from "@/lib/types";
import type { JobPayload } from "@/lib/providers/types";

sb.storyboardDeps.kick = async () => {};
const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES", aspect_ratio: "9:16" });
const sid = series.id;
const elian = await repo.createCharacter({ series_id: sid, name: "Elian", alias: "elian", sheet_url: "https://cdn.x/elian-sheet.png" });
const taller = await repo.createLocation({ series_id: sid, name: "Taller", image_url: "https://cdn.x/taller.png" });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const scene = (id: string, order: number) => ({ id, order_index: order, heading: `INT. TALLER — NOCHE (${id})`, location_id: taller.id, character_ids: [elian.id], objective: "", conflict: "", change: "", audience_before: "", audience_after: "", beats: [], duration_seconds: 10 });
await repo.updateNode(node.id, { script_doc: { status: "approved", scenes: [scene("S1", 0)] } as never });
const st: ShotState = { characters: [{ ref: "@elian", look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "tras el banco" }], view: { camera: "A", foreground: "el banco", background: "la ventana", left_to_right: ["estanterías", "banco", "puerta"] }, props: [], environment: [], allowed_changes: [], forbidden_changes: [] };
const mk = (order: number, transition: "cut" | "continue") =>
  repo.createShot({ series_id: sid, node_id: node.id, order_index: order, scene_id: "S1", transition, character_ids: [elian.id], shot_type: "plano medio", duration_seconds: 5, description: `Elian tras el banco, plano ${order + 1}.`, camera_motion: "fija", state: st } as never);
const s0 = await mk(0, "cut");
const s1 = await mk(1, "continue");
await repo.updateSeries(sid, {
  storyboard_approved_at: new Date().toISOString(),
  production_settings: {
    provider: "vulcano", model: "muse", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false, description: null },
    model_limits: { min_duration_seconds: 4, max_duration_seconds: 15, resolutions: ["720p"], aspect_ratios: ["9:16"], native_audio: true, cost_per_second: 0.1 },
    visual_storyboard: "on", generation_order: "plan",
  } as never,
});

const ctx = (): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor: "user" });
const tool = SHOT_TOOLS.find((t) => t.name === "generate_episode")!;
const run = (input: Record<string, unknown>) => tool.run(tool.schema.parse(input) as never, ctx()) as Promise<unknown>;
const jobs = async () => repo.listJobs(sid);
const shot = async (id: string) => (await repo.listShots(sid)).find((s) => s.id === id)!;
const finish = async (j: Job, url: string) => {
  await applyJobResult(repo, j, url);
  await repo.updateJob(j.id, { status: "done" });
};
const tick = () => new Promise((r) => setTimeout(r, 5));

await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", layout: "banco en el centro, puerta a la derecha", lighting: "neón cian", cameras: [{ id: "A", position: "junto a la puerta, mirando al banco" }] }, ctx());

// Automático: el coste incluye decorado + viñeta y no pide aprobar fotogramas; encola la cadena.
{
  const dry = JSON.stringify(await run({ node_code: "E1", ignore_scene_qa: true }));
  assert.doesNotMatch(dry, /approve_storyboard_images|sin fotograma aprobado/i, dry);
  assert.match(dry, /se revisa contra el plano/, dry);
  const cost = Number(/estimated_cost_usd\\?"?:\s*([\d.]+)/.exec(dry)?.[1]);
  assert.ok(cost > 0, dry);
  const out = JSON.stringify(await run({ node_code: "E1", ignore_scene_qa: true, user_confirmed_cost: true, estimated_cost_usd: cost }));
  const all = await jobs();
  const master = all.find((j) => j.target?.entity === "scene_master");
  const kf = all.find((j) => j.target?.entity === "shot_keyframe");
  const v0 = all.find((j) => j.kind === "video" && j.shot_id === s0.id);
  const v1 = all.find((j) => j.kind === "video" && j.shot_id === s1.id);
  assert.ok(master && kf && v0 && v1, out);
  assert.equal(all.filter((j) => j.target?.entity === "shot_keyframe").length, 1, "el continue no lleva viñeta");
  assert.equal(kf!.shot_id ?? kf!.target?.id, s0.id);
  assert.deepEqual(kf!.depends_on_job_ids, [master!.id]);
  assert.ok(v0!.depends_on_job_ids?.includes(kf!.id), "el vídeo espera a su viñeta");
  assert.ok(v1!.depends_on_job_ids?.includes(v0!.id), "el continue espera al vídeo anterior");
  assert.equal((kf!.payload as { lazy_keyframe?: boolean }).lazy_keyframe, true);
  console.log("✓ generate_episode encola decorado → viñeta → vídeo, sin aprobaciones");

  // Viñeta lazy sin decorado: no se envía.
  const blocked = await resolveR2VPayload(repo, kf!, kf!.payload as JobPayload);
  assert.ok(blocked.blockedMessage, "sin decorado no hay viñeta");

  // Llega el decorado: aprobado solo.
  await finish(master!, "https://cdn.x/master-s1.png");
  await tick();
  const setup = ((await repo.getNode(node.id))!.scene_setups ?? []).find((x) => x.scene_id === "S1")!;
  assert.equal(setup.master?.url, "https://cdn.x/master-s1.png");
  assert.ok(setup.master?.approved_at, "el decorado se aprueba solo");
  assert.equal(setup.master?.approved_by, "auto");
  assert.equal((await jobs()).filter((j) => j.target?.entity === "shot_keyframe").length, 1, "no duplica la viñeta");

  // La viñeta se compone al enviarse, desde el decorado.
  const resolved = await resolveR2VPayload(repo, kf!, kf!.payload as JobPayload);
  assert.equal(resolved.blockedMessage, undefined);
  const p = resolved.payload as { prompt?: string; image?: unknown; lazy_keyframe?: unknown };
  assert.ok(typeof p.prompt === "string" && p.prompt.length > 20);
  assert.ok(JSON.stringify(p.image ?? p).includes("master-s1.png"), JSON.stringify(p));
  assert.equal(p.lazy_keyframe, undefined);
  console.log("✓ viñeta lazy: bloquea sin decorado y se compone desde él al enviarse");

  // Llega la viñeta: aprobada sola, con el prompt enviado.
  await repo.updateJob(kf!.id, { request_debug: { prompt: "PROMPT ENVIADO" } as never });
  const kfJob = (await jobs()).find((j) => j.id === kf!.id)!;
  await finish(kfJob, "https://cdn.x/kf-1.png");
  const k = (await shot(s0.id)).keyframe!;
  assert.equal(k.url, "https://cdn.x/kf-1.png");
  assert.ok(k.approved_at);
  assert.equal(k.approved_by, "auto");
  assert.equal(k.prompt, "PROMPT ENVIADO");
  console.log("✓ decorado y viñeta se aprueban solos al llegar");
}

// Una viñeta ya dibujada (p. ej. con prepare_storyboard) y sin aprobar vale tal cual: no se rehace.
{
  for (const j of await jobs()) await repo.updateJob(j.id, { status: "canceled" } as never);
  const k = (await shot(s0.id)).keyframe!;
  await repo.updateShot(s0.id, { keyframe: { ...k, approved_at: null, approved_by: null } });
  const before = new Set((await jobs()).map((j) => j.id));
  const dry = JSON.stringify(await run({ node_code: "E1", ignore_scene_qa: true }));
  const cost = Number(/estimated_cost_usd\\?"?:\s*([\d.]+)/.exec(dry)?.[1]);
  await run({ node_code: "E1", ignore_scene_qa: true, user_confirmed_cost: true, estimated_cost_usd: cost });
  const created = (await jobs()).filter((j) => !before.has(j.id));
  assert.ok(created.some((j) => j.kind === "video"), "encola los vídeos");
  // (Sin catálogo en el test el modelo no consta con referencias y el «continue» lleva su fotograma compuesto.)
  assert.equal(created.filter((j) => j.target?.entity === "scene_master" || j.target?.entity === "shot_keyframe").length, 0, "no redibuja decorado ni viñeta");
  assert.equal((await shot(s0.id)).keyframe?.approved_by, "auto");
  console.log("✓ viñeta existente sin aprobar: se aprueba sola y no se redibuja");
}

// Manual: un corte sin viñeta aprobada no se encola.
{
  for (const j of await jobs()) await repo.updateJob(j.id, { status: "canceled" } as never);
  await repo.updateShot(s0.id, { keyframe: null } as never);
  const ps = (await repo.getSeries(sid))!.production_settings!;
  await repo.updateSeries(sid, { production_settings: { ...ps, frame_review: "manual" } });
  const before = (await jobs()).length;
  const dry = JSON.stringify(await run({ node_code: "E1", ignore_scene_qa: true }));
  assert.match(dry, /fotograma|viñeta/i, dry);
  assert.doesNotMatch(dry, /se aprueban solas/);
  assert.equal((await jobs()).length, before);
  console.log("✓ manual: sin viñeta aprobada, el corte espera a la pestaña Fotogramas");
}
console.log("storyboard-auto OK");
