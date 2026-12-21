// Repaso interno de la planificación (src/lib/scene-autofix.ts): validación de lo que propone el corrector
// y qué hallazgos se intentan arreglar en el clip. La llamada al modelo no se prueba aquí (sin LLM en tests).
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { cleanTimeline, fixableFindings } = await import("@/lib/scene-autofix");

// 1) Tramos: de 0 a la duración, sin solapes; si no, se queda el original (null).
{
  const ok = cleanTimeline([{ from: 3, to: 8, action: "b" }, { from: 0, to: 3, action: "a" }], 8);
  assert.deepEqual(ok?.map((b) => b.action), ["a", "b"], "se ordenan");
  assert.equal(cleanTimeline([{ from: 1, to: 8, action: "a" }], 8), null, "no empieza en 0");
  assert.equal(cleanTimeline([{ from: 0, to: 6, action: "a" }], 8), null, "no llega al final");
  assert.equal(cleanTimeline([{ from: 0, to: 5, action: "a" }, { from: 4, to: 8, action: "b" }], 8), null, "se solapan");
  assert.equal(cleanTimeline("no", 8), null, "no es una lista");
  console.log("scene-autofix 1: OK");
}

// 2) Se corrigen los hallazgos del revisor y los fijos de contenido; no los que no son del clip.
{
  const f = (source: "review" | "compiler", message: string) => ({ severity: "warning" as const, source, message, where: null, fix: null });
  const qa = {
    shot_id: "s", order: 0, review_status: "ok" as const, review: null, prompt: "",
    blockers: [f("compiler", "Falta la hoja de referencia de Kael.")],
    warnings: [
      f("review", "La cámara se detiene dos veces."),
      f("compiler", "la frase de Lyanna necesita ~3.6 s y acaba en 3.9 s, dentro del tramo siguiente: alarga este tramo o acorta la frase."),
      f("compiler", "Kael no tiene voz asignada."),
    ],
  };
  const got = fixableFindings(qa).map((x) => x.message);
  assert.equal(got.length, 2, JSON.stringify(got));
  assert.ok(got.some((m) => m.includes("se detiene dos veces")));
  assert.ok(got.some((m) => m.includes("acorta la frase")));
  console.log("scene-autofix 2: OK");
}
