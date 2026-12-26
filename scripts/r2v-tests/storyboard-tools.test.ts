// Storyboard visual · tools del Director contra un repo JSON temporal (sin red ni motor de jobs: el «kick» es
// falso). Cubre: set_scene_setup (crea; al cambiar el decorado desaprueba maestra y fotogramas),
// generate_storyboard_masters (dry_run y sin confirmar no encolan; el Director necesita la confirmación en
// su último mensaje; encola con referencias y guarda la maestra sin aprobar), generate_storyboard_frames (sin
// maestra aprobada no encola; los «continúa» no llevan fotograma), approve_storyboard_images (el Director
// necesita un mensaje que apruebe imágenes), redo_storyboard_image y check_scene_continuity. Desde el
// 26-12-2026 el Director solo tiene set_scene_setup y check_scene_continuity; las de viñetas siguen en
// STORYBOARD_IMAGE_TOOLS (sin registrar) y se prueban directamente.
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-tools.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-storyboard-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const sb = await import("@/lib/director/tool-groups/storyboard");
const { applyJobResult } = await import("@/lib/jobs/targets");
const { isStoryboardImagesApprovalMessage } = await import("@/lib/director/approval");
const { STORYBOARD_IMAGE_COST_USD } = await import("@/lib/storyboard/prompts");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { ShotState } from "@/lib/types";

let kicks = 0;
sb.storyboardDeps.kick = async () => {
  kicks++;
};

const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES", aspect_ratio: "9:16" });
// Este test prueba la revisión MANUAL de fotogramas (el modo automático está en storyboard-auto.test.ts).
await repo.updateSeries(series.id, { production_settings: { frame_review: "manual" } as never });
const sid = series.id;
const elian = await repo.createCharacter({ series_id: sid, name: "Elian", alias: "elian", sheet_url: "https://cdn.x/elian-sheet.png", wardrobe: "jersey verde" });
const taller = await repo.createLocation({ series_id: sid, name: "Taller", image_url: "https://cdn.x/taller.png" });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const scene = (id: string, order: number) => ({ id, order_index: order, heading: `INT. TALLER — NOCHE (${id})`, location_id: taller.id, character_ids: [elian.id], objective: "", conflict: "", change: "", audience_before: "", audience_after: "", beats: [], duration_seconds: 10 });
await repo.updateNode(node.id, { script_doc: { status: "approved", scenes: [scene("S1", 0), scene("S2", 1)] } as never });
const st = (accessories: string[]): ShotState => ({
  characters: [{ ref: "@elian", look: "default", accessories, injuries: [], hands: { left: "vacía", right: "vacía" }, position: "tras el banco, a la izquierda" }],
  props: [], environment: [], allowed_changes: ["se pone de pie"], forbidden_changes: [],
});
const mk = (order: number, sceneId: string, transition: "cut" | "continue", state: ShotState | null) =>
  repo.createShot({ series_id: sid, node_id: node.id, order_index: order, scene_id: sceneId, transition, character_ids: [elian.id], shot_type: "plano medio", description: `Plano ${order + 1}: Elian en el banco.`, state } as never);
const s0 = await mk(0, "S1", "cut", st(["gafas negras, puestas"]));
const s1 = await mk(1, "S1", "cut", st([])); // bloqueo: el 1 acaba con gafas y el 2 empieza sin ellas
await mk(2, "S2", "cut", null);
const s3 = await mk(3, "S2", "continue", null);

const ctx = (actor: "user" | "director" = "user", lastUserText?: string): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor, lastUserText });
const jobsCount = async () => (await repo.listJobs(sid)).length;

// Registro: el Director tiene las de continuidad y, desde «fotograma primero» (26-12-2026), las de viñetas.
{
  const names = sb.SCENE_CONTINUITY_TOOLS.map((t) => t.name).sort();
  assert.deepEqual(names, ["check_scene_continuity", "set_scene_setup"]);
  const images = sb.STORYBOARD_IMAGE_TOOLS.map((t) => t.name).sort();
  assert.deepEqual(images, ["approve_storyboard_images", "generate_storyboard_frames", "generate_storyboard_masters", "prepare_storyboard", "redo_storyboard_image"]);
  for (const t of [...sb.SCENE_CONTINUITY_TOOLS, ...sb.STORYBOARD_IMAGE_TOOLS]) assert.ok(t.runStructured, `${t.name} con runStructured`);
  const { readFileSync } = await import("node:fs");
  const manifest = JSON.parse(readFileSync(new URL("../../skills/micro-series/manifest.json", import.meta.url), "utf8")) as { tools: string[] };
  const all = new Set(manifest.tools);
  assert.ok(all.has("check_scene_continuity") && all.has("set_scene_setup"));
  for (const n of images) assert.ok(all.has(n), `${n} está en el Director`);
  assert.ok(!all.has("check_storyboard_state"), "check_storyboard_state se renombró");
  console.log("✓ tools registradas");
}

// Guarda del mensaje de aprobación.
{
  assert.equal(isStoryboardImagesApprovalMessage("Apruebo la maestra de S1"), true);
  assert.equal(isStoryboardImagesApprovalMessage("Me valen los fotogramas 9 a 13"), true);
  assert.equal(isStoryboardImagesApprovalMessage("Sí, adelante"), false, "un sí suelto no aprueba imágenes");
  assert.equal(isStoryboardImagesApprovalMessage("Sí, genera las maestras (~0,07 $)"), false, "confirmar un coste no aprueba");
  assert.equal(isStoryboardImagesApprovalMessage("No me gusta la maestra, cambia la ventana"), false);
  console.log("✓ isStoryboardImagesApprovalMessage");
}

// set_scene_setup: crea y valida la escena.
{
  const r = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", layout: "ventana arriba a la derecha; banco en el centro", lighting: "neón cian", environment: [{ item: "puerta", state: "abierta" }] }, ctx());
  assert.equal(r.status, "ok");
  const setup = (await repo.getNode(node.id))!.scene_setups![0];
  assert.equal(setup.location_id, taller.id, "hereda la localización de la escena del guion");
  assert.equal((await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S9" }, ctx())).code, "no_scene");
  console.log("✓ set_scene_setup crea el decorado");
}

// check_scene_continuity: bloqueo de la cadena, planos sin estado (también los «continúa»), escena sin
// decorado y escena sin cámaras.
{
  const r = await sb.runCheckSceneContinuity({ node_code: "E1" }, ctx());
  assert.equal(r.status, "ok");
  assert.match(r.message, /bloqueo/);
  assert.match(r.message, /accesorios de @elian/);
  assert.match(r.message, /Planos sin estado \(state\): #3, #4/);
  assert.match(r.message, /Escenas sin decorado completo \(layout y luz\): S2/);
  assert.match(r.message, /Escenas sin cámaras situadas \(cameras\): S1/);
  assert.equal((r.data as { ready: boolean }).ready, false);
  assert.doesNotMatch(r.message, /Storyboard visual/, "sin storyboard visual no habla de viñetas");
  console.log("✓ check_scene_continuity");
}


// generate_storyboard_masters: dry_run, sin confirmar y Director sin confirmación en su mensaje → nada.
{
  const dry = await sb.runGenerateStoryboardMasters({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(dry.status, "needs_confirmation");
  assert.equal(dry.cost_usd, Math.round(STORYBOARD_IMAGE_COST_USD * 10000) / 10000, "una maestra (S2 no tiene decorado)");
  assert.ok(dry.warnings?.some((w) => /S2: sin decorado/.test(w)));
  assert.equal((await sb.runGenerateStoryboardMasters({ node_code: "E1" }, ctx())).status, "needs_confirmation");
  const blocked = await sb.runGenerateStoryboardMasters({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx("director", "¿y eso qué es?"));
  assert.equal(blocked.status, "blocked");
  assert.equal(await jobsCount(), 0, "nada encolado");
  console.log("✓ masters: dry_run / sin confirmar / Director sin confirmación no encolan");
}

// Encola la maestra y la guarda sin aprobar.
{
  const r = await sb.runGenerateStoryboardMasters({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: STORYBOARD_IMAGE_COST_USD }, ctx("director", "Sí, adelante"));
  assert.equal(r.status, "ok", r.message);
  const jobs = await repo.listJobs(sid);
  assert.equal(jobs.length, 1);
  assert.equal(kicks, 1);
  const job = jobs[0];
  assert.deepEqual(job.target, { entity: "scene_master", id: node.id, slot: "S1" });
  const p = job.payload as { prompt: string; reference_image_urls: string[]; router_model: string; resolution: string };
  assert.deepEqual(p.reference_image_urls, ["https://cdn.x/elian-sheet.png", "https://cdn.x/taller.png"]);
  assert.equal(p.router_model, "google/nano-banana-3");
  assert.equal(p.resolution, "2K");
  assert.match(p.prompt, /ventana arriba a la derecha/);
  assert.match(p.prompt, /gafas negras, puestas/);
  assert.match(p.prompt, /puerta: abierta/);
  await applyJobResult(repo, job, "https://cdn.x/master-s1.png");
  await repo.updateJob(job.id, { status: "done" });
  const m = (await repo.getNode(node.id))!.scene_setups![0].master!;
  assert.equal(m.url, "https://cdn.x/master-s1.png");
  assert.equal(m.approved_at, null);
  console.log("✓ masters: encola con fichas y localización; la maestra llega sin aprobar");
}

// Fotogramas sin maestra aprobada: no encola.
{
  const r = await sb.runGenerateStoryboardFrames({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: 1 }, ctx());
  assert.equal(r.status, "blocked");
  assert.match(r.message, /maestra de S1 no está aprobada/);
  assert.match(r.message, /escena \(S2\) no tiene decorado/);
  assert.equal(await jobsCount(), 1);
  console.log("✓ frames: sin maestra aprobada no encola");
}

// Aprobación: el Director necesita un mensaje que apruebe imágenes; la UI aprueba sin más.
{
  const ko = await sb.runApproveStoryboardImages({ node_code: "E1", masters: ["S1"], user_confirmation: "sí" }, ctx("director", "Sí, adelante"));
  assert.equal(ko.status, "blocked");
  assert.equal((await repo.getNode(node.id))!.scene_setups![0].master!.approved_at, null);
  const ok = await sb.runApproveStoryboardImages({ node_code: "E1", masters: ["S1"], user_confirmation: "apruebo la maestra de S1" }, ctx("director", "Apruebo la maestra de S1"));
  assert.equal(ok.status, "ok", ok.message);
  assert.ok((await repo.getNode(node.id))!.scene_setups![0].master!.approved_at);
  console.log("✓ approve: el Director sin mensaje válido falla; con él aprueba");
}

// Fotogramas con la maestra aprobada: encola los B/C de S1; el «continúa» de S2 queda como previous_shot.
{
  const dry = await sb.runGenerateStoryboardFrames({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(dry.status, "needs_confirmation");
  assert.equal(await jobsCount(), 1, "dry_run no encola");
  const r = await sb.runGenerateStoryboardFrames({ node_code: "E1", user_confirmed_cost: true, estimated_cost_usd: dry.cost_usd }, ctx());
  assert.equal(r.status, "ok", r.message);
  const frames = (await repo.listJobs(sid)).filter((j) => j.target?.entity === "shot_keyframe");
  assert.deepEqual(frames.map((j) => j.target?.id).sort(), [s0.id, s1.id].sort());
  const p = frames[0].payload as { reference_image_urls: string[]; prompt: string };
  assert.equal(p.reference_image_urls[0], "https://cdn.x/master-s1.png", "la maestra va la primera");
  assert.ok(!p.reference_image_urls.includes("https://cdn.x/taller.png"), "sin la localización (ya está en la maestra)");
  assert.match(p.prompt, /Edit Image 1/);
  assert.equal((await repo.listShots(sid)).find((s) => s.id === s3.id)!.keyframe?.source, "previous_shot");
  for (const j of frames) {
    await applyJobResult(repo, j, `https://cdn.x/kf-${j.target?.id}.png`);
    await repo.updateJob(j.id, { status: "done" });
  }
  const kf = (await repo.listShots(sid)).find((s) => s.id === s0.id)!.keyframe!;
  assert.equal(kf.source, "scene_master");
  assert.equal(kf.approved_at, null);
  const ap = await sb.runApproveStoryboardImages({ node_code: "E1", scene_id: "S1", user_confirmation: "botón" }, ctx("user"));
  assert.equal(ap.status, "ok", ap.message);
  assert.ok((await repo.listShots(sid)).filter((s) => s.scene_id === "S1").every((s) => s.keyframe?.approved_at));
  console.log("✓ frames: B/C desde la maestra aprobada, A sin fotograma; la UI aprueba la escena");
}

// set_scene_setup cambiando el decorado: maestra y fotogramas de la escena sin aprobar.
{
  const r = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", layout: "ventana arriba a la IZQUIERDA; banco en el centro" }, ctx());
  assert.equal(r.status, "ok");
  assert.ok(r.warnings?.some((w) => /SIN aprobar/.test(w) && /#1, #2/.test(w)), JSON.stringify(r.warnings));
  assert.equal((await repo.getNode(node.id))!.scene_setups![0].master!.approved_at, null);
  assert.ok((await repo.listShots(sid)).filter((s) => s.scene_id === "S1").every((s) => !s.keyframe?.approved_at));
  // Solo cambiar continues_previous_scene no desaprueba nada.
  await sb.runApproveStoryboardImages({ node_code: "E1", masters: ["S1"], user_confirmation: "botón" }, ctx("user"));
  const r2 = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", continues_previous_scene: false }, ctx());
  assert.equal((r2.warnings ?? []).filter((w) => /aprobar/.test(w)).length, 0);
  assert.ok((await repo.getNode(node.id))!.scene_setups![0].master!.approved_at);
  console.log("✓ set_scene_setup desaprueba al cambiar el decorado (y solo entonces)");
}

// redo_storyboard_image: nota + sin aprobación; un «continúa» no tiene fotograma.
{
  assert.equal((await sb.runRedoStoryboardImage({ node_code: "E1", shot_order: 3, notes: "x" }, ctx())).code, "continues");
  const r = await sb.runRedoStoryboardImage({ node_code: "E1", scene_id: "S1", notes: "la ventana a la izquierda" }, ctx());
  assert.equal(r.status, "ok");
  const m = (await repo.getNode(node.id))!.scene_setups![0].master!;
  assert.equal(m.notes, "la ventana a la izquierda");
  assert.equal(m.approved_at, null);
  const again = await sb.runGenerateStoryboardMasters({ node_code: "E1", dry_run: true }, ctx());
  assert.equal(again.status, "needs_confirmation", "la maestra con nota entra por defecto");
  const r2 = await sb.runRedoStoryboardImage({ node_code: "E1", shot_order: 1, notes: "más cerca" }, ctx());
  assert.equal(r2.status, "ok");
  assert.equal((await repo.listShots(sid)).find((s) => s.id === s1.id)!.keyframe!.notes, "más cerca");
  console.log("✓ redo_storyboard_image");
}

// set_scene_setup guarda las cámaras.
{
  const r = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S2", layout: "Mirando a la ventana: banco delante de ella", lighting: "neón", cameras: [{ id: "A", position: "junto a la puerta, mirando a la ventana" }, { id: " B ", position: "junto a la ventana, mirando a la puerta" }] }, ctx());
  assert.equal(r.status, "ok");
  const setup = (await repo.getNode(node.id))!.scene_setups!.find((x) => x.scene_id === "S2")!;
  assert.deepEqual(setup.cameras?.map((c) => c.id), ["A", "B"]);
  const keep = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S2", lighting: "neón cian" }, ctx());
  assert.equal(keep.status, "ok");
  assert.equal((await repo.getNode(node.id))!.scene_setups!.find((x) => x.scene_id === "S2")!.cameras?.length, 2, "sin cameras se conservan");
  console.log("✓ set_scene_setup guarda las cámaras");
}

console.log("storyboard-tools: OK");
