"use client";
import { useMemo, useState } from "react";
import { Clapperboard, LayoutGrid, Plus, Waypoints } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Advanced, EmptyState, Segmented } from "@/components/ui/primitives";
import { formatSeconds } from "@/lib/ui-copy";
import { EpisodeGrid } from "./episodes/EpisodeGrid";
import { StoryMap } from "./episodes/StoryMap";
import { episodeMeta } from "./episodes/episode-meta";
import { useEpisodeActions } from "./episodes/useEpisodeActions";

type InteractiveMode = "map" | "list";

/**
 * Sección «Episodios». Serie lineal: los episodios en tarjetas, por temporada. Film interactivo: el
 * mapa de la historia (episodios y decisiones) o, con «Lista», las tarjetas en orden de lectura.
 * Clic en un episodio → su página (guion, clips y montaje).
 */
export function SeriesGraph() {
  const graph = useStudio((s) => s.graph);
  const jobs = useStudio((s) => s.jobs);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const { addEpisode } = useEpisodeActions();
  const [mode, setMode] = useState<InteractiveMode>("map");

  const summary = useMemo(() => {
    if (!graph) return null;
    const metas = graph.nodes.map((n) => episodeMeta(n, graph, jobs));
    const montaged = metas.filter((m) => m.montaged).length;
    const total = metas.reduce((t, m) => t + (m.montaged && m.seconds ? m.seconds : 0), 0);
    const endings = graph.nodes.filter((n) => n.is_ending).length;
    const running = metas.filter((m) => m.running).length;
    return { count: graph.nodes.length, montaged, total, endings, running };
  }, [graph, jobs]);

  if (!graph || !summary) {
    return (
      <div className="mx-auto max-w-[1120px] px-8 py-8">
        <div className="h-7 w-40 animate-pulse rounded-md bg-muted/60" />
        <div className="mt-8 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="aspect-[9/16] animate-pulse rounded-xl bg-muted/40" />
          ))}
        </div>
      </div>
    );
  }

  const linear = graph.series.format === "linear";
  const parts = [
    `${summary.count} ${summary.count === 1 ? "episodio" : "episodios"}`,
    !linear && summary.endings ? `${summary.endings} ${summary.endings === 1 ? "final" : "finales"}` : null,
    summary.montaged ? `${summary.montaged} ${summary.montaged === 1 ? "montado" : "montados"}${summary.total ? ` (${formatSeconds(summary.total)})` : ""}` : null,
    summary.running ? `${summary.running} generándose` : null,
  ].filter(Boolean);

  const empty = graph.nodes.length === 0;
  const emptyState = (
    <EmptyState
      icon={<Clapperboard />}
      title="Todavía no hay episodios"
      description={
        linear
          ? "Cuando el Director escriba el plan de la temporada, aquí verás cada episodio con su póster y su estado."
          : "Cuando el Director escriba la historia, aquí verás el mapa con sus episodios, decisiones y finales."
      }
      action={
        <Button size="sm" onClick={() => setComposerDraft(linear ? "Escribe el plan de episodios de la temporada 1" : "Escribe el mapa de la historia con sus decisiones y finales")}>
          Pídeselo al Director
        </Button>
      }
      className="py-16"
    />
  );

  const header = (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{linear ? "Episodios" : "Mapa de la historia"}</h1>
        <p className="mt-1 text-sm tabular-nums text-muted-foreground">
          {empty ? (linear ? "Tu serie, episodio a episodio." : "Tu historia, con sus decisiones y finales.") : parts.join(" · ")}
        </p>
      </div>
      {!empty && (
        <div className="flex shrink-0 items-center gap-2">
          {!linear && (
            <Segmented<InteractiveMode>
              value={mode}
              onChange={setMode}
              items={[
                { id: "map", label: "Mapa", icon: <Waypoints /> },
                { id: "list", label: "Lista", icon: <LayoutGrid /> },
              ]}
            />
          )}
          {!linear && (
            <Advanced>
              <Button variant="outline" size="sm" className="h-9" onClick={() => void addEpisode(null)}>
                <Plus /> Añadir episodio
              </Button>
            </Advanced>
          )}
        </div>
      )}
    </header>
  );

  // Film interactivo en modo mapa: el mapa ocupa todo el ancho y el alto disponibles.
  if (!linear && !empty && mode === "map") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-border px-8 pb-6 pt-8">
          <div className="mx-auto max-w-[1120px]">{header}</div>
        </div>
        <div className="relative min-h-0 flex-1">
          <StoryMap graph={graph} />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1120px] space-y-8 px-8 py-8">
        {header}
        {empty ? emptyState : <EpisodeGrid graph={graph} />}
      </div>
    </div>
  );
}
