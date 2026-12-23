// La portada se propone antes de generarse (propose_cover → generate_cover), petición del usuario del
// 23-12-2026: el Director pedía generar sin contar de qué se componía. Sin red ni proveedores.
// Ejecutar: node --no-warnings scripts/r2v-tests/cover-proposal.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Series } from "@/lib/types";
import type { Repo } from "@/lib/repo";
import type { ToolContext } from "@/lib/director/tool-groups/shared";

register("./_alias-loader.mjs", import.meta.url);
const { COVER_TOOLS: PRODUCTION_TOOLS } = await import("@/lib/director/tool-groups/cover");
const propose = PRODUCTION_TOOLS.find((t) => t.name === "propose_cover")!;
const generate = PRODUCTION_TOOLS.find((t) => t.name === "generate_cover")!;

let series = { id: "s1", title: "Fuera de su tiempo", wizard: { steps: { cover: "in_progress" } } } as unknown as Series;
const jobs: Array<Record<string, unknown>> = [];
const repo = {
  getSeries: async () => series,
  updateSeries: async (_id: string, patch: Partial<Series>) => (series = { ...series, ...patch }),
  listCharacters: async () => [{ id: "jack", series_id: "s1", name: "Jack Callahan", locked_prompt: "x", created_at: "" }],
  listLocations: async () => [],
  listProps: async () => [],
  createJob: async (j: Record<string, unknown>) => (jobs.push(j), { id: "job1", ...j }),
} as unknown as Repo;
const ctx = (lastUserText: string): ToolContext => ({ repo, state: { seriesId: "s1" }, emit: () => {}, actor: "director", lastUserText });

// 1) Sin propuesta, el Director no puede generar aunque el usuario confirme.
{
  const out = await generate.run({}, ctx("Sí, genera la portada"));
  assert.match(String(out), /propose_cover/);
  assert.equal(jobs.length, 0);
}

// 2) La propuesta se guarda y devuelve el resumen por partes.
const input = {
  title_text: "Fuera de su tiempo", concept_name: "Dos cielos",
  scene: "Jack en la cabina, mirando hacia arriba.", characters: "Jack con el equipo de vuelo.",
  place_light: "Tormenta verde y violeta arriba, cielo azul de 2026 abajo.", title_design: "Arriba, letras de metal remachado.",
  why: "Un piloto entre dos épocas.", prompt: "A WWII pilot…", character_refs: [{ character_id: "jack" }],
};
{
  const out = String(await propose.run(input, ctx("Sí, vamos con la portada")));
  for (const s of ["Qué se ve", "Personajes y vestuario", "Lugar y luz", "Título", "Por qué funciona", "Jack Callahan", "Coste"]) assert.ok(out.includes(s), s);
  assert.equal(series.wizard?.cover_proposal?.concept_name, "Dos cielos");
  assert.equal(series.wizard?.steps?.cover, "in_progress", "no borra los pasos del asistente");
}

// 3) En el mismo turno (el usuario aún no la ha visto) no se genera.
{
  const out = await generate.run({}, ctx("Sí, vamos con la portada"));
  assert.match(String(out), /mismo turno/);
  assert.equal(jobs.length, 0);
}

// 4) El usuario contesta y confirma: genera la propuesta tal cual (no lo que pase el Director) y la marca usada.
{
  const out = await generate.run({ prompt: "otro prompt distinto" }, ctx("Generar así (~$0.15)"));
  assert.match(String(out), /Portada "Dos cielos" encolada/, String(out));
  assert.equal(jobs.length, 1);
  assert.ok(JSON.stringify(jobs[0].payload).includes("A WWII pilot"), "usa el prompt de la propuesta");
  assert.ok(series.wizard?.cover_proposal?.used_at, "la propuesta queda usada");
  const again = await generate.run({ force: true }, ctx("Sí, otra"));
  assert.match(String(again), /propose_cover/, "una propuesta usada no sirve para otra portada");
}
console.log("cover-proposal: propuesta obligatoria, por partes y generada tal cual OK");
