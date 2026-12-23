// Temporadas (serie lineal) y actos (film interactivo), migración 0016. Ejecutar:
//   node --no-warnings scripts/r2v-tests/seasons.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const S = await import("@/lib/seasons");
const { EPISODE_TOOLS } = await import("@/lib/director/tool-groups/episodes");
const { SEASON_TOOLS } = await import("@/lib/director/tool-groups/seasons");
type T = typeof import("@/lib/types");
type Season = import("@/lib/types").Season;
type StoryNode = import("@/lib/types").StoryNode;
type Choice = import("@/lib/types").Choice;
type Series = import("@/lib/types").Series;
void (null as unknown as T);

const ts = "2026-12-23T00:00:00Z";
const node = (o: Partial<StoryNode> & { id: string; code: string }): StoryNode => ({
  series_id: "s1", is_start: false, is_ending: false, decision_cue: "end", pos_x: 0, pos_y: 0,
  created_at: ts, updated_at: ts, ...o,
});
const link = (from: string, to: string, order = 0): Choice =>
  ({ id: `${from}-${to}`, series_id: "s1", from_node_id: from, to_node_id: to, label: "", order_index: order, created_at: ts }) as Choice;

// 1) Orden de lectura: sigue la cadena desde el inicio, no el orden de creación ni el código.
{
  const nodes = [node({ id: "c", code: "E3" }), node({ id: "a", code: "E1", is_start: true }), node({ id: "b", code: "E2" }), node({ id: "x", code: "SUELTO" })];
  const order = S.readingOrder(nodes, [link("a", "b"), link("b", "c")]).map((n) => n.code);
  assert.deepEqual(order, ["E1", "E2", "E3", "SUELTO"]);
}

// 2) Migración de una serie lineal antigua: todo pasa a Temporada 1, numerado en orden de lectura.
{
  const series = { id: "s1", format: "linear", episode_count: 8 } as Series;
  const nodes = [node({ id: "b", code: "E2" }), node({ id: "a", code: "E1", is_start: true })];
  const plan = S.planLinearSeasonMigration(series, [], nodes, [link("a", "b")]);
  assert.ok(plan);
  assert.equal(plan!.season.number, 1);
  assert.equal(plan!.season.kind, "season");
  assert.equal(plan!.season.episode_count, 8);
  assert.deepEqual(plan!.episodes, [{ node_id: "a", episode_number: 1 }, { node_id: "b", episode_number: 2 }]);
  // No migra: interactiva, sin episodios, o con temporadas ya.
  assert.equal(S.planLinearSeasonMigration({ ...series, format: "interactive" }, [], nodes, []), null);
  assert.equal(S.planLinearSeasonMigration(series, [], [], []), null);
  assert.equal(S.planLinearSeasonMigration(series, [{ series_id: "s1", kind: "season" } as Season], nodes, []), null);
}

// 3) Etiquetas: T2·E3 en una lineal con temporadas; el código tal cual en el resto.
{
  const t2 = { id: "t2", kind: "season", number: 2, title: "El torneo" } as Season;
  const act = { id: "a1", kind: "act", number: 1, title: null } as Season;
  assert.equal(S.episodeLabel({ code: "T2E3", season_id: "t2", episode_number: 3 }, [t2]), "T2·E3");
  assert.equal(S.episodeLabel({ code: "E3A", season_id: "a1", episode_number: 1 }, [act]), "E3A");
  assert.equal(S.episodeLabel({ code: "E1", season_id: null, episode_number: null }, []), "E1");
  assert.equal(S.seasonLabel(t2), "Temporada 2 · El torneo");
  assert.equal(S.seasonLabel({ kind: "season", number: 1, title: "Temporada 1" }), "Temporada 1");
  assert.equal(S.seasonLabel(act), "Acto 1");
  assert.equal(S.formatLabel("interactive"), "Film interactivo");
}

// 4) Contexto del Director: arco, gancho final y episodios en orden; la interactiva, sin temporadas.
{
  const t1 = { id: "t1", series_id: "s1", kind: "season", number: 1, title: "Temporada 1", arc: "Rai entra en el dojo", finale_hook: "Shen la reta", status: "writing", episode_count: 2 } as Season;
  const nodes = [node({ id: "a", code: "E1", is_start: true, season_id: "t1", episode_number: 1 }), node({ id: "b", code: "E2", season_id: "t1", episode_number: 2 })];
  const block = S.seasonsFactsBlock({ format: "linear" }, [t1], nodes, [link("a", "b")]);
  assert.match(block, /## Temporadas/);
  assert.match(block, /Arco: Rai entra en el dojo/);
  assert.match(block, /Gancho final: Shen la reta/);
  assert.match(block, /T1·E1 \(E1\) → T1·E2 \(E2\)/);
  const film = S.seasonsFactsBlock({ format: "interactive" }, [], nodes, []);
  assert.match(film, /Film interactivo: una sola obra/);
  assert.match(film, /SIN temporadas/);
}

// 5) Tools sobre un repo en memoria: la T1 se crea sola, la T2 se enlaza con el final de la T1.
{
  const db = {
    series: { id: "s1", title: "Puño", format: "linear", language: "es-ES", episode_count: 2 } as Series,
    seasons: [] as Season[],
    nodes: [] as StoryNode[],
    choices: [] as Choice[],
  };
  let seq = 0;
  const repo = {
    getSeries: async () => db.series,
    listSeasons: async () => S.sortSeasons(db.seasons),
    getSeason: async (id: string) => db.seasons.find((s) => s.id === id) ?? null,
    createSeason: async (i: Partial<Season>) => {
      const row = { id: `season${++seq}`, status: "planning", created_at: ts, updated_at: ts, ...i } as Season;
      db.seasons.push(row);
      return row;
    },
    updateSeason: async (id: string, p: Partial<Season>) => Object.assign(db.seasons.find((s) => s.id === id)!, p),
    deleteSeason: async (id: string) => {
      db.seasons = db.seasons.filter((s) => s.id !== id);
      for (const n of db.nodes) if (n.season_id === id) Object.assign(n, { season_id: null, episode_number: null });
    },
    listNodes: async () => db.nodes,
    getNode: async (id: string) => db.nodes.find((n) => n.id === id) ?? null,
    getNodeByCode: async (_s: string, code: string) => db.nodes.find((n) => n.code === code) ?? null,
    createNode: async (i: Partial<StoryNode>) => {
      const row = node({ id: `n${++seq}`, code: i.code!, ...i } as StoryNode);
      db.nodes.push(row);
      return row;
    },
    updateNode: async (id: string, p: Partial<StoryNode>) => Object.assign(db.nodes.find((n) => n.id === id)!, p),
    listChoices: async () => db.choices,
    createChoice: async (i: Partial<Choice>) => {
      const row = { id: `c${++seq}`, created_at: ts, ...i } as Choice;
      db.choices.push(row);
      return row;
    },
    listLocations: async () => [],
    updateSeries: async (_id: string, p: Partial<Series>) => Object.assign(db.series, p),
  };
  const ctx = { repo, state: { seriesId: "s1" }, emit: () => {}, actor: "director" } as never;
  const tool = (name: string) => [...EPISODE_TOOLS, ...SEASON_TOOLS].find((t) => t.name === name)!;

  let out = await tool("create_episode").run({ code: "E1", title: "El dojo", is_start: true }, ctx);
  assert.match(out, /Temporada 1 como T1·E1/);
  await tool("create_episode").run({ code: "E2", title: "El reto", is_ending: true }, ctx);
  await tool("link_scene").run({ from_code: "E1", to_code: "E2" }, ctx);
  assert.equal(db.seasons.length, 1);

  out = await tool("set_episode_plan").run({ episode_count: 6, season: 1 }, ctx);
  assert.match(out, /Temporada 1/);
  assert.equal(db.seasons[0].episode_count, 6);

  out = await tool("create_season").run({ title: "El torneo", arc: "Rai compite", finale_hook: "Kuro vuelve" }, ctx);
  assert.match(out, /Temporada 2 · El torneo creada/);
  assert.match(out, /T2E1/);

  out = await tool("create_episode").run({ code: "T2E1", title: "La inscripción", season: 2 }, ctx);
  assert.match(out, /T2·E1/);
  assert.match(out, /Enlazado con T1·E2/);
  assert.match(out, /deja de ser final/);
  const e2 = db.nodes.find((n) => n.code === "E2")!;
  const t2e1 = db.nodes.find((n) => n.code === "T2E1")!;
  assert.equal(e2.is_ending, false);
  assert.ok(db.choices.some((c) => c.from_node_id === e2.id && c.to_node_id === t2e1.id));
  assert.equal(t2e1.is_start, false);

  out = await tool("create_episode").run({ code: "T2E2", season: 2 }, ctx);
  assert.match(out, /T2·E2/);
  assert.doesNotMatch(out, /Enlazado/);

  out = await tool("create_episode").run({ code: "T9E1", season: 9 }, ctx);
  assert.match(out, /No existe la temporada 9/);

  out = await tool("list_seasons").run({}, ctx);
  assert.match(out, /## Temporada 1 · planning · 2\/6 episodios/);
  assert.match(out, /## Temporada 2 · El torneo/);
  assert.match(out, /T2·E1 \(code T2E1\)/);

  // Mover un episodio y borrar una temporada (sus episodios quedan sin agrupar).
  out = await tool("update_episode").run({ node_id: t2e1.id, season: 1 }, ctx);
  assert.match(out, /T1·E3/);
  out = await tool("delete_season").run({ season: 2 }, ctx);
  assert.match(out, /Temporada 2 · El torneo eliminada; sus 1 episodios quedan sin agrupar/);
  assert.equal(db.nodes.find((n) => n.code === "T2E2")!.season_id, null);
}

// 6) Film interactivo: create_season crea un ACTO y los episodios sin `season` no se agrupan.
{
  const db = { seasons: [] as Season[], nodes: [] as StoryNode[] };
  let seq = 0;
  const repo = {
    getSeries: async () => ({ id: "s2", format: "interactive" }) as Series,
    listSeasons: async () => db.seasons,
    createSeason: async (i: Partial<Season>) => {
      const row = { id: `a${++seq}`, status: "planning", ...i } as Season;
      db.seasons.push(row);
      return row;
    },
    listNodes: async () => db.nodes,
    getNodeByCode: async () => null,
    createNode: async (i: Partial<StoryNode>) => {
      const row = node({ id: `n${++seq}`, code: i.code!, ...i } as StoryNode);
      db.nodes.push(row);
      return row;
    },
    listChoices: async () => [],
    listLocations: async () => [],
  };
  const ctx = { repo, state: { seriesId: "s2" }, emit: () => {}, actor: "director" } as never;
  const tool = (name: string) => [...EPISODE_TOOLS, ...SEASON_TOOLS].find((t) => t.name === name)!;
  let out = await tool("create_episode").run({ code: "E1", is_start: true }, ctx);
  assert.doesNotMatch(out, /Temporada/);
  assert.equal(db.nodes[0].season_id, null);
  out = await tool("create_season").run({ title: "El encuentro" }, ctx);
  assert.match(out, /Acto 1 · El encuentro creada/);
  assert.equal(db.seasons[0].kind, "act");
}

// 7) Cambio de formato con un repo que devuelve el MISMO objeto que modifica (como el backend JSON):
//    los actos pasan a temporadas.
{
  const { CORE_TOOLS } = await import("@/lib/director/tool-groups/core");
  const series = { id: "s3", format: "interactive", language: "es-ES", wizard: null } as unknown as Series;
  const seasons: Season[] = [{ id: "a1", series_id: "s3", kind: "act", number: 1, status: "planning" } as Season];
  const repo = {
    getSeries: async () => series,
    updateSeries: async (_id: string, p: Partial<Series>) => Object.assign(series, p),
    listSeasons: async () => seasons,
    updateSeason: async (id: string, p: Partial<Season>) => Object.assign(seasons.find((x) => x.id === id)!, p),
    listNodes: async () => [],
    listChoices: async () => [],
  };
  const ctx = { repo, state: { seriesId: "s3" }, emit: () => {}, actor: "director" } as never;
  const out = await CORE_TOOLS.find((t) => t.name === "set_series_format_and_language")!.run({ format: "linear" }, ctx);
  assert.match(out, /1 actos pasan a temporadas/);
  assert.equal(seasons[0].kind, "season");
}

console.log("seasons: OK");
