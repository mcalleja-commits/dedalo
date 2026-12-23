// Planificador de jobs: los vídeos se generan de uno en uno (DEDALO_MAX_VIDEO_JOBS, por defecto 1).
// Ejecutar: node --no-warnings scripts/r2v-tests/scheduler.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { selectStartable } = await import("@/lib/jobs/scheduler");
import type { Job } from "@/lib/types";

const job = (id: string, o: Partial<Job>): Job =>
  ({ id, series_id: "s", kind: "video", status: "queued", attempts: 0, cost_usd: 0, created_at: `2026-12-21T00:00:0${id.slice(-1)}Z`, ...o }) as Job;

// 1) Lote con 3 clips en cola y nada en curso: solo arranca UNO.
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
// 3) Con DEDALO_MAX_VIDEO_JOBS=2 arrancan dos.
{
  process.env.DEDALO_MAX_VIDEO_JOBS = "2";
  const q = [job("v1", {}), job("v2", {}), job("v3", {})];
  assert.equal(selectStartable(q, q).length, 2);
  delete process.env.DEDALO_MAX_VIDEO_JOBS;
}
console.log("scheduler: vídeos de uno en uno OK");
