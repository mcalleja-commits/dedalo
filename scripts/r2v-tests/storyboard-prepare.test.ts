// Storyboard en un paso (prepare_storyboard, modo Sencillo) contra un repo JSON temporal, sin red ni motor:
// bloquea sin decorado; una sola confirmación para maestras + viñetas; la maestra lleva sus viñetas en
// `auto_frame_shot_ids` y, al llegar, se encolan solas; aprobar una viñeta aprueba la maestra de su escena;
// una viñeta con nota se rehace desde la maestra existente (sin aprobar); una viñeta de una maestra anterior
// no se aprueba.
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-prepare.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-sb-prepare-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const sb = await import("@/lib/director/tool-groups/storyboard");
const { applyJobResult } = await import("@/lib/jobs/targets");
const { STORYBOARD_IMAGE_COST_USD } = await import("@/lib/storyboard/prompts");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { Job, ShotState } from "@/lib/types";

sb.storyboardDeps.kick = async () => {};
const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES", aspect_ratio: "9:16" });
// Este test prueba la revisión MANUAL de fotogramas (el modo automático está en storyboard-auto.test.ts).
await repo.updateSeries(series.id, { production_settings: { frame_review: "manual" } as never });
const sid = series.id;
const elian = await repo.createCharacter({ series_id: sid, name: "Elian", alias: "elian", sheet_url: "https://cdn.x/elian-sheet.png" });
const taller = await repo.createLocation({ series_id: sid, name: "Taller", image_url: "https://cdn.x/taller.png" });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const scene = (id: string, order: number) => ({ id, order_index: order, heading: `INT. TALLER — NOCHE (${id})`, location_id: taller.id, character_ids: [elian.id], objective: "", conflict: "", change: "", audience_before: "", audience_after: "", beats: [], duration_seconds: 10 });
await repo.updateNode(node.id, { script_doc: { status: "approved", scenes: [scene("S1", 0), scene("S2", 1)] } as never });
const st: ShotState = { characters: [{ ref: "@elian", look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "tras el banco" }], props: [], environment: [], allowed_changes: [], forbidden_changes: [] };
const mk = (order: number, sceneId: string, transition: "cut" | "continue") =>
  repo.createShot({ series_id: sid, node_id: node.id, order_index: order, scene_id: sceneId, transition, character_ids: [elian.id], shot_type: "plano medio", description: `Plano ${order + 1}.`, state: st } as never);
const s0 = await mk(0, "S1", "cut");
const s1 = await mk(1, "S1", "cut");
const s2 = await mk(2, "S2", "cut");
const s3 = await mk(3, "S2", "continue");

const ctx = (actor: "user" | "director" = "user", lastUserText?: string): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor, lastUserText });
const cost = (n: number) => Math.round(n * STORYBOARD_IMAGE_COST_USD * 10000) / 10000;
const jobs = async (entity: string) => (await repo.listJobs(sid)).filter((j) => j.target?.entity === entity);
const shot = async (id: string) => (await repo.listShots(sid)).find((s) => s.id === id)!;
const finish = async (j: Job, url: string) => {
  await applyJobResult(repo, j, url);
  await repo.updateJob(j.id, { status: "done" });
};
const tick = () => new Promise((r) => setTimeout(r, 5));

await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", layout: "banco en el centro", lighting: "neón cian" }, ctx());

// Sin el decorado de S2: bloquea y nombra la escena y sus planos de corte.
{
  const r = await sb.runPrepareStoryboard({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(r.status, "blocked");
  assert.equal(r.code, "missing_scene_setup");
  assert.match(r.message, /S2 \(planos #3\)/);
  assert.equal((await repo.listJobs(sid)).length, 0);
  console.log("✓ sin decorado: bloquea");
}

await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S2", layout: "puerta al fondo", lighting: "lámpara" }, ctx());

// Una sola confirmación: 2 maestras + 3 viñetas. El Director necesita la confirmación en su mensaje.
{
  const dry = await sb.runPrepareStoryboard({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(dry.status, "needs_confirmation");
  assert.equal(dry.cost_usd, cost(5));
  assert.match(dry.message, /3 viñeta\(s\) \(planos #1, #2, #3\)/);
  const ko = await sb.runPrepareStoryboard({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx("director", "¿qué es eso?"));
  assert.equal(ko.status, "blocked");
  assert.equal((await repo.listJobs(sid)).length, 0);
  const ok = await sb.runPrepareStoryboard({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx("director", "Sí, adelante"));
  assert.equal(ok.status, "ok", ok.message);
  const masters = await jobs("scene_master");
  assert.equal(masters.length, 2);
  assert.equal((await jobs("shot_keyframe")).length, 0, "las viñetas esperan a su maestra");
  const m1 = masters.find((j) => j.target?.slot === "S1")!;
  assert.deepEqual((m1.payload as { auto_frame_shot_ids: string[] }).auto_frame_shot_ids, [s0.id, s1.id]);
  assert.equal((await shot(s3.id)).keyframe?.source, "previous_shot", "el «continúa» no lleva viñeta");
  console.log("✓ una confirmación; maestras con sus viñetas pendientes");
}

// Al llegar la maestra de S1, se encolan sus dos viñetas (y no las de S2).
{
  const m1 = (await jobs("scene_master")).find((j) => j.target?.slot === "S1")!;
  await finish(m1, "https://cdn.x/master-s1.png");
  const kf = await jobs("shot_keyframe");
  assert.deepEqual(kf.map((j) => j.target?.id).sort(), [s0.id, s1.id].sort());
  assert.equal((kf[0].payload as { reference_image_urls: string[] }).reference_image_urls[0], "https://cdn.x/master-s1.png");
  assert.equal((await repo.getNode(node.id))!.scene_setups!.find((s) => s.scene_id === "S1")!.master!.approved_at, null);
  // Repetir el resultado no duplica viñetas en marcha.
  await applyJobResult(repo, m1, "https://cdn.x/master-s1.png");
  assert.equal((await jobs("shot_keyframe")).length, 2);
  for (const j of kf) await finish(j, `https://cdn.x/kf-${j.target?.id}.png`);
  console.log("✓ la maestra encola sus viñetas al llegar");
}

// Aprobar una viñeta aprueba también la maestra de su escena.
{
  const r = await sb.runApproveStoryboardImages({ node_code: "E1", shot_orders: [0], user_confirmation: "botón" }, ctx());
  assert.equal(r.status, "ok", r.message);
  assert.ok((await shot(s0.id)).keyframe?.approved_at);
  assert.ok((await repo.getNode(node.id))!.scene_setups!.find((s) => s.scene_id === "S1")!.master!.approved_at);
  console.log("✓ aprobar la viñeta aprueba la maestra");
}

// Viñeta con nota: se rehace desde la maestra existente, solo esa, aunque S2 siga sin maestra en marcha.
{
  await sb.runRedoStoryboardImage({ node_code: "E1", shot_order: 1, notes: "más cerca" }, ctx());
  const dry = await sb.runPrepareStoryboard({ node_code: "E1", scene_ids: ["S1"], dry_run: true }, ctx());
  assert.equal(dry.cost_usd, cost(1));
  const before = (await jobs("shot_keyframe")).length;
  const ok = await sb.runPrepareStoryboard({ node_code: "E1", scene_ids: ["S1"], user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx());
  assert.equal(ok.status, "ok", ok.message);
  const kf = await jobs("shot_keyframe");
  assert.equal(kf.length, before + 1);
  const fresh = kf.filter((j) => j.status !== "done");
  assert.deepEqual(fresh.map((j) => j.target?.id), [s1.id]);
  await finish(fresh[0], "https://cdn.x/kf-s1-v2.png");
  // Todo el episodio: S2 tiene su maestra en marcha → no hay nada más que hacer.
  const none = await sb.runPrepareStoryboard({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(none.status, "blocked");
  assert.match(none.message, /S2: su decorado ya se está generando/);
  console.log("✓ viñeta con nota: se rehace sola desde la maestra");
}

// Maestra rehecha: sus viñetas antiguas no se aprueban hasta rehacerlas.
{
  await sb.runRedoStoryboardImage({ node_code: "E1", scene_id: "S1", notes: "ventana a la izquierda" }, ctx());
  const dry = await sb.runPrepareStoryboard({ node_code: "E1", scene_ids: ["S1"], dry_run: true }, ctx());
  assert.equal(dry.cost_usd, cost(3), "maestra + sus 2 viñetas");
  await sb.runPrepareStoryboard({ node_code: "E1", scene_ids: ["S1"], user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx());
  const m = (await jobs("scene_master")).find((j) => j.target?.slot === "S1" && j.status !== "done")!;
  await tick();
  // Llega la maestra nueva, pero aún no sus viñetas: la viñeta vieja del 1 no se puede aprobar.
  await applyJobResult(repo, { ...m, payload: { ...(m.payload ?? {}), auto_frame_shot_ids: [] } }, "https://cdn.x/master-s1-v2.png");
  const r = await sb.runApproveStoryboardImages({ node_code: "E1", shot_orders: [0], user_confirmation: "botón" }, ctx());
  assert.equal(r.status, "blocked");
  assert.match(r.message, /decorado anterior/);
  console.log("✓ una viñeta de una maestra anterior no se aprueba");
}

console.log("storyboard-prepare: OK");
