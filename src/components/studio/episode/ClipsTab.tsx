"use client";
/**
 * Pestaña «Clips»: el storyboard del episodio. Cada clip es una tarjeta 9:16 con su número, duración,
 * estado y una frase de lo que pasa; al pulsarla se abre su detalle (`ClipDrawer`).
 */
import { useMemo, useState } from "react";
import { CheckCheck, ChevronDown, Clapperboard, Coins, Play, Plus, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds, formatUsd } from "@/lib/ui-copy";
import { Badge, Card, EmptyState, MediaThumb, SectionHeader, StatusDot } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Shot, StoryNode } from "@/lib/types";
import { approvalCount, isApproved } from "@/lib/shot-approval";
import { aliasNames, clipLine, clipState } from "./episode-utils";
import { episodeCost, useProviderCaps } from "./useProviderCaps";

function ClipCard({ shot, prev, index, line, onOpen }: { shot: Shot; prev: Shot | null; index: number; line: string; onOpen: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const st = clipState(shot, jobs);
  const media = shot.clip_video_url;
  // Portada sin descargar el vídeo (pesa varios MB): su fotograma inicial; si encadena, el último del
  // anterior (es con el que empieza); si no, su propio último fotograma. Sin ninguno, el del vídeo.
  const still =
    shot.start_frame_url ?? ((shot.transition ?? "continue") === "continue" ? prev?.last_frame_url : null) ?? shot.last_frame_url ?? null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex min-w-0 flex-col rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <MediaThumb
        video={still ? null : media}
        src={still}
        className="rounded-xl transition group-hover:border-primary/50"
        fallback={
          <span className="flex flex-col items-center gap-2">
            <Clapperboard className="size-5" />
            Sin vídeo todavía
          </span>
        }
        overlay={
          <>
            <span className="absolute left-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-md bg-background/80 px-1.5 text-xs font-semibold tabular-nums text-foreground backdrop-blur">
              {index + 1}
            </span>
            {st.label !== "Listo" ? (
              <Badge tone={st.tone} className="absolute right-2 top-2 bg-background/85 backdrop-blur">
                {st.pulse && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
                {st.label}
              </Badge>
            ) : (
              isApproved(shot) && (
                <Badge tone="success" className="absolute right-2 top-2 bg-background/85 backdrop-blur">
                  <CheckCheck /> Aprobado
                </Badge>
              )
            )}
            <span className="absolute bottom-2 right-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground backdrop-blur">
              {formatSeconds(shot.duration_seconds)}
            </span>
            {media && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
                <span className="flex size-10 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur">
                  <Play className="size-4 translate-x-px fill-current" />
                </span>
              </span>
            )}
          </>
        }
      />
      <div className="mt-2.5 text-sm font-semibold">Clip {index + 1}</div>
      <p className={cn("mt-1 line-clamp-2 text-xs leading-relaxed", line ? "text-muted-foreground" : "text-muted-foreground/60")}>{line || "Sin descripción"}</p>
    </button>
  );
}

/** Desglose del coste por clip (Avanzado). */
function CostBreakdown({ shots }: { shots: Shot[] }) {
  const graph = useStudio((s) => s.graph)!;
  const caps = useProviderCaps();
  const [open, setOpen] = useState(false);
  const cost = episodeCost(shots, graph, caps);
  if (shots.length === 0) return null;
  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl px-5 py-4 text-left outline-none transition hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Coins className="size-4 text-primary" />
        <span className="text-sm font-semibold">Coste del episodio</span>
        <span className="text-xs tabular-nums text-muted-foreground">
          Pendiente {formatUsd(cost.pending)} · Ya gastado {formatUsd(cost.spent)}
          {cost.unknown > 0 && <span className="text-warning"> · {cost.unknown} sin precio conocido</span>}
        </span>
        <span className="ml-auto text-sm font-semibold tabular-nums text-primary">{formatUsd(cost.total)}</span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", !open && "-rotate-90")} />
      </button>
      {open && (
        <div className="border-t border-border px-5 py-3">
          <table className="w-full text-xs">
            <tbody>
              {cost.rows.map((r) => (
                <tr key={r.shot.id} className="border-b border-border/50 last:border-0">
                  <td className="w-20 py-1.5 font-medium">Clip {r.idx + 1}</td>
                  <td className="w-24 py-1.5">
                    <StatusDot tone={r.done ? "success" : "neutral"} label={r.done ? "Generado" : "Pendiente"} />
                  </td>
                  <td className="truncate py-1.5 font-mono text-muted-foreground">
                    {r.provider}/{r.model || "(por defecto)"}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{r.cost != null ? formatUsd(r.cost) : <span className="text-warning">Sin precio</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function ClipsTab({
  node,
  shots,
  onOpenClip,
  onAskDirector,
}: {
  node: StoryNode;
  shots: Shot[];
  onOpenClip: (shotId: string) => void;
  onAskDirector: (text: string) => void;
}) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const advanced = useAdvanced();
  const names = useMemo(() => aliasNames(graph), [graph]);
  const seconds = shots.reduce((a, s) => a + (s.duration_seconds || 0), 0);
  const jobs = useStudio((s) => s.jobs);
  const { approved, withClip } = approvalCount(shots);
  // Aprobables de golpe: los que están «Listos» (con vídeo, al día y sin nada en marcha) y sin aprobar.
  const approvable = shots.filter((s) => !isApproved(s) && clipState(s, jobs).label === "Listo");
  const [approving, setApproving] = useState(false);
  const approveAll = async () => {
    setApproving(true);
    try {
      const at = new Date().toISOString();
      for (const s of approvable) await mutate("shot", "update", { id: s.id, data: { approved_at: at } });
    } finally {
      setApproving(false);
    }
  };

  const addShot = () =>
    mutate("shot", "create", { data: { node_id: node.id, order_index: shots.length, shot_type: "plano medio", duration_seconds: 5, description: "Describe el plano…" } });

  if (shots.length === 0) {
    return (
      <EmptyState
        icon={<Clapperboard />}
        title="Este episodio aún no tiene clips"
        description="El Director los prepara a partir del guion: cada clip es un trozo de unos segundos del episodio."
        action={
          <div className="flex items-center gap-2">
            <Button className="h-9" onClick={() => onAskDirector("Prepara los clips de este episodio a partir de su guion.")}>
              <Sparkles /> Pídeselo al Director
            </Button>
            {advanced && (
              <Button variant="outline" className="h-9" onClick={() => void addShot()}>
                <Plus /> Añadir clip
              </Button>
            )}
          </div>
        }
        className="py-16"
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Clips"
        description={
          <span className="tabular-nums">
            {shots.length} clips · {formatSeconds(seconds)} en total
            {withClip > 0 && ` · ${approved} de ${withClip} aprobados`}. Pulsa uno para verlo, aprobarlo o cambiarlo.
          </span>
        }
        actions={
          approvable.length > 0 || advanced ? (
            <div className="flex items-center gap-2">
              {approvable.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={approving}
                  onClick={() => void approveAll()}
                  title="Un clip aprobado no se vuelve a generar sin que lo pidas"
                >
                  <CheckCheck /> {approvable.length === 1 ? "Aprobar el clip listo" : `Aprobar los ${approvable.length} listos`}
                </Button>
              )}
              {advanced && (
                <Button variant="outline" size="sm" onClick={() => void addShot()}>
                  <Plus /> Añadir clip
                </Button>
              )}
            </div>
          ) : undefined
        }
      />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-4 gap-y-6">
        {shots.map((s, i) => (
          <ClipCard key={s.id} shot={s} prev={shots[i - 1] ?? null} index={i} line={clipLine(s, node, names)} onOpen={() => onOpenClip(s.id)} />
        ))}
      </div>
      {advanced && <CostBreakdown shots={shots} />}
    </div>
  );
}
