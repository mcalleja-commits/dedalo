// QA de la escena (src/lib/scene-qa.ts): comprobaciones fijas + revisión de coherencia guardada.
// Sin red ni LLM (DEDALO_LLM sin definir). Ejecutar: node --no-warnings scripts/r2v-tests/scene-qa.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { SceneReview } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);

delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";
process.env.DEDALO_VIDEO_MODEL_SOURCE = "json";

const { qaShot, qaShots, qaReportText, compileForQA, reviewHash, savedReviewFor } = await import("@/lib/scene-qa");
const { makeGraph, makeShot, makeLine, maria } = await import("./_fixtures");

const SEEDANCE = { provider: "wiroai", model: "bytedance/seedance-2-5-reference" };
const shot = makeShot({
  id: "s1",
  transition: "cut",
  ...SEEDANCE,
  duration_seconds: 8,
  description: "@maria mira el mar al amanecer, todavía azul oscuro.",
  timeline: [
    { from: 0, to: 4, action: "@maria mira el mar turquesa." },
    { from: 4, to: 8, action: "@maria sonríe." },
  ],
});
const narration = makeLine({ id: "n1", shot_id: "s1", kind: "narration", character_id: null, speaker: "Narrador", text: "Amanece." });
const graph = makeGraph({ shots: [shot], characters: [maria], lines: [narration] });

// 1) Sin LLM: solo comprobaciones fijas; la revisión queda «unavailable» y no se guarda nada.
{
  const saved: unknown[] = [];
  const r = await qaShot({ graph, shot: { ...shot }, review: "run", updateShot: async (_id, p) => void saved.push(p) });
  assert.equal(r.review_status, "unavailable");
  assert.equal(saved.length, 0);
  assert.ok(r.warnings.some((w) => w.source === "compiler" && /no tiene personaje/.test(w.message)), "la narración sin narrador avisa");
  assert.match(r.prompt, /^REFERENCES:/);
}

// 2) Revisión guardada del mismo prompt: se reutiliza; sus blockers frenan; ignorada, pasan a avisos.
{
  const { prompt } = compileForQA(graph, shot);
  const review: SceneReview = {
    hash: reviewHash(prompt, [narration], null),
    checked_at: "2026-12-20T00:00:00Z",
    findings: [
      { severity: "blocker", where: "TIMELINE 0-4 s", message: "SCENE dice «azul oscuro» y el tramo «turquesa».", fix: "Cambia el tramo a «el mar azul oscuro».", source: "review" },
      { severity: "warning", where: "END STATE", message: "Falta el «así termina».", fix: null, source: "review" },
    ],
  };
  const withReview = { ...shot, scene_review: review };
  const r = await qaShot({ graph, shot: withReview, review: "saved" });
  assert.equal(r.review_status, "ok");
  assert.equal(r.blockers.length, 1);
  assert.equal(r.blockers[0].where, "TIMELINE 0-4 s");
  const text = qaReportText([r], "N1");
  assert.match(text, /1 bloqueo/);
  assert.match(text, /Clip #1/);
  assert.match(text, /Arreglo: Cambia el tramo/);

  const ign = await qaShot({ graph, shot: { ...withReview, scene_review: { ...review, ignored: true } }, review: "saved" });
  assert.equal(ign.review_status, "ignored");
  assert.equal(ign.blockers.length, 0);
  assert.ok(ign.warnings.some((w) => /^\(ignorado por el usuario\)/.test(w.message)));

  // Si el clip cambia, la revisión guardada se marca desfasada y no cuenta.
  const changed = { ...withReview, description: "@maria mira el mar al mediodía." };
  const st = await qaShot({ graph: { ...graph, shots: [changed] }, shot: changed, review: "saved" });
  assert.equal(st.review_status, "stale");
  assert.equal(st.blockers.length, 0);
  assert.equal(savedReviewFor({ ...graph, shots: [changed] }, changed, compileForQA(graph, changed).prompt)?.stale, true);
  assert.equal(savedReviewFor(graph, withReview, prompt)?.stale, false);
}

// 3) Comprobaciones fijas: un blocker del compilador (Start & end frame sin imágenes) no se puede ignorar.
{
  const fl = { ...shot, id: "s2", generation_mode: "first_last" as const, start_frame_url: null, end_frame_url: null };
  const [r] = await qaShots({ graph: { ...graph, shots: [fl] }, shots: [fl], review: "saved" });
  assert.ok(r.blockers.some((b) => b.source === "compiler" && /Start & end frame/.test(b.message)));
}

// 4) Informe sin problemas.
{
  const clean = makeShot({ id: "s3", transition: "cut", ...SEEDANCE, description: "@maria saluda." });
  const g = makeGraph({ shots: [clean], characters: [maria] });
  const rs = await qaShots({ graph: g, shots: [clean], review: "saved" });
  assert.match(qaReportText(rs, "N1"), /0 bloqueo\(s\)/);
  assert.match(qaReportText([{ ...rs[0], warnings: [], review_status: "ok" }], "N1"), /Todo correcto\.$/);
}

console.log("scene-qa: OK");

// Corte dentro de la misma escena: el revisor también recibe el clip anterior (estado: gafas, casco…).
{
  const { prevForReview } = await import("@/lib/scene-qa");
  const mk = (id: string, order: number, scene: string, transition: "cut" | "continue", location_id: string | null = null) =>
    ({ id, node_id: "n", order_index: order, scene_id: scene, transition, location_id, last_frame_context: `fin de ${id}` }) as never;
  const shots = [mk("a", 0, "S1", "cut"), mk("b", 1, "S1", "cut"), mk("c", 2, "S2", "cut"), mk("d", 3, "S2", "continue")];
  const g = { shots, nodes: [{ id: "n", location_id: null }] } as never;
  assert.equal(prevForReview(g, shots[0]), null, "primer clip: sin anterior");
  assert.deepEqual(prevForReview(g, shots[1]), { shot: shots[0], cut: true, newScene: false }, "corte en la misma escena: hereda estado");
  assert.equal(prevForReview(g, shots[2]), null, "corte a otra escena en otro lugar: no hereda");
  assert.deepEqual(prevForReview(g, shots[3]), { shot: shots[2], cut: false }, "continue: hereda");
  // Otra escena en el MISMO lugar (E2 de «Puño de Tormenta»: el cráter del clip 14 que el 13 no mostraba).
  const arena = [mk("p13", 0, "S4", "cut", "arena"), mk("p14", 1, "S5", "cut", "arena"), mk("p15", 2, "S6", "cut", "palco")];
  const g2 = { shots: arena, nodes: [{ id: "n", location_id: null }] } as never;
  assert.deepEqual(prevForReview(g2, arena[1]), { shot: arena[0], cut: true, newScene: true }, "otra escena, mismo lugar: hereda el estado del lugar");
  assert.equal(prevForReview(g2, arena[2]), null, "otra escena en otro lugar: no hereda");
  // Lugar heredado del episodio cuando el plano no lo fija.
  const byNode = [mk("x", 0, "S1", "cut"), mk("y", 1, "S2", "cut")];
  const g3 = { shots: byNode, nodes: [{ id: "n", location_id: "arena" }] } as never;
  assert.deepEqual(prevForReview(g3, byNode[1]), { shot: byNode[0], cut: true, newScene: true });
  console.log("scene-qa: corte dentro de la escena revisa el estado del clip anterior OK");
}
