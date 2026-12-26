// Revisión de toma punto por punto con storyboard visual (src/lib/clip-qa.ts): petición al modelo de visión
// con la lista de comprobación y el fotograma aprobado, lectura de la respuesta (también incompleta o mal
// formada), veredicto, informe para el Director y que sin storyboard no cambia nada. Sin red ni LLM reales.
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-review.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { OneShotBlock } from "@/lib/director/llm";
import type { Shot, ShotState, TakeFinding } from "@/lib/types";
register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;

const {
  storyboardReviewPlan, buildVisionRequest, parseVisionAnswer, parseChecklistAnswer, checkSeverity,
  takeVerdict, takeReviewReport, reviewTake, reviewClipWithVision,
} = await import("@/lib/clip-qa");
const { makeGraph, makeShot, node, series } = await import("./_fixtures");

const KEYFRAME = "https://x/kf-12.png";
const PREV_LAST = "https://x/prev-last.jpg";
const state: ShotState = {
  characters: [{ ref: "@elian", look: "default", accessories: ["gafas negras, puestas"], injuries: ["corte en la mejilla izquierda"], hands: { left: "vacía", right: "@guante, apagado" }, position: "sentado tras el banco", emotion: "preocupado" }],
  props: [{ ref: "@lampara", state: "encendida sobre el banco" }],
  environment: [],
  allowed_changes: ["Elian se pone de pie"],
  forbidden_changes: ["quitarse las gafas"],
};
const setupNode = { ...node, scene_setups: [{ scene_id: "S3", layout: "ventana redonda arriba a la derecha; banco en el centro", lighting: "neón cian por la ventana", environment: [] }] };
const prev = makeShot({ id: "s11", order_index: 10, scene_id: "S3", last_frame_url: PREV_LAST, clip_video_url: "https://x/11.mp4" });
const shot: Shot = makeShot({ id: "s12", order_index: 11, scene_id: "S3", transition: "cut", state, keyframe: { url: KEYFRAME, prompt: "", source: "scene_master", approved_at: "2026-12-25T00:00:00Z" } });
const on = makeGraph({
  series: { ...series, production_settings: { ...(series.production_settings as object), visual_storyboard: "on" } as never },
  nodes: [setupNode],
  shots: [prev, shot],
});
const off = makeGraph({ nodes: [setupNode], shots: [prev, shot] });

// Cargador de imágenes falso: cualquier URL o ruta da un bloque (y anota qué se pidió).
const loaded: string[] = [];
const fakeLoad = async (u: string): Promise<OneShotBlock> => {
  loaded.push(u);
  return { type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(u).toString("base64") } };
};
const texts = (c: OneShotBlock[]) => c.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text);
const frames = [{ at_seconds: 0, path: "/tmp/dedalo-qa-x/frame_0_0.jpg" }, { at_seconds: 4.2, path: "/tmp/dedalo-qa-x/frame_4_2.jpg" }];

// 1. Plan: solo con storyboard activo y plano con estado.
const plan = storyboardReviewPlan(shot, on);
assert.ok(plan, "storyboard activo + estado: hay plan");
assert.equal(plan!.keyframeUrl, KEYFRAME);
const keys = plan!.items.map((i) => i.check);
for (const k of ["keyframe", "identity:@elian", "look:@elian", "accessory:@elian:0", "injury:@elian:0", "hand:@elian:right", "prop:@lampara", "layout", "lighting", "forbidden:0"]) assert.ok(keys.includes(k), k);
// Sin storyboard visual (26-12-2026): la lista va igual (el plano tiene estado), sin el punto del fotograma.
const offPlan = storyboardReviewPlan(shot, off);
assert.ok(offPlan, "sin storyboard: lista igual");
assert.equal(offPlan!.keyframeUrl, null);
assert.ok(!offPlan!.items.some((i) => i.check === "keyframe"), "sin storyboard: sin punto del fotograma");
assert.ok(offPlan!.items.some((i) => i.check === "layout"));
assert.equal(storyboardReviewPlan({ ...shot, state: null }, on), null, "sin estado: nada");
assert.equal(storyboardReviewPlan({ ...shot, keyframe: { url: KEYFRAME, prompt: "", source: "previous_shot" } }, on)?.keyframeUrl, null, "caso A: sin fotograma propio");

// 2. Petición: lista + fotograma aprobado (en lugar del último del anterior), en la MISMA llamada.
{
  loaded.length = 0;
  const req = await buildVisionRequest({ frames, shot, lines: [], graph: on, plan }, fakeLoad);
  const t = texts(req.content);
  assert.ok(loaded.includes(KEYFRAME), "se carga el fotograma aprobado");
  assert.ok(!loaded.includes(PREV_LAST), "no se carga el último fotograma del anterior: el plan manda (misma cantidad de imágenes)");
  const kfIdx = t.findIndex((x) => x.startsWith("[Approved storyboard frame]"));
  const f0Idx = t.findIndex((x) => x.startsWith("[Clip frame at 0.0 s]"));
  assert.ok(kfIdx >= 0 && f0Idx > kfIdx, "fotograma aprobado antes de los del clip");
  const checklistBlock = t.find((x) => x.startsWith("**Storyboard checklist**")) ?? "";
  for (const k of keys) assert.ok(checklistBlock.includes(`\`${k}\``), `la lista lleva ${k}`);
  assert.match(checklistBlock, /gafas negras, puestas, durante todo el clip/);
  assert.match(req.system, /STORYBOARD CHECKLIST/);
  assert.match(req.system, /"checklist": \[\{"check"/);
  assert.match(req.system, /\[Clip frame at 0\.0 s\]/);
  assert.ok(req.maxTokens > 2000, "más tokens de salida para la lista");

  // Si el fotograma no se puede cargar, el punto «keyframe» no se pide y vuelve el último del anterior.
  const noKf = await buildVisionRequest({ frames, shot, lines: [], graph: on, plan }, async (u) => (u === KEYFRAME ? null : fakeLoad(u)));
  const t2 = texts(noKf.content);
  assert.ok(!t2.some((x) => x.startsWith("[Approved storyboard frame]")));
  assert.ok(t2.some((x) => x.startsWith("[Previous clip, last frame]")));
  assert.ok(!(t2.find((x) => x.startsWith("**Storyboard checklist**")) ?? "").includes("`keyframe`"));
}

// 3. Sin storyboard la petición es la de siempre.
{
  loaded.length = 0;
  const req = await buildVisionRequest({ frames, shot, lines: [], graph: off, plan: null }, fakeLoad);
  const t = texts(req.content);
  assert.ok(!req.system.includes("STORYBOARD"));
  assert.equal(req.maxTokens, 2000);
  assert.ok(!t.some((x) => x.includes("Storyboard checklist") || x.includes("Approved storyboard frame")));
  assert.ok(t.some((x) => x.startsWith("[Previous clip, last frame] (a camera cut within the same scene)")), "el último del anterior, como hoy");
  assert.ok(!loaded.includes(KEYFRAME));
}

// 4. Respuesta completa: puntos ✔/✘, severidad por tipo, sin duplicar hallazgos.
const full = JSON.stringify({
  verdict: "retake",
  findings: [
    { severity: "warning", kind: "text_artifact", message: "Logo en la esquina.", at_seconds: 1 },
    { severity: "blocker", kind: "continuity", message: "Las gafas desaparecen.", check: "accessory:@elian:0" },
  ],
  checklist: keys.map((k) =>
    k === "accessory:@elian:0" ? { check: k, ok: false, at_seconds: 4.2, note: "desaparecen" }
    : k === "hand:@elian:right" ? { check: k, ok: false, at_seconds: 6, note: "el guante pasa a la izquierda" }
    : k === "lighting" ? { check: k, ok: false, note: "se hace de día", severe: true }
    : { check: k, ok: true }),
});
{
  const r = parseVisionAnswer("```json\n" + full + "\n```", plan)!;
  assert.equal(r.checklist!.length, keys.length, "todos contestados");
  assert.deepEqual(r.checklist!.find((c) => c.check === "accessory:@elian:0"), { check: "accessory:@elian:0", label: "@elian: gafas negras, puestas", ok: false, at_seconds: 4.2, note: "desaparecen" });
  const byCheck = (c: string) => r.findings.find((f) => f.check === c);
  assert.equal(byCheck("accessory:@elian:0")?.severity, "blocker", "accesorio: bloqueo");
  assert.equal(byCheck("accessory:@elian:0")?.kind, "continuity");
  assert.equal(byCheck("hand:@elian:right")?.severity, "warning", "mano: aviso");
  assert.equal(byCheck("lighting")?.severity, "blocker", "luz grave (severe): bloqueo");
  assert.equal(r.findings.filter((f) => /gafas/i.test(f.message)).length, 1, "el hallazgo general atado al punto no se duplica");
  assert.ok(r.findings.some((f) => f.kind === "text_artifact" && !f.check), "los hallazgos generales siguen");
  assert.ok(!r.findings.some((f) => f.kind === "unchecked"));
}
assert.equal(checkSeverity("identity:@elian"), "blocker");
assert.equal(checkSeverity("look:@elian"), "blocker");
assert.equal(checkSeverity("injury:@elian:0"), "blocker");
assert.equal(checkSeverity("forbidden:0"), "blocker");
assert.equal(checkSeverity("layout"), "warning", "una pieza pequeña que falta no obliga a rehacer");
assert.equal(checkSeverity("layout", true), "blocker", "una ventana que cambia de pared, sí");
assert.equal(checkSeverity("view"), "blocker");
assert.equal(checkSeverity("prop:@lampara"), "warning");
assert.equal(checkSeverity("keyframe"), "warning");
assert.equal(checkSeverity("keyframe", true), "blocker");

// 5. Respuesta incompleta: los puntos que no vuelven (o sin ok booleano) quedan SIN COMPROBAR, no «ok».
{
  const r = parseVisionAnswer(JSON.stringify({ verdict: "ok", findings: [], checklist: [{ check: "identity:@elian", ok: true }, { check: "look:@elian", ok: "maybe" }, { check: "inventado", ok: false }, "basura", null] }), plan)!;
  assert.deepEqual(r.checklist!.map((c) => c.check), ["identity:@elian"], "solo lo contestado de verdad");
  const unchecked = r.findings.filter((f) => f.kind === "unchecked");
  assert.equal(unchecked.length, 1);
  assert.equal(unchecked[0].severity, "warning");
  assert.match(unchecked[0].message, new RegExp(`no comprobó ${keys.length - 1} punto`));
  assert.equal(takeVerdict(r.findings), "accept_with_notes", "sin comprobar no es «ok»");
  // Sin "checklist" en la respuesta: todo sin comprobar.
  const none = parseVisionAnswer(JSON.stringify({ verdict: "ok", findings: [] }), plan)!;
  assert.deepEqual(none.checklist, []);
  assert.ok(none.findings.some((f) => f.kind === "unchecked"));
  // "checklist" que no es lista, "findings" que no es lista: no rompe.
  const weird = parseVisionAnswer(JSON.stringify({ findings: "nada", checklist: { identity: true } }), plan)!;
  assert.deepEqual(weird.checklist, []);
  assert.equal(parseChecklistAnswer(undefined, plan!.items).unchecked.length, keys.length);
}

// 6. Mal formada: sin JSON → null (la revisión sigue con las fijas); JSON cortado → se rescata lo legible.
{
  assert.equal(parseVisionAnswer("Lo siento, no puedo revisar el clip.", plan), null);
  assert.equal(parseVisionAnswer("", plan), null);
  const cut = full.slice(0, full.indexOf('"check":"look:@elian"') + 40); // cortado a mitad de la lista
  const r = parseVisionAnswer(cut, plan)!;
  assert.ok(r, "rescate del JSON cortado");
  assert.ok(r.checklist!.some((c) => c.check === "identity:@elian" && c.ok), "lo leído antes del corte vale");
  assert.ok(!r.checklist!.some((c) => c.check === "layout"), "lo de después del corte no se da por bueno");
  assert.ok(r.findings.some((f) => f.kind === "unchecked"));
  assert.ok(r.findings.some((f) => f.kind === "text_artifact"), "los hallazgos legibles también se rescatan");
}

// 7. Sin storyboard, la lectura es la de siempre.
{
  assert.deepEqual(parseVisionAnswer(JSON.stringify({ verdict: "ok", findings: [] }), null), { findings: [] });
  assert.equal(parseVisionAnswer("no json", null), null);
  assert.equal(parseVisionAnswer(JSON.stringify({ findings: "x" }), null), null, "como hoy: findings que no es lista → sin visión");
  const r = parseVisionAnswer(full, null)!;
  assert.equal(r.checklist, undefined, "sin storyboard no hay checklist");
  assert.equal(r.findings.length, 2);
}

// 8. Veredicto.
{
  const w: TakeFinding = { severity: "warning", kind: "continuity", message: "x" };
  const b: TakeFinding = { severity: "blocker", kind: "continuity", message: "y" };
  assert.equal(takeVerdict([]), "ok");
  assert.equal(takeVerdict([w]), "accept_with_notes");
  assert.equal(takeVerdict([w, b]), "retake");
}

// 9. Informe para el Director.
{
  const r = parseVisionAnswer(full, plan)!;
  const report = takeReviewReport({ verdict: takeVerdict(r.findings), findings: r.findings, checklist: r.checklist }, shot);
  const lines = report.split("\n");
  assert.equal(lines[0], "Clip 12 · RECHAZADO");
  assert.match(report, /✔ Identidad de @elian {3}✔ Vestuario de @elian {3}✘ @elian: gafas negras, puestas \(desaparecen en 4,2 s\)/);
  assert.match(report, /✘ Luz de la escena \(se hace de día\)/);
  assert.match(report, /Otros hallazgos:\n⚠️ Logo en la esquina\. \(1,0 s\)/);
  assert.match(report, /Correcciones propuestas:/);
  assert.match(report, /@elian: gafas negras, puestas — déjalo en el estado del plano/);
  assert.match(report, /Repite solo este plano/);
  assert.equal(takeReviewReport({ verdict: "ok", findings: [], checklist: null }, shot), "", "sin lista: sin informe");
  const okReport = takeReviewReport({ verdict: "ok", findings: [], checklist: [{ check: "layout", label: "Distribución del decorado", ok: true }] }, shot);
  assert.equal(okReport, "Clip 12 · OK\n✔ Distribución del decorado");
}

// 10. reviewTake de punta a punta con el LLM simulado (clip inexistente: sin fotogramas ni defectos fijos).
{
  const calls: { system: string; content: OneShotBlock[] }[] = [];
  const fakeLlm = (text: string) => async (o: { system: string; content: OneShotBlock[] }) => {
    calls.push(o);
    return { text, model: "fake-vision", costUsd: 0.14, stopReason: "end_turn" };
  };
  const vision = (text: string) => (o: Parameters<typeof reviewClipWithVision>[0]) => reviewClipWithVision({ ...o, llm: fakeLlm(text), loadImage: fakeLoad });
  const clipUrl = "/tmp/dedalo-no-existe-storyboard-review.mp4";

  const retake = await reviewTake({ clipUrl, shot, lines: [], graph: on, attempt: 1, vision: vision(full) });
  assert.equal(calls.length, 1, "una sola llamada de visión");
  assert.match(calls[0].system, /STORYBOARD CHECKLIST/);
  assert.equal(retake.verdict, "retake");
  assert.equal(retake.checklist?.length, keys.length);
  assert.equal(retake.cost_usd, 0.14);
  assert.ok(retake.findings.some((f) => f.check === "accessory:@elian:0" && f.severity === "blocker"));

  const allOk = JSON.stringify({ verdict: "ok", findings: [], checklist: keys.map((k) => ({ check: k, ok: true })) });
  const ok = await reviewTake({ clipUrl, shot, lines: [], graph: on, attempt: 1, vision: vision(allOk) });
  assert.equal(ok.verdict, "ok");
  assert.ok(ok.checklist?.every((c) => c.ok));

  const onlyWarn = JSON.stringify({ checklist: keys.map((k) => ({ check: k, ok: k !== "prop:@lampara", note: k === "prop:@lampara" ? "apagada" : undefined })) });
  assert.equal((await reviewTake({ clipUrl, shot, lines: [], graph: on, attempt: 1, vision: vision(onlyWarn) })).verdict, "accept_with_notes", "solo avisos");

  const third = await reviewTake({ clipUrl, shot, lines: [], graph: on, attempt: 3, vision: vision(full) });
  assert.ok(third.diagnosis, "al 3.º intento fallido sigue el diagnóstico");

  const broken = await reviewTake({ clipUrl, shot, lines: [], graph: on, attempt: 1, vision: vision("no es json") });
  assert.equal(broken.verdict, "ok", "respuesta ilegible: como si no hubiera visión (no rompe)");
  assert.equal(broken.checklist, undefined);
  assert.equal(broken.model, null);

  // Plano sin estado: la misma respuesta no produce checklist y la petición es la de siempre.
  calls.length = 0;
  const plain = await reviewTake({ clipUrl, shot: { ...shot, state: null }, lines: [], graph: off, attempt: 1, vision: vision(JSON.stringify({ verdict: "ok", findings: [] })) });
  assert.ok(!("checklist" in plain), "sin estado, la revisión no lleva checklist");
  assert.equal(plain.verdict, "ok");
  assert.ok(!calls[0].system.includes("STORYBOARD"));
  assert.ok(texts(calls[0].content).some((x) => x.startsWith("[Previous clip, last frame]")));

  // Sin storyboard visual pero con estado (26-12-2026): checklist sin el fotograma del storyboard; se sigue
  // comparando con el último fotograma real del anterior.
  calls.length = 0;
  const noSb = await reviewTake({ clipUrl, shot, lines: [], graph: off, attempt: 1, vision: vision(JSON.stringify({ verdict: "ok", findings: [] })) });
  assert.ok(calls[0].system.includes("STORYBOARD CHECKLIST"));
  assert.ok(!texts(calls[0].content).some((x) => /Approved storyboard frame/.test(x)));
  assert.ok(texts(calls[0].content).some((x) => x.startsWith("[Previous clip, last frame]")));
  assert.ok(noSb.checklist?.every((c) => c.check !== "keyframe"));
}

console.log("storyboard-review.test.ts OK");
