/**
 * Operaciones de temporadas que tocan el repo (las funciones puras están en `./seasons`).
 */
import type { Repo } from "./repo/types";
import type { Season, Series } from "./types";
import { planLinearSeasonMigration, seasonKindFor, sortSeasons } from "./seasons";

/**
 * Deja la estructura de temporadas coherente con el formato de la serie:
 *  - lineal con episodios y sin temporadas → crea la «Temporada 1» y le asigna todos (en orden);
 *  - lineal sin episodios ni temporadas, con `createFirst` → crea la «Temporada 1» vacía.
 * Devuelve las temporadas/actos de la serie, ordenados.
 */
export async function ensureSeasonStructure(repo: Repo, series: Series, opts: { createFirst?: boolean } = {}): Promise<Season[]> {
  let seasons = await repo.listSeasons(series.id);
  if (series.format !== "linear") return seasons;
  const nodes = await repo.listNodes(series.id);
  const plan = planLinearSeasonMigration(series, seasons, nodes, await repo.listChoices(series.id));
  if (plan) {
    const { id: _id, ...fields } = plan.season;
    void _id;
    const t1 = await repo.createSeason(fields);
    for (const e of plan.episodes) {
      const n = nodes.find((x) => x.id === e.node_id);
      if (n && !n.season_id) await repo.updateNode(n.id, { season_id: t1.id, episode_number: e.episode_number });
    }
    seasons = await repo.listSeasons(series.id);
  } else if (opts.createFirst && !seasons.some((s) => s.kind === "season")) {
    await repo.createSeason({
      series_id: series.id, kind: "season", number: 1, title: "Temporada 1",
      episode_count: series.episode_count ?? null, status: "planning",
    });
    seasons = await repo.listSeasons(series.id);
  }
  return sortSeasons(seasons);
}

/**
 * Al cambiar el formato de la serie, las temporadas pasan a actos (y al revés), con su número.
 * Solo si no hay ya agrupaciones del tipo nuevo (no mezcla). Devuelve cuántas ha convertido.
 */
export async function convertSeasonKind(repo: Repo, seriesId: string, format: Series["format"]): Promise<number> {
  const target = seasonKindFor(format);
  const seasons = await repo.listSeasons(seriesId);
  if (seasons.some((s) => s.kind === target)) return 0;
  const from = seasons.filter((s) => s.kind !== target);
  for (const s of from) await repo.updateSeason(s.id, { kind: target });
  return from.length;
}
