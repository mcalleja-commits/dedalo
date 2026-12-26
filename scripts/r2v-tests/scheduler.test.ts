// Planificador de jobs: tope de vídeos a la vez (DEDALO_MAX_VIDEO_JOBS, por defecto 3) y de clips por lote
// (DEDALO_MAX_BATCH_CLIPS, por defecto 3). El orden dentro de un episodio lo dan las dependencias de cada job.
// Ejecutar: node --no-warnings scripts/r2v-tests/scheduler.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { selectStartable } = await import("@/lib/jobs/scheduler");
import type { Job } from "@/lib/types";

const job = (id: string, o: Partial<Job>): Job =>
  ({ id, series_id: "s", kind: "video", status: "queued", attempts: 0, cost_usd: 0, created_at: `2026-12-21T00:00:0${id.slice(-1)}Z`, ...o }) as Job;

// 1) Con DEDALO_MAX_VIDEO_JOBS=1: lote con 3 clips en cola y nada en curso, solo arranca UNO.
process.env.DEDALO_MAX_VIDEO_JOBS = "1";
{
  const q = [job("v1", { batch_id: "b", shot_id: "a", order_index: 0 }), job("v2", { batch_id: "b", shot_id: "b", order_index: 1 }), job("v3", { batch_id: "b", shot_id: "c", order_index: 2 })];
  const r = selectStartable(q, q);
  assert.deepEqual(r.map((j) => j.id), ["v1"]);
}
// 2) Un vídeo directo en curso: no arranca ningún otro vídeo (ni directo ni de lote), pero sí una imagen.
{
  const running = job("v0", { status: "running" });
  const q = [job("v1", {}), job("v2", { batch_id: "b", shot_id: "x" }), job("i1", { kind: "image" })];
  const r = selectStartable(q, [running, ...q]);
  assert.deepEqual(r.map((j) => j.id), ["i1"]);
}
delete process.env.DEDALO_MAX_VIDEO_JOBS;
// 3) Con DEDALO_MAX_VIDEO_JOBS=2 arrancan dos.
{
  process.env.DEDALO_MAX_VIDEO_JOBS = "2";
  const q = [job("v1", {}), job("v2", {}), job("v3", {})];
  assert.equal(selectStartable(q, q).length, 2);
  delete process.env.DEDALO_MAX_VIDEO_JOBS;
}
// 4) Por defecto (25-12-2026): hasta 3 vídeos a la vez y 3 clips de lote.
{
  const q = [0, 1, 2, 3].map((k) => job(`v${k}`, { batch_id: "b", shot_id: `s${k}`, order_index: k }));
  assert.deepEqual(selectStartable(q, q).map((j) => j.id), ["v0", "v1", "v2"]);
  const running = [job("r1", { status: "running" }), job("r2", { status: "running" })];
  assert.equal(selectStartable(q, [...running, ...q]).length, 1, "dos en curso: queda un hueco");
}
console.log("scheduler: topes de vídeos y clips OK");
