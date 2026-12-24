"use client";
import { useStudio } from "@/lib/store";
import { Advanced } from "@/components/ui/primitives";
import { StoryHero } from "./story/StoryHero";
import { ProtagonistCard, RevealCard, Synopsis } from "./story/StoryDetails";
import { SeasonsBlock } from "./story/SeasonsBlock";
import { VariablesBlock } from "./story/VariablesBlock";

/** Esqueleto con la forma final de la sección mientras carga la serie. */
function StorySkeleton() {
  return (
    <div className="mx-auto max-w-[1120px] px-8 py-8">
      <div className="flex gap-8">
        <div className="aspect-[9/16] w-[240px] shrink-0 animate-pulse rounded-xl bg-muted/40" />
        <div className="flex-1 space-y-4 pt-2">
          <div className="h-3 w-24 animate-pulse rounded bg-muted/50" />
          <div className="h-8 w-2/3 animate-pulse rounded-md bg-muted/50" />
          <div className="h-4 w-full animate-pulse rounded bg-muted/40" />
          <div className="h-4 w-5/6 animate-pulse rounded bg-muted/40" />
          <div className="flex gap-2 pt-2">
            <div className="h-6 w-24 animate-pulse rounded-full bg-muted/40" />
            <div className="h-6 w-16 animate-pulse rounded-full bg-muted/40" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Sección «Historia»: la portada y la ficha de la serie (título, resumen en una frase, estado, género,
 * tono…), la historia de corrido, el protagonista, los spoilers plegados, las temporadas (o la
 * estructura del film interactivo) y, en Avanzado, las variables. Todo se edita aquí o con el Director.
 */
export function ScriptView() {
  const graph = useStudio((s) => s.graph);
  if (!graph) return <StorySkeleton />;
  const s = graph.series;
  const hasReveal = !!(s.secret || s.truth || (Array.isArray(s.clues) && s.clues.length));

  return (
    <div className="mx-auto max-w-[1120px] space-y-12 px-8 py-8">
      <StoryHero series={s} episodes={graph.nodes.length} />

      <div className="@container">
        <div className="grid gap-8 @[52rem]:grid-cols-[minmax(0,1fr)_340px]">
          <Synopsis series={s} />
          <aside className="space-y-4">
            <ProtagonistCard series={s} />
            {hasReveal && <RevealCard series={s} />}
          </aside>
        </div>
      </div>

      <SeasonsBlock graph={graph} />

      <Advanced>
        <VariablesBlock variables={graph.variables} />
      </Advanced>
    </div>
  );
}
