/**
 * Temporadas (serie lineal) y actos (film interactivo). Ver `skills/micro-series/references/06-episodios.md`
 * → «Temporadas» y la migración `db/migrations/0016_seasons.sql`.
 */
import { z } from "zod";
import type { Season, SeasonStatus } from "@/lib/types";
import { episodeLabel, nextSeasonNumber, seasonEpisodes, seasonKindFor, seasonLabel, seasonNoun } from "@/lib/seasons";
import { ensureSeasonStructure } from "@/lib/seasons-store";
import { def, needSeries, type ToolDef } from "./shared";

const STATUSES: [SeasonStatus, ...SeasonStatus[]] = ["planning", "writing", "producing", "ready", "published"];

/** Busca una temporada/acto por número (del tipo que toca al formato) o por id. */
export function findSeason(seasons: Season[], kind: Season["kind"], ref: { season?: number; season_id?: string }): Season | null {
  if (ref.season_id) return seasons.find((s) => s.id === ref.season_id) ?? null;
  if (ref.season !== undefined) return seasons.find((s) => s.kind === kind && s.number === ref.season) ?? null;
  return null;
}

export const SEASON_TOOLS: ToolDef[] = [
  def({
    name: "create_season",
    description:
      "Crea una TEMPORADA (serie lineal) o un ACTO (film interactivo; el tipo lo decide el formato de la " +
      "serie). Una temporada es un arco completo: de dónde parte el protagonista, qué escala y cómo acaba, " +
      "con un gancho final hacia la siguiente. Los personajes, voces, localizaciones, objetos, estilo y " +
      "música son de la serie y se reutilizan: no los dupliques. En un film interactivo NO hay temporadas: " +
      "los actos solo agrupan episodios para orientarse en el grafo. Si no pasas `number`, usa el siguiente.",
    schema: z.object({
      number: z.number().int().positive().optional().describe("Número de temporada/acto; por defecto, el siguiente"),
      title: z.string().optional(),
      logline: z.string().optional().describe("De qué va la temporada en una frase"),
      arc: z.string().optional().describe("Arco: punto de partida, escalada, clímax y cómo queda todo al final"),
      finale_hook: z.string().optional().describe("Gancho del último episodio hacia la siguiente temporada"),
      episode_count: z.number().int().positive().optional().describe("Episodios planificados en la temporada"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No existe la serie activa.";
      const kind = seasonKindFor(series.format);
      const seasons = await ensureSeasonStructure(ctx.repo, series);
      const number = i.number ?? nextSeasonNumber(seasons, kind);
      if (seasons.some((s) => s.kind === kind && s.number === number)) {
        const ex = seasons.find((s) => s.kind === kind && s.number === number)!;
        return `Ya existe ${seasonLabel(ex)} (id ${ex.id}). Usa update_season para cambiarla.`;
      }
      const s = await ctx.repo.createSeason({
        series_id: sid, kind, number,
        title: i.title ?? null, logline: i.logline ?? null, arc: i.arc ?? null,
        finale_hook: i.finale_hook ?? null, episode_count: i.episode_count ?? null,
        status: "planning",
      });
      ctx.emit({ type: "patch", seriesId: sid });
      const codeHint = kind === "season" && number > 1
        ? ` Crea sus episodios con create_episode { season: ${number}, code: "T${number}E1", … }: el primero se enlaza solo con el último de la temporada ${number - 1}.`
        : "";
      return `${seasonLabel(s)} creada (id ${s.id}).${codeHint}`;
    },
  }),

  def({
    name: "update_season",
    description:
      "Actualiza una temporada/acto: título, logline, arco, gancho final, episodios planificados o estado. " +
      "Identifícala por `season` (número) o `season_id`.",
    schema: z.object({
      season: z.number().int().positive().optional().describe("Número de la temporada/acto"),
      season_id: z.string().optional(),
      title: z.string().optional(),
      logline: z.string().optional(),
      arc: z.string().optional(),
      finale_hook: z.string().optional(),
      episode_count: z.number().int().positive().optional(),
      status: z.enum(STATUSES).optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No existe la serie activa.";
      const seasons = await ensureSeasonStructure(ctx.repo, series);
      const kind = seasonKindFor(series.format);
      const target = findSeason(seasons, kind, i);
      if (!target) return `No encuentro esa ${seasonNoun(kind, true)}. Las que hay: ${seasons.map(seasonLabel).join(", ") || "ninguna"}.`;
      const { season: _n, season_id: _id, ...patch } = i;
      void _n; void _id;
      const s = await ctx.repo.updateSeason(target.id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      return `${seasonLabel(s)} actualizada.`;
    },
  }),

  def({
    name: "delete_season",
    description:
      "Elimina una temporada/acto. Sus episodios NO se borran: quedan sin agrupar (para borrarlos, " +
      "delete_episode uno a uno). Pide confirmación al usuario antes.",
    schema: z.object({
      season: z.number().int().positive().optional(),
      season_id: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No existe la serie activa.";
      const seasons = await ctx.repo.listSeasons(sid);
      const target = findSeason(seasons, seasonKindFor(series.format), i);
      if (!target) return "No encuentro esa temporada.";
      const count = (await ctx.repo.listNodes(sid)).filter((n) => n.season_id === target.id).length;
      await ctx.repo.deleteSeason(target.id);
      ctx.emit({ type: "patch", seriesId: sid });
      return `${seasonLabel(target)} eliminada${count ? `; sus ${count} episodios quedan sin agrupar` : ""}.`;
    },
  }),

  def({
    name: "list_seasons",
    description:
      "Lista las temporadas (o actos) de la serie con su arco, su gancho final y sus episodios en orden " +
      "(T1·E1, T1·E2…). Úsala para orientarte antes de escribir o planificar una temporada nueva.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No existe la serie activa.";
      const seasons = await ensureSeasonStructure(ctx.repo, series);
      const nodes = await ctx.repo.listNodes(sid);
      const choices = await ctx.repo.listChoices(sid);
      const kind = seasonKindFor(series.format);
      if (seasons.length === 0) {
        return kind === "season"
          ? "La serie aún no tiene temporadas (se crea la Temporada 1 con el primer episodio)."
          : "Es un film interactivo: no tiene temporadas. No tiene actos definidos (son opcionales).";
      }
      const loose = nodes.filter((n) => !n.season_id);
      const blocks = seasons.map((s) => {
        const eps = seasonEpisodes(s.id, nodes, choices);
        const head = `## ${seasonLabel(s)} · ${s.status}${s.episode_count ? ` · ${eps.length}/${s.episode_count} episodios` : ` · ${eps.length} episodios`}`;
        const facts = [
          s.logline ? `Logline: ${s.logline}` : null,
          s.arc ? `Arco: ${s.arc}` : null,
          s.finale_hook ? `Gancho final: ${s.finale_hook}` : null,
        ].filter(Boolean);
        const list = eps.map((n) => `- ${episodeLabel(n, seasons)} (code ${n.code}) · ${n.title ?? "(sin título)"}${n.is_ending ? " [FINAL]" : ""}`);
        return [head, ...facts, ...list].join("\n");
      });
      if (loose.length) blocks.push(`## Sin agrupar\n${loose.map((n) => `- ${n.code} · ${n.title ?? "(sin título)"}`).join("\n")}`);
      return blocks.join("\n\n");
    },
  }),
];
