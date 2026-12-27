// Barra de etapas del estudio y «Siguiente paso» (src/lib/journey.ts). Ejecutar:
//   node --no-warnings scripts/r2v-tests/journey.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const J = await import("@/lib/journey");
const F = await import("./_fixtures");
type SeriesGraph = import("@/lib/types").SeriesGraph;
type StoryNode = import("@/lib/types").StoryNode;
type Shot = import("@/lib/types").Shot;
type Choice = import("@/lib/types").Choice;
type Season = import("@/lib/types").Season;

const ts = "2026-12-23T00:00:00Z";
const node = (o: Partial<StoryNode> & { id: string; code: string }): StoryNode => ({
  series_id: F.series.id, is_start: false, is_ending: false, decision_cue: "end", pos_x: 0, pos_y: 0,
  created_at: ts, updated_at: ts, ...o,
});
const link = (from: string, to: string): Choice =>
  ({ id: `${from}-${to}`, series_id: F.series.id, from_node_id: from, to_node_id: to, label: "", order_index: 0, created_at: ts }) as Choice;
const shot = (node_id: string, status: Shot["status"], i = 0): Shot => F.makeShot({ id: `${node_id}_s${i}`, node_id, order_index: i, status });
const montage = (url: string) => ({ version: 1, clips: [], titles: [], subtitles: [], narration: [], ambience: [], music: [], updated_at: ts, output: { url, duration_seconds: 60, mode: "final" as const, built_at: ts } });
const approvedScript = { status: "approved" } as StoryNode["script_doc"];

/** Grafo vacío (serie recién creada, sin nada). */
function graph(o: Partial<SeriesGraph> = {}, series: Partial<SeriesGraph["series"]> = {}): SeriesGraph {
  return {
    series: { ...F.series, logline: null, synopsis: null, music_spec: null, wizard: null, ...series },
    characters: [], locations: [], props: [], variables: [], seasons: [], nodes: [], choices: [], shots: [], lines: [], character_refs: {},
    ...o,
  };
}
const state = (j: ReturnType<typeof J.computeJourney>) => Object.fromEntries(j.steps.map((s) => [s.id, s.state]));
const kit = { identity: "x", main_theme: { description: "", instruments: "" }, leitmotifs: [], cues: [], updated_at: ts };
const full = { logline: "Una abeja que…", synopsis: "Larga…", music_spec: kit };

// 1) Sin serie: todo pendiente, el primer paso es contarle la idea al Director.
{
  const j = J.computeJourney(null);
  assert.deepEqual(j.steps.map((s) => s.id), ["story", "cast", "world", "music", "episodes", "watch"]);
  assert.ok(j.steps.every((s) => s.state === "pending"));
  assert.equal(j.next.view, "story");
  assert.ok(j.next.message);
}

// 2) Serie recién creada: Historia pendiente; con el resumen pero sin sinopsis, en curso y pide la sinopsis.
{
  assert.equal(J.computeJourney(graph()).steps[0].state, "pending");
  const j = J.computeJourney(graph({}, { logline: "Una abeja que…" }));
  assert.equal(j.steps[0].state, "in_progress");
  assert.equal(j.next.label, "Escribir la sinopsis");
  assert.equal(j.current, "story");
  // El paso «idea» del asistente en marcha también cuenta como empezado.
  assert.equal(J.computeJourney(graph({}, { wizard: { steps: { idea: "in_progress" } } })).steps[0].state, "in_progress");
}

// 3) Reparto: hecho solo cuando todos los personajes (salvo el narrador) tienen imagen.
{
  const sinImagen = { ...F.maria, sheet_url: null, portrait_url: null, base_image_url: null };
  let j = J.computeJourney(graph({}, { logline: "a", synopsis: "b" }));
  assert.equal(j.next.label, "Crear el reparto");
  j = J.computeJourney(graph({ characters: [sinImagen, F.beekeeper, F.narrador] }, { logline: "a", synopsis: "b" }));
  assert.equal(state(j).cast, "in_progress");
  assert.equal(j.steps[1].detail, "1/2");
  assert.equal(j.next.label, "Crear las imágenes del reparto");
  assert.equal(j.next.view, "cast");
  assert.equal(j.current, "cast");
  j = J.computeJourney(graph({ characters: [F.maria, F.beekeeper, F.narrador] }, { logline: "a", synopsis: "b" }));
  assert.equal(state(j).cast, "done");
  assert.equal(j.steps[1].detail, undefined);
}

// 4) Mundo: lugares (y objetos) con imagen; después, la música.
{
  const base = { characters: [F.maria] };
  let j = J.computeJourney(graph(base, { logline: "a", synopsis: "b" }));
  assert.equal(state(j).world, "pending");
  assert.equal(j.next.view, "world");
  j = J.computeJourney(graph({ ...base, locations: [F.apiary], props: [{ ...F.smoker, sheet_url: null, image_url: null }] }, { logline: "a", synopsis: "b" }));
  assert.equal(state(j).world, "in_progress");
  assert.equal(j.next.label, "Crear las imágenes del mundo");
  j = J.computeJourney(graph({ ...base, locations: [F.apiary], props: [F.smoker] }, { logline: "a", synopsis: "b" }));
  assert.equal(state(j).world, "done");
  assert.equal(state(j).music, "pending");
  assert.equal(j.next.view, "music");
  assert.equal(j.next.label, "Preparar la música");
}

// 5) Episodios: guion → aprobar → clips → rodar → montar, siguiendo el orden de lectura (no el de creación).
{
  const base = { characters: [F.maria], locations: [F.apiary] };
  const e2 = node({ id: "n2", code: "E2" });
  const e1 = node({ id: "n1", code: "E1", is_start: true });
  const choices = [link("n1", "n2")];

  let j = J.computeJourney(graph(base, full));
  assert.equal(state(j).music, "done");
  assert.equal(state(j).episodes, "pending");
  assert.equal(j.next.label, "Escribir los episodios");

  j = J.computeJourney(graph({ ...base, nodes: [e2, e1], choices }, full));
  assert.equal(state(j).episodes, "in_progress");
  assert.equal(j.steps[4].detail, "0/2");
  assert.equal(j.next.label, "Escribir el guion del episodio 1");
  assert.match(j.next.message ?? "", /episodio 1/);

  j = J.computeJourney(graph({ ...base, nodes: [e2, { ...e1, script_doc: { status: "draft" } as StoryNode["script_doc"] }], choices }, full));
  assert.equal(j.next.label, "Revisar el guion del episodio 1");

  j = J.computeJourney(graph({ ...base, nodes: [e2, { ...e1, script_doc: approvedScript }], choices }, full));
  assert.equal(j.next.label, "Preparar los clips del episodio 1");

  const ep1 = { ...e1, script_doc: approvedScript };
  j = J.computeJourney(graph({ ...base, nodes: [e2, ep1], choices, shots: [shot("n1", "done", 0), shot("n1", "planned", 1)] }, full));
  assert.equal(j.next.label, "Rodar los clips del episodio 1");

  j = J.computeJourney(graph({ ...base, nodes: [e2, ep1], choices, shots: [shot("n1", "done", 0), shot("n1", "failed", 1)] }, full));
  assert.equal(j.next.label, "Repetir un clip del episodio 1");
  assert.match(j.next.message ?? "", /ha fallado/);

  j = J.computeJourney(graph({ ...base, nodes: [e2, ep1], choices, shots: [shot("n1", "done", 0), shot("n1", "animating", 1)] }, full));
  assert.equal(j.next.busy, true);
  assert.equal(j.next.message, null);

  j = J.computeJourney(graph({ ...base, nodes: [e2, ep1], choices, shots: [shot("n1", "done", 0), shot("n1", "done", 1)] }, full));
  assert.equal(j.steps[4].detail, "1/2");
  assert.equal(j.next.label, "Montar el episodio 1");
  assert.equal(state(j).watch, "pending");

  // Episodio 1 montado: «Ver» ya está hecho y el siguiente paso pasa al episodio 2.
  j = J.computeJourney(graph({ ...base, nodes: [e2, { ...ep1, montage: montage("https://cdn/e1.mp4") }], choices, shots: [shot("n1", "done")] }, full));
  assert.equal(state(j).watch, "done");
  assert.equal(j.next.label, "Escribir el guion del episodio 2");

  // Todo hecho: ver la serie, sin mensaje al chat.
  j = J.computeJourney(graph({
    ...base,
    nodes: [{ ...e2, montage: montage("https://cdn/e2.mp4") }, { ...ep1, montage: montage("https://cdn/e1.mp4") }],
    choices,
    shots: [shot("n1", "done"), shot("n2", "done")],
  }, full));
  assert.ok(j.steps.every((s) => s.state === "done"));
  assert.deepEqual(j.next, { view: "watch", label: "Ver tu serie", message: null });
  assert.equal(j.current, "watch");
}

// 6) Nombres de episodio sin códigos: lineal con temporadas, interactiva con ramas y finales.
{
  const t1 = { id: "t1", kind: "season", number: 1 } as Season;
  const t2 = { id: "t2", kind: "season", number: 2 } as Season;
  assert.equal(J.episodeName({ code: "T1E3", title: null, season_id: "t1", episode_number: 3 }, [t1]), "episodio 3");
  assert.equal(J.episodeName({ code: "T2E3", title: null, season_id: "t2", episode_number: 3 }, [t1, t2]), "episodio 3 de la temporada 2");
  assert.equal(J.episodeName({ code: "E4A", title: "Tormenta", season_id: null, episode_number: null }), "episodio 4A");
  assert.equal(J.episodeName({ code: "FINAL_B", title: "Guardián", season_id: null, episode_number: null }), "final B");
  assert.equal(J.episodeName({ code: "PROLOGO", title: "El origen", season_id: null, episode_number: null }), "episodio «El origen»");
}

// 7) Etiquetas de trabajos para el modo Sencillo: sin códigos, ids ni «render»/«plano».
{
  assert.equal(J.humanJobLabel("Clip · E1 · plano 8", "video"), "Episodio 1 · clip 8");
  assert.equal(J.humanJobLabel("Render final E1", "merge"), "Montaje final del episodio 1");
  assert.equal(J.humanJobLabel("Render final · E1", "merge"), "Montaje final del episodio 1");
  assert.equal(J.humanJobLabel("Primer corte · E1", "merge"), "Primer corte del episodio 1");
  assert.equal(J.humanJobLabel("Montaje · E2", "merge"), "Montaje del episodio 2");
  assert.equal(J.humanJobLabel("Producción · E2"), "Producción · episodio 2");
  assert.equal(J.humanJobLabel("Música iVG9zWmHJ_cns8O3bAOU1", "music"), "Música");
  assert.equal(J.humanJobLabel("Ambiente K8SXdL_RTaXaU3YOQMfi_", "sfx"), "Sonido ambiente");
  assert.equal(J.humanJobLabel("Hoja de Jack Callahan (Equipo de vuelo · gafas sobre los ojos)", "image"), "Hoja de Jack Callahan (Equipo de vuelo · gafas sobre los ojos)");
  assert.equal(J.humanJobLabel("Retrato de Agente Denise Walsh", "image"), "Retrato de Agente Denise Walsh");
  assert.equal(J.humanJobLabel(null, "video"), "Clip");
}

console.log("journey.test.ts OK");
