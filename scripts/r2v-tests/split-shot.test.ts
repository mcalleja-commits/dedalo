// split_shot: parte un plano en dos (línea de tiempo repartida y rebasada, frases elegidas al segundo,
// siguientes renumerados, los dos a rehacer). Repo JSON temporal, sin red.
// Ejecutar: node --no-warnings scripts/r2v-tests/split-shot.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
const dir = mkdtempSync(path.join(tmpdir(), "dedalo-split-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const { runSplitShot } = await import("@/lib/director/tool-groups/split-shot");
import type { ToolContext } from "@/lib/director/tool-groups/shared";

const repo = new JsonRepo();
const series = await repo.createSeries({ title: "X", language: "es-ES" });
const sid = series.id;
const node = await repo.createNode({ series_id: sid, code: "E1" });
const mk = (o: number, extra: Record<string, unknown> = {}) => repo.createShot({ series_id: sid, node_id: node.id, order_index: o, duration_seconds: 10, description: `P${o}`, ...extra } as never);
await mk(0);
const big = await mk(1, {
  duration_seconds: 15, scene_id: "S3", character_ids: ["a"], prop_ids: ["p"], clip_video_url: "https://x/c.mp4", approved_at: "2026-01-01", transition: "cut",
  timeline: [{ from: 0, to: 3, action: "a" }, { from: 3, to: 9.5, action: "b" }, { from: 9.5, to: 15, action: "c" }],
});
const after = await mk(2);
await repo.createLine({ series_id: sid, node_id: node.id, shot_id: big.id, order_index: 0, text: "uno", kind: "dialogue" } as never);
await repo.createLine({ series_id: sid, node_id: node.id, shot_id: big.id, order_index: 1, text: "dos", kind: "dialogue" } as never);
const tool = { run: runSplitShot };
const ctx: ToolContext = { repo, state: { seriesId: sid }, emit: () => {}, actor: "user" };

assert.match(await tool.run({ node_code: "E1", shot_order: 1, first_duration_seconds: 15 }, ctx), /debe durar menos/);
const msg = await tool.run({ node_code: "E1", shot_order: 1, first_duration_seconds: 8, lines_to_second: [1] }, ctx);
assert.match(msg, /partido en #2 \(8s, 1 frase\(s\)\) y #3 \(7s, 1 frase\(s\)/);
const shots = (await repo.listShots(sid)).sort((a, b) => a.order_index - b.order_index);
assert.deepEqual(shots.map((s) => s.duration_seconds), [10, 8, 7, 10]);
const [, first, second, last] = shots;
assert.equal(first.id, big.id);
assert.equal(last.id, after.id);
assert.equal(first.clip_stale, true);
assert.equal(first.approved_at, null);
assert.deepEqual(first.timeline, [{ from: 0, to: 3, action: "a" }, { from: 3, to: 8, action: "b" }]);
assert.deepEqual(second.timeline, [{ from: 0, to: 1.5, action: "b" }, { from: 1.5, to: 7, action: "c" }]);
assert.equal(second.scene_id, "S3");
assert.deepEqual(second.prop_ids, ["p"]);
assert.equal(second.clip_video_url ?? null, null);
assert.equal(second.transition, "cut");
const lines = await repo.listLines(sid);
assert.equal(lines.find((l) => l.text === "dos")!.shot_id, second.id);
assert.equal(lines.find((l) => l.text === "dos")!.order_index, 0);
assert.equal(lines.find((l) => l.text === "uno")!.shot_id, first.id);
console.log("split-shot: OK");
