// Carrera del repo JSON: crear jobs mientras el propio proceso vuelca db.json no debe perder ninguno.
// Antes (22-12-2026) un load() entre el rename y el sellado del mtime recargaba del disco y la
// operación en curso pisaba la caché: el job «encolado» desaparecía. Sin red; usa un .data temporal.
// Ejecutar: node --no-warnings scripts/r2v-tests/json-repo-race.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-json-race-"));
mkdirSync(path.join(dir, ".data"));
// Fichero grande (~8 MB) para que cada volcado tarde y la ventana de la carrera exista.
const filler = Array.from({ length: 4000 }, (_, i) => ({ id: `old${i}`, series_id: "s", kind: "image", status: "done", payload: { pad: "x".repeat(2000) }, created_at: "2026-01-01T00:00:00Z" }));
writeFileSync(path.join(dir, ".data", "db.json"), JSON.stringify({ jobs: filler }));
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const repo = new JsonRepo();
const created: string[] = [];
const ops: Promise<unknown>[] = [];
for (let i = 0; i < 60; i++) {
  ops.push(repo.createJob({ series_id: "s", kind: "video" }).then((j) => created.push(j.id)));
  ops.push(repo.listJobs("s"));
  if (i % 10 === 0) ops.push(new Promise((r) => setTimeout(r, 120)));
  await new Promise((r) => setTimeout(r, 15));
}
await Promise.all(ops);
await new Promise((r) => setTimeout(r, 1500)); // deja terminar los volcados

const inMemory = new Set((await repo.listJobs("s")).map((j) => j.id));
const onDisk = new Set((JSON.parse(readFileSync(path.join(dir, ".data", "db.json"), "utf8")).jobs as { id: string }[]).map((j) => j.id));
const lostMem = created.filter((id) => !inMemory.has(id));
const lostDisk = created.filter((id) => !onDisk.has(id));
assert.equal(lostMem.length, 0, `jobs perdidos en memoria: ${lostMem.length}/${created.length}`);
assert.equal(lostDisk.length, 0, `jobs perdidos en disco: ${lostDisk.length}/${created.length}`);
console.log(`✓ ${created.length} jobs creados durante volcados, ninguno perdido`);
process.exit(0);
