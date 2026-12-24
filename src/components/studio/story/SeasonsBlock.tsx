"use client";
import { ArrowRight, Flag, Waypoints } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Badge, Card, StatusDot } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { seasonEpisodes, seasonNoun, sortSeasons } from "@/lib/seasons";
import type { Season, SeriesGraph } from "@/lib/types";
import { SEASON_STATUS } from "../episodes/EpisodeGrid";
import { episodeMeta, episodeName, episodeTitle } from "../episodes/episode-meta";
import { useEpisodeActions } from "../episodes/useEpisodeActions";
import { InlineArea, InlineText, Overline } from "./InlineEdit";

/** Lista compacta de episodios de una temporada/acto: clic → página del episodio. */
function EpisodeList({ graph, season }: { graph: SeriesGraph; season: Season }) {
  const advanced = useAdvanced();
  const jobs = useStudio((s) => s.jobs);
  const { openEpisode } = useEpisodeActions();
  const eps = seasonEpisodes(season.id, graph.nodes, graph.choices);
  if (eps.length === 0) return <p className="text-sm text-muted-foreground">Todavía no tiene episodios.</p>;
  return (
    <ol className="grid gap-x-6 gap-y-0.5 @[44rem]:grid-cols-2">
      {eps.map((n, i) => {
        const meta = episodeMeta(n, graph, jobs);
        return (
          <li key={n.id} className="min-w-0">
            <button
              type="button"
              onClick={() => openEpisode(n.id)}
              className="group flex h-9 w-full items-center gap-3 rounded-md px-2 text-left text-sm transition hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="w-20 shrink-0 truncate text-xs tabular-nums text-muted-foreground">{episodeName(n, graph.seasons ?? [], advanced, i)}</span>
              <span className="min-w-0 flex-1 truncate text-foreground group-hover:text-primary">{episodeTitle(n)}</span>
              {n.is_ending && !advanced && <Flag className="size-3.5 shrink-0 text-muted-foreground" />}
              <StatusDot tone={meta.status.tone} pulse={meta.running} className="shrink-0" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function SeasonCard({ graph, season }: { graph: SeriesGraph; season: Season }) {
  const mutate = useStudio((s) => s.mutate);
  const linear = season.kind === "season";
  const up = (data: Partial<Season>) => mutate("season", "update", { id: season.id, data });
  const count = graph.nodes.filter((n) => n.season_id === season.id).length;
  const planned = season.episode_count ? Number(season.episode_count) : null;
  const st = SEASON_STATUS[season.status] ?? SEASON_STATUS.planning;
  const noun = `${seasonNoun(season.kind)} ${season.number}`;
  return (
    <Card className="@container p-6">
      <header className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <Overline className="text-primary">{noun}</Overline>
          <InlineText
            value={season.title && season.title.trim().toLowerCase() !== noun.toLowerCase() ? season.title : ""}
            onSave={(v) => up({ title: v || noun })}
            label={`Título de la ${seasonNoun(season.kind, true)}`}
            placeholder={`Ponle un título a la ${seasonNoun(season.kind, true)}`}
            className="mt-1 text-base font-semibold"
          />
        </div>
        <div className="flex shrink-0 items-center gap-3 pt-0.5">
          <span className="text-xs tabular-nums text-muted-foreground">
            {planned && planned !== count ? `${count} de ${planned} episodios` : `${count} ${count === 1 ? "episodio" : "episodios"}`}
          </span>
          <Badge tone={st.tone}>{st.label}</Badge>
        </div>
      </header>
      <div className="mt-3">
        <Overline>Resumen en una frase</Overline>
        <InlineArea value={season.logline ?? ""} onSave={(v) => up({ logline: v })} label="Resumen en una frase" placeholder="De qué va en una frase" className="mt-1 text-sm leading-relaxed text-foreground/90" />
      </div>
      {linear && (
        <div className="mt-4 grid gap-5 @[44rem]:grid-cols-2">
          <div>
            <Overline>Arco de la temporada</Overline>
            <InlineArea value={season.arc ?? ""} onSave={(v) => up({ arc: v })} label="Arco de la temporada" placeholder="De dónde parte el protagonista, qué escala y cómo acaba" className="mt-1 text-sm leading-relaxed text-foreground/90" />
          </div>
          <div>
            <Overline>Gancho final</Overline>
            <InlineArea value={season.finale_hook ?? ""} onSave={(v) => up({ finale_hook: v })} label="Gancho final" placeholder="Con qué deja enganchado al espectador para la siguiente temporada" className="mt-1 text-sm leading-relaxed text-foreground/90" />
          </div>
        </div>
      )}
      <div className="mt-5 border-t border-border pt-4">
        <Overline className="mb-2">Episodios</Overline>
        <div className="-mx-2">
          <EpisodeList graph={graph} season={season} />
        </div>
      </div>
    </Card>
  );
}

/**
 * Temporadas de la serie lineal (arco, gancho final y episodios) o, en un film interactivo, la nota
 * de estructura (una sola obra con sus finales) y sus actos si los tiene.
 */
export function SeasonsBlock({ graph }: { graph: SeriesGraph }) {
  const setView = useStudio((s) => s.setView);
  const linear = graph.series.format === "linear";
  const seasons = sortSeasons((graph.seasons ?? []).filter((s) => s.kind === (linear ? "season" : "act")));

  if (!linear) {
    const endings = graph.nodes.filter((n) => n.is_ending).length;
    const out = new Map<string, number>();
    for (const c of graph.choices) out.set(c.from_node_id, (out.get(c.from_node_id) ?? 0) + 1);
    const decisions = [...out.values()].filter((v) => v >= 2).length;
    const facts = [
      `${graph.nodes.length} ${graph.nodes.length === 1 ? "episodio" : "episodios"}`,
      decisions ? `${decisions} ${decisions === 1 ? "decisión" : "decisiones"}` : null,
      endings ? `${endings} ${endings === 1 ? "final" : "finales"}` : null,
    ].filter(Boolean);
    return (
      <section className="space-y-4">
        <h2 className="text-base font-semibold text-foreground">Estructura</h2>
        <Card className="flex items-start gap-4 p-5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Waypoints className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground">Una sola obra con decisiones y varios finales</div>
            <p className="mt-1 text-sm text-muted-foreground">
              Un film interactivo no tiene temporadas: el espectador elige el camino y llega a uno de sus finales.
              {graph.nodes.length > 0 && <span className="tabular-nums"> {facts.join(" · ")}.</span>}
            </p>
          </div>
          {graph.nodes.length > 0 && (
            <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => setView("episodes")}>
              Ver el mapa <ArrowRight />
            </Button>
          )}
        </Card>
        {seasons.map((s) => (
          <SeasonCard key={s.id} graph={graph} season={s} />
        ))}
      </section>
    );
  }

  if (seasons.length === 0) return null;
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-foreground">Temporadas</h2>
        <span className="text-sm tabular-nums text-muted-foreground">{seasons.length}</span>
      </div>
      {seasons.map((s) => (
        <SeasonCard key={s.id} graph={graph} season={s} />
      ))}
    </section>
  );
}
