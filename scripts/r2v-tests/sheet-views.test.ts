// La hoja de referencia de la localización manda (26-12-2026): rejilla de 6 paneles, mapa de la habitación,
// cámaras = vistas 1-4, `set_scene_setup` saca layout y cámaras de la hoja (ignora los del Director), la viñeta
// parte de la vista de su cámara y, con eso, generate_episode no encola maestra. Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/sheet-views.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-sheet-views-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);
(globalThis as { __dedaloJobsEngine?: unknown }).__dedaloJobsEngine = { kick() {}, startHeartbeat() {} };

const sv = await import("@/lib/storyboard/sheet-views");
const { JsonRepo } = await import("@/lib/repo/json");
const sb = await import("@/lib/director/tool-groups/storyboard");
const { SHOT_TOOLS } = await import("@/lib/director/tool-groups/shots");
const { buildShotKeyframeJob } = await import("@/lib/storyboard/prompts");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { LocationSheetViews, RoomMap, ShotState } from "@/lib/types";

// ── Rejilla: fondo blanco, 6 paneles oscuros y una franja de rótulo bajo cada fila.
{
  const W = 900, H = 500;
  const g = new Uint8Array(W * H).fill(250);
  const panel = (x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) g[y * W + x] = 40 + ((x * 7 + y * 3) % 60);
  };
  const label = (x0: number, y0: number) => {
    for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 60; x += 3) g[y * W + x] = 10;
  };
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
    panel(10 + c * 300, 10 + r * 250, 280, 210);
    label(10 + c * 300, 228 + r * 250);
  }
  const { boxes, method } = sv.detectSheetPanels(g, W, H);
  assert.equal(method, "gutters");
  assert.equal(boxes.length, 6);
  for (const [i, b] of boxes.entries()) {
    const c = i % 3, r = Math.floor(i / 3);
    assert.ok(b.left >= 10 + c * 300 && b.left + b.width <= 290 + c * 300, `panel ${i + 1} x`);
    assert.ok(b.top >= 10 + r * 250 && b.top + b.height <= 220 + r * 250, `panel ${i + 1} y (sin el rótulo)`);
  }
  // Una imagen sin calles: rejilla igual.
  const flat = sv.detectSheetPanels(new Uint8Array(W * H).fill(90), W, H);
  assert.equal(flat.method, "grid");
  assert.equal(flat.boxes.length, 6);
  console.log("✓ paneles de la hoja (calles blancas y rejilla de reserva)");
}

// ── Mapa y cámaras.
const MAP: RoomMap = {
  back: "ventana redonda", left: "estanterías", right: "bancos con cajones y panel de herramientas", front: "puerta metálica en el centro",
  center: "mesa de trabajo", light: "neón por la ventana",
  views: [1, 2, 3, 4].map((v) => ({ view: v, camera: `cámara de la vista ${v}`, shows: `lo de la vista ${v}` })),
};
{
  const parsed = sv.parseRoomMap(`Aquí va: ${JSON.stringify(MAP)} fin`);
  assert.deepEqual(parsed, MAP);
  assert.equal(sv.parseRoomMap("no es json"), null);
  const layout = sv.roomMapLayout(MAP);
  assert.match(layout, /fondo: ventana redonda/);
  assert.match(layout, /frente, a espaldas de la cámara A: puerta metálica/);
  assert.match(layout, /pared derecha: bancos con cajones/);
  console.log("✓ mapa de la habitación");
}
const SHEET = "https://cdn.x/taller-sheet.jpg";
const VIEWS: LocationSheetViews = {
  sheet_url: SHEET, room_map: MAP, method: "gutters", read_at: "2026-12-26T00:00:00Z",
  views: (["wide", "reverse", "left", "right", "feature", "detail"] as const).map((kind, i) => ({ index: i + 1, kind, url: `https://cdn.x/view${i + 1}.jpg` })),
};
{
  const cams = sv.camerasFromSheet(VIEWS);
  assert.deepEqual(cams.map((c) => c.id), ["A", "B", "C", "D"]);
  assert.equal(cams[1].view_url, "https://cdn.x/view2.jpg");
  assert.match(cams[1].position, /ángulo inverso/);
  assert.equal(sv.cameraViewUrl(cams, "b"), "https://cdn.x/view2.jpg");
  assert.equal(sv.keyframeBase({ cameras: cams, master: null }, { state: { view: { camera: "D" } } })?.source, "sheet_view");
  assert.equal(sv.keyframeBase({ cameras: cams, master: { url: "https://cdn.x/m.png" } }, { state: { view: { camera: "Z" } } })?.source, "scene_master");
  assert.equal(sv.keyframeBase({ cameras: [], master: null }, { state: null }), null);
  assert.equal(sv.sheetViewsReady({ sheet_url: SHEET, sheet_views: VIEWS }), true);
  assert.equal(sv.sheetViewsReady({ sheet_url: "https://cdn.x/otra.jpg", sheet_views: VIEWS }), false, "hoja cambiada: hay que leerla otra vez");
  console.log("✓ cámaras = vistas de la hoja");
}

// ── set_scene_setup + viñeta + generate_episode.
let reads = 0;
sb.storyboardDeps.kick = async () => {};
sb.storyboardDeps.readSheet = async () => {
  reads++;
  return VIEWS;
};
const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES", aspect_ratio: "9:16" });
const sid = series.id;
const elian = await repo.createCharacter({ series_id: sid, name: "Elian", alias: "elian", sheet_url: "https://cdn.x/elian-sheet.png" });
const taller = await repo.createLocation({ series_id: sid, name: "Taller", alias: "taller", image_url: "https://cdn.x/taller.png", sheet_url: SHEET });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const scene = { id: "S1", order_index: 0, heading: "INT. TALLER — NOCHE", location_id: taller.id, character_ids: [elian.id], objective: "", conflict: "", change: "", audience_before: "", audience_after: "", beats: [], duration_seconds: 10 };
await repo.updateNode(node.id, { script_doc: { status: "approved", scenes: [scene] } as never });
const st = (camera: string): ShotState => ({
  view: { camera, foreground: "@elian", background: "la pared", left_to_right: ["@elian"] },
  characters: [{ ref: "@elian", look: "default", accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "delante de la mesa" }],
  props: [], environment: [], allowed_changes: [], forbidden_changes: [],
});
const s0 = await repo.createShot({ series_id: sid, node_id: node.id, order_index: 0, scene_id: "S1", transition: "cut", character_ids: [elian.id], shot_type: "plano medio", duration_seconds: 5, description: "Elian delante de la mesa.", camera_motion: "fija", state: st("B") } as never);
const ctx = (): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor: "user" });

{
  const r = await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", layout: "pared derecha: la puerta corredera", cameras: [{ id: "A", position: "inventada" }], lighting: "neón cian" }, ctx());
  assert.equal(r.status, "ok", r.message);
  const setup = (await repo.getNode(node.id))!.scene_setups![0];
  assert.match(setup.layout, /frente, a espaldas de la cámara A: puerta metálica/);
  assert.doesNotMatch(setup.layout, /corredera/, "el layout del Director no contradice la hoja");
  assert.deepEqual(setup.cameras!.map((c) => c.id), ["A", "B", "C", "D"]);
  assert.match(JSON.stringify(r.warnings), /ignorado el layout/);
  assert.match(r.message, /Cámaras/);
  assert.equal((await repo.listLocations(sid)).find((l) => l.id === taller.id)!.sheet_views?.sheet_url, SHEET, "la hoja leída se guarda en la localización");
  await sb.runSetSceneSetup({ node_code: "E1", scene_id: "S1", lighting: "neón cian, lámpara encendida" }, ctx());
  assert.equal(reads, 1, "la hoja ya leída no se vuelve a leer");
  console.log("✓ set_scene_setup: mapa y cámaras salen de la hoja");

  const graph = (await repo.getGraph(sid))!;
  const job = buildShotKeyframeJob(graph, graph.nodes[0], graph.shots.find((s) => s.id === s0.id)!, setup);
  assert.equal((job.payload.reference_image_urls as string[])[0], "https://cdn.x/view2.jpg", "la viñeta parte de la vista de su cámara");
  assert.match(job.prompt, /empty set seen from this shot's camera/);
  assert.doesNotMatch(job.prompt, /set layout does not move/);
  assert.equal(job.payload.keyframe_base, "sheet_view");
  console.log("✓ la viñeta parte de la vista de la hoja");
}

{
  await repo.updateSeries(sid, {
    production_settings: {
      provider: "vulcano", model: "muse", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: false, description: null },
      model_limits: { min_duration_seconds: 4, max_duration_seconds: 15, resolutions: ["720p"], aspect_ratios: ["9:16"], native_audio: true, cost_per_second: 0.1 },
      visual_storyboard: "on", generation_order: "plan",
    } as never,
  });
  const tool = SHOT_TOOLS.find((t) => t.name === "generate_episode")!;
  const run = (input: Record<string, unknown>) => tool.run(tool.schema.parse(input) as never, ctx()) as Promise<unknown>;
  const dry = JSON.stringify(await run({ node_code: "E1", ignore_scene_qa: true }));
  const cost = Number(/estimated_cost_usd\\?"?:\s*([\d.]+)/.exec(dry)?.[1]);
  assert.ok(cost > 0, dry);
  assert.doesNotMatch(dry, /decorado\(s\) de escena/, "sin maestra: la viñeta sale de la hoja");
  await run({ node_code: "E1", ignore_scene_qa: true, user_confirmed_cost: true, estimated_cost_usd: cost });
  const jobs = await repo.listJobs(sid);
  assert.equal(jobs.filter((j) => j.target?.entity === "scene_master").length, 0);
  const kf = jobs.find((j) => j.target?.entity === "shot_keyframe");
  assert.ok(kf);
  assert.equal(kf!.depends_on_job_ids ?? null, null, "la viñeta no espera a ninguna maestra");
  console.log("✓ generate_episode: viñeta desde la hoja, sin maestra");
}
console.log("sheet-views OK");
