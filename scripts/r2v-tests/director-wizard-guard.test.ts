// Test de la guarda del paso 1 del asistente (src/lib/director/tool-groups/core.ts): formato e
// idioma de la serie son preguntas OBLIGATORIAS (ver SKILL.md regla 5) y `set_wizard_step` no debe
// dejar cerrar el paso "idea" como completed mientras el usuario no las haya confirmado de verdad
// con `set_series_format_and_language`. Series legacy (el paso "idea" ya estaba completed antes de
// que existiera este campo) no se bloquean retroactivamente.
// Ejecutar: node scripts/r2v-tests/director-wizard-guard.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Series, WizardState } from "@/lib/types";
import type { Repo } from "@/lib/repo";
import type { ToolContext } from "@/lib/director/tool-groups/shared";

register("./_alias-loader.mjs", import.meta.url);

const { CORE_TOOLS } = await import("@/lib/director/tool-groups/core");

const setWizardStep = CORE_TOOLS.find((t) => t.name === "set_wizard_step")!;
const setFormatAndLanguage = CORE_TOOLS.find((t) => t.name === "set_series_format_and_language")!;
assert.ok(setWizardStep, "set_wizard_step debe existir");
assert.ok(setFormatAndLanguage, "set_series_format_and_language debe existir");

/** Repo falso en memoria: una sola serie, sin tocar ningún proveedor ni disco. */
function makeCtx(initialWizard: WizardState | null): { ctx: ToolContext; getSeries: () => Series } {
  let series: Series = {
    id: "s1",
    title: "Serie de prueba",
    format: "interactive",
    type: "serie",
    language: "es-ES",
    aspect_ratio: "9:16",
    status: "writing",
    wizard: initialWizard,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const repo = {
    getSeries: async () => series,
    updateSeries: async (_sid: string, patch: Partial<Series>) => {
      series = { ...series, ...patch };
      return series;
    },
    listSeasons: async () => [],
    listNodes: async () => [],
    listChoices: async () => [],
  } as unknown as Repo;
  return {
    ctx: { repo, state: { seriesId: "s1" }, emit: () => {}, actor: "director" },
    getSeries: () => series,
  };
}

// ── 1) Serie nueva, sin confirmar nada: cerrar "idea" como completed debe rechazarse ───────────────
{
  const { ctx, getSeries } = makeCtx(null);
  const result = await setWizardStep.run({ step: "idea", status: "completed" }, ctx);
  assert.match(result, /formato/i, "debe mencionar que falta el formato");
  assert.match(result, /idioma/i, "debe mencionar que falta el idioma");
  assert.notEqual(getSeries().wizard?.steps?.idea, "completed", "no debe marcarse completed si está bloqueado");
}
console.log("idea bloqueado sin confirmar OK");

// ── 2) Tras confirmar formato e idioma con set_series_format_and_language, sí se puede cerrar ──────
{
  const { ctx, getSeries } = makeCtx(null);
  const confirmMsg = await setFormatAndLanguage.run({ format: "linear", language: "en-US" }, ctx);
  assert.match(confirmMsg, /formato/i);
  assert.match(confirmMsg, /idioma/i);
  assert.equal(getSeries().wizard?.confirmed?.format, true);
  assert.equal(getSeries().wizard?.confirmed?.language, true);
  assert.equal(getSeries().format, "linear");
  assert.equal(getSeries().language, "en-US");

  const result = await setWizardStep.run({ step: "idea", status: "completed" }, ctx);
  assert.match(result, /idea.*completed/i, "debe cerrar el paso una vez confirmados formato e idioma");
  assert.equal(getSeries().wizard?.steps?.idea, "completed");
}
console.log("idea permitido tras confirmar formato e idioma OK");

// ── 3) Serie legacy: "idea" ya estaba completed antes de que existiera `confirmed` ─────────────────
{
  const { ctx, getSeries } = makeCtx({ steps: { idea: "completed" } }); // sin `confirmed`
  const result = await setWizardStep.run({ step: "idea", status: "completed" }, ctx);
  assert.doesNotMatch(result, /⚠️/, "una serie legacy ya completed no debe bloquearse retroactivamente");
  assert.equal(getSeries().wizard?.steps?.idea, "completed");
}
console.log("serie legacy con idea ya completed no se bloquea OK");

console.log("director-wizard-guard: todos los tests OK");
