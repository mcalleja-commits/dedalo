"use client";
import { useMemo } from "react";
import { Plus } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Badge, type Tone } from "@/components/ui/primitives";
import { readingOrder, seasonEpisodes, seasonNoun, sortSeasons } from "@/lib/seasons";
import type { Season, SeasonStatus, SeriesGraph, StoryNode } from "@/lib/types";
import { EpisodeCard } from "./EpisodeCard";
import { episodeMeta, episodeName } from "./episode-meta";
import { useEpisodeActions } from "./useEpisodeActions";

export const SEASON_STATUS: Record<SeasonStatus, { label: string; tone: Tone }> = {
  planning: { label: "En planificación", tone: "neutral" },
  writing: { label: "En guion", tone: "info" },
  producing: { label: "En producción", tone: "warning" },
  ready: { label: "Lista", tone: "success" },
  published: { label: "Publicada", tone: "primary" },
};

/** Rejilla responsiva de pósters verticales: 2 columnas como mínimo, tantas como quepan a ~176 px. */
export const POSTER_GRID = "grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-5 gap-y-8";

interface Group {
  key: string;
  season: Season | null;
  episodes: StoryNode[];
}

/** Número grande del hueco sin póster: el del episodio o el del código (E4A → 4A). */
function posterNumber(n: StoryNode, i: number): string {
  if (n.episode_number) return String(n.episode_number);
  const m = /E(\d+[A-Za-z]?)$/i.exec(n.code);
  if (m) return m[1].toUpperCase();
  return n.is_ending ? "" : String(i + 1);
}

/**
 * Episodios en tarjetas, agrupados por temporada (serie lineal) o por acto (film interactivo, si los
 * hay), en orden de lectura. Clic en una tarjeta → página del episodio.
 */
export function EpisodeGrid({ graph }: { graph: SeriesGraph }) {
  const advanced = useAdvanced();
  const jobs = useStudio((s) => s.jobs);
  const { openEpisode, addEpisode } = useEpisodeActions();
  const linear = graph.series.format === "linear";
  const seasons = useMemo(() => graph.seasons ?? [], [graph.seasons]);

  const groups = useMemo<Group[]>(() => {
    const kind = linear ? "season" : "act";
    const list = sortSeasons(seasons.filter((s) => s.kind === kind));
    const out: Group[] = list.map((s) => ({ key: s.id, season: s, episodes: seasonEpisodes(s.id, graph.nodes, graph.choices) }));
    const known = new Set(list.map((s) => s.id));
    const loose = readingOrder(graph.nodes, graph.choices).filter((n) => !n.season_id || !known.has(n.season_id));
    if (loose.length || out.length === 0) out.push({ key: "loose", season: null, episodes: loose });
    return out.filter((g) => g.episodes.length > 0 || (g.season && linear));
  }, [graph.nodes, graph.choices, seasons, linear]);

  const showGroupHeaders = groups.some((g) => g.season);
  // Posición global de cada episodio (para «Episodio N» cuando no tiene número propio).
  const position = new Map(groups.flatMap((g) => g.episodes).map((n, i) => [n.id, i]));

  return (
    <div className="space-y-12">
      {groups.map((g) => {
        const planned = g.season?.episode_count ? Number(g.season.episode_count) : null;
        const count = g.episodes.length;
        const st = g.season ? SEASON_STATUS[g.season.status] : null;
        return (
          <section key={g.key} className="space-y-5">
            {showGroupHeaders && (
              <header className="flex items-end gap-6 border-b border-border pb-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
                    {g.season ? `${seasonNoun(g.season.kind)} ${g.season.number}` : linear ? "Sin temporada" : "Sin acto"}
                  </div>
                  {g.season?.title && g.season.title.trim().toLowerCase() !== `${seasonNoun(g.season.kind)} ${g.season.number}`.toLowerCase() && (
                    <h2 className="mt-1 text-base font-semibold text-foreground">{g.season.title}</h2>
                  )}
                  {g.season?.logline && <p className="mt-1 max-w-[72ch] text-sm text-muted-foreground">{g.season.logline}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-3 pb-0.5">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {planned && planned !== count ? `${count} de ${planned} episodios` : `${count} ${count === 1 ? "episodio" : "episodios"}`}
                  </span>
                  {st && <Badge tone={st.tone}>{st.label}</Badge>}
                </div>
              </header>
            )}
            <div className={POSTER_GRID}>
              {g.episodes.map((n) => {
                const i = position.get(n.id) ?? 0;
                const meta = episodeMeta(n, graph, jobs);
                const badge = linear
                  ? null
                  : n.is_start
                    ? { label: "Inicio", kind: "start" as const }
                    : n.is_ending
                      ? { label: "Final", kind: "ending" as const }
                      : null;
                return (
                  <EpisodeCard
                    key={n.id}
                    meta={meta}
                    name={episodeName(n, seasons, advanced, i)}
                    number={posterNumber(n, i)}
                    badge={badge}
                    onOpen={() => openEpisode(n.id)}
                  />
                );
              })}
              {advanced && (linear || g.key === "loose") && (
                <button
                  type="button"
                  onClick={() => void addEpisode(g.season?.id ?? null)}
                  className="group flex aspect-[9/16] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground transition hover:!border-primary/50 hover:bg-card/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-muted/60 transition group-hover:bg-primary/15 group-hover:text-primary">
                    <Plus className="size-5" />
                  </span>
                  Añadir episodio
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
