// Tests de dos guardas del Director (src/lib/director/tool-groups/shared.ts y elements.ts), sin
// tocar ningún proveedor ni repo real:
//  1) `isConfirmationMessage`: el último mensaje del usuario tiene que ser la confirmación de VERDAD,
//     no una heredada de turnos atrás (incidente real de `generate_episodes`, ver shared.ts).
//  2) El guardado de `dry_run` en las tools de imagen de elementos (generate_character_portrait):
//     con `dry_run:true` nunca debe encolar un job, lo pida el Director o la UI (antes el Director lo
//     ignoraba y el job se encolaba y cobraba igual).
// Ejecutar: node scripts/r2v-tests/director-guards.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Character } from "@/lib/types";
import type { Repo } from "@/lib/repo";
import type { ToolContext } from "@/lib/director/tool-groups/shared";

register("./_alias-loader.mjs", import.meta.url);

const { isConfirmationMessage } = await import("@/lib/director/tool-groups/shared");
const { CHARACTER_TOOLS } = await import("@/lib/director/tool-groups/elements");

// ── 1) isConfirmationMessage ────────────────────────────────────────────────────────────────────

assert.equal(isConfirmationMessage("Sí, adelante", 107.79), true, "afirmación simple");
assert.equal(isConfirmationMessage("Vale, genera el episodio", 12), true, "afirmación con más texto detrás");
assert.equal(isConfirmationMessage("Toda la serie (~$107.79)", 107.79), true, "opción de present_options con el importe mostrado");
assert.equal(isConfirmationMessage("¿qué duración tiene toda la serie?", 107.79), false, "incidente real: una pregunta NO es confirmación");
assert.equal(isConfirmationMessage("Cambia el título a 'Sombras'", 107.79), false, "cambiar de tema no es confirmación");
assert.equal(isConfirmationMessage("", 107.79), false, "mensaje vacío");
assert.equal(isConfirmationMessage(undefined, 107.79), false, "sin mensaje");
assert.equal(isConfirmationMessage("sí", undefined), true, "afirmación sin coste que comparar (igual vale)");
console.log("isConfirmationMessage OK");

// ── 2) dry_run nunca encola (generate_character_portrait) ──────────────────────────────────────────

const character: Character = {
  id: "c1", series_id: "s1", name: "Max", locked_prompt: "a locked prompt", created_at: "2026-01-01",
};

/** Repo falso: `createJob` revienta si se llama (dry_run/sin confirmar tienen que cortar antes de eso). */
function makeCtx(actor: ToolContext["actor"]): { ctx: ToolContext } {
  const repo = {
    listCharacters: async () => [character],
    createJob: async () => {
      throw new Error("createJob no debería llamarse: dry_run:true (o sin confirmar) tiene que cortar antes");
    },
  } as unknown as Repo;
  return { ctx: { repo, state: { seriesId: "s1" }, emit: () => {}, actor } };
}

const portraitTool = CHARACTER_TOOLS.find((t) => t.name === "generate_character_portrait")!;
assert.ok(portraitTool?.runStructured, "generate_character_portrait debe tener runStructured");

// 2a) Director con dry_run:true: antes del fix, el Director lo ignoraba y generaba igual.
{
  const { ctx } = makeCtx("director");
  const outcome = await portraitTool.runStructured!({ character_id: "c1", dry_run: true }, ctx);
  assert.equal(outcome.status, "needs_confirmation", "dry_run:true del Director debe cortar sin generar");
  assert.equal(typeof outcome.cost_usd, "number");
}
console.log("dry_run (actor director) OK — no encola");

// 2b) UI (actor "user") con dry_run:true: ya funcionaba antes; sigue funcionando.
{
  const { ctx } = makeCtx("user");
  const outcome = await portraitTool.runStructured!({ character_id: "c1", dry_run: true }, ctx);
  assert.equal(outcome.status, "needs_confirmation");
}
console.log("dry_run (actor user) OK — no encola");

// 2c) UI sin user_confirmed_cost: tampoco debe encolar (ya era el comportamiento correcto).
{
  const { ctx } = makeCtx("user");
  const outcome = await portraitTool.runStructured!({ character_id: "c1" }, ctx);
  assert.equal(outcome.status, "needs_confirmation");
}
console.log("sin confirmar (actor user) OK — no encola");

console.log("director-guards: todos los tests OK");
