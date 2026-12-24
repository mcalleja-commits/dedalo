"use client";
/** Ajustes del episodio (solo Avanzado): código, temporada/acto, número, localización y qué viene después. */
import { AlertTriangle } from "lucide-react";
import { useStudio } from "@/lib/store";
import { nextEpisodeNumber, seasonLabel, sortSeasons } from "@/lib/seasons";
import { Card } from "@/components/ui/primitives";
import { EditableText } from "../fields";
import type { StoryNode } from "@/lib/types";
import { FlowEditor, selectCls } from "./DecisionsTab";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

export function EpisodeSettings({ node }: { node: StoryNode }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const up = (data: Record<string, unknown>) => mutate("node", "update", { id: node.id, data });
  const seasons = graph.seasons ?? [];
  const loc = node.location_id ? graph.locations.find((l) => l.id === node.location_id) : null;
  const outgoing = graph.choices.filter((c) => c.from_node_id === node.id).length;

  return (
    <Card className="p-5">
      <div className="text-sm font-semibold">Ajustes del episodio</div>
      <div className="mt-4 grid grid-cols-[96px_minmax(0,1fr)_96px] gap-x-4 gap-y-4">
        <label className="block">
          <span className={overline}>Código</span>
          <EditableText value={node.code} onSave={(v) => up({ code: v })} mono className="mt-1 h-9 border-input text-sm" />
        </label>
        <label className="block min-w-0">
          <span className={overline}>{graph.series.format === "linear" ? "Temporada" : "Acto"}</span>
          <select
            value={node.season_id ?? ""}
            disabled={seasons.length === 0}
            onChange={(e) => {
              const season_id = e.target.value || null;
              void up({ season_id, episode_number: season_id ? nextEpisodeNumber(season_id, graph.nodes.filter((n) => n.id !== node.id)) : null });
            }}
            className={`${selectCls} mt-1`}
          >
            <option value="">Sin agrupar</option>
            {sortSeasons(seasons).map((x) => (
              <option key={x.id} value={x.id}>
                {seasonLabel(x)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={overline}>Episodio nº</span>
          {node.season_id ? (
            <EditableText
              value={node.episode_number ? String(node.episode_number) : ""}
              onSave={(v) => {
                const n = Number.parseInt(v, 10);
                return up({ episode_number: Number.isFinite(n) && n > 0 ? n : null });
              }}
              mono
              className="mt-1 h-9 border-input text-sm tabular-nums"
            />
          ) : (
            <div className="mt-1 flex h-9 items-center text-sm text-muted-foreground">—</div>
          )}
        </label>

        <div className="col-span-3">
          <span className={overline}>Localización dominante</span>
          <div className="mt-1 text-sm">
            {!loc ? (
              <span className="inline-flex items-center gap-1.5 text-warning">
                <AlertTriangle className="size-4" /> Sin asignar: los clips sin localización propia no llevan imagen del lugar.
              </span>
            ) : (
              <span className="text-foreground">
                {loc.name}
                {loc.alias && <span className="ml-2 font-mono text-xs text-muted-foreground">@{loc.alias}</span>}
                {!loc.image_url && <span className="ml-2 text-xs text-warning">· sin imagen base</span>}
              </span>
            )}
          </div>
        </div>

        {/* Con la pestaña «Decisiones» (interactiva o 2+ salidas) esto vive allí. */}
        {graph.series.format !== "interactive" && outgoing < 2 && (
          <div className="col-span-3">
            <span className={overline}>Después viene</span>
            <div className="mt-1.5">
              <FlowEditor node={node} />
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
