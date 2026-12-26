"use client";
/**
 * Página del episodio (la monta `NodeModal` a pantalla completa): cabecera con la acción principal,
 * el vídeo final arriba y las pestañas Guion · Clips · Montaje (+ Decisiones en la interactiva).
 */
import { useCallback, useMemo, useState } from "react";
import { ArrowLeft, Clapperboard, FileText, GitBranch, Image as ImageIcon, Loader2, Scissors, Sparkles, Trash2, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced, useUiMode } from "@/lib/ui-mode";
import { episodeLabel, seasonLabel } from "@/lib/seasons";
import { formatSeconds, formatUsd } from "@/lib/ui-copy";
import { Badge, EmptyState, Segmented } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { StoryNode } from "@/lib/types";
import { EditableText } from "./fields";
import { MontageView } from "./MontageView";
import { ScriptDocument } from "./ScriptDocument";
import { EpisodeScriptPanel } from "./EpisodeScriptPanel";
import { EpisodeHero } from "./episode/EpisodeHero";
import { ClipsTab } from "./episode/ClipsTab";
import { StoryboardView } from "./storyboard/StoryboardView";
import { storyboardActive } from "@/lib/storyboard/state";
import { ClipDrawer } from "./episode/ClipDrawer";
import { DecisionsTab } from "./episode/DecisionsTab";
import { MoreMenu } from "./episode/MoreMenu";
import { aliasNames, activeShotJob, episodeNumber, episodeState, finalVideo, nodeShots } from "./episode/episode-utils";
import { episodeCost, useProviderCaps } from "./episode/useProviderCaps";

type Tab = "guion" | "fotogramas" | "clips" | "montaje" | "decisiones";

export function NodeEditor({ node, onClose }: { node: StoryNode; onClose: () => void }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const selectNode = useStudio((s) => s.selectNode);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const advanced = useAdvanced();
  const mode = useUiMode((s) => s.mode);
  const setMode = useUiMode((s) => s.setMode);
  const caps = useProviderCaps();

  const shots = useMemo(() => nodeShots(graph, node.id), [graph, node.id]);
  const outgoing = graph.choices.filter((c) => c.from_node_id === node.id);
  const showDecisions = graph.series.format === "interactive" || outgoing.length >= 2;
  const [tab, setTab] = useState<Tab>(shots.length ? "clips" : "guion");
  const [openShotId, setOpenShotId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const closeClip = useCallback((id: string | null) => setOpenShotId(id), []);

  const num = episodeNumber(node, graph);
  const season = node.season_id ? graph.seasons.find((s) => s.id === node.season_id) : undefined;
  const state = episodeState(node, shots, jobs);
  const cost = episodeCost(shots, graph, caps);
  const video = finalVideo(node);
  const seconds = video?.duration ?? shots.reduce((a, s) => a + (s.duration_seconds || 0), 0);
  const names = useMemo(() => aliasNames(graph), [graph]);

  // ── «Generar los clips»: generate_episode (la misma tool que el Director). `runTool` comprueba y pide
  // confirmación con el coste antes de encolar nada. El progreso sale de la cola de trabajos.
  const [targetIds, setTargetIds] = useState<string[] | null>(null);
  const progress = useMemo(() => {
    if (!targetIds) return null;
    const videoJobs = jobs.filter((j) => j.kind === "video" && j.shot_id && targetIds.includes(j.shot_id));
    const done = videoJobs.filter((j) => j.status === "done" || j.status === "failed").length;
    // Terminado todo: deja de contar (null) sin tocar el estado.
    return done >= targetIds.length ? null : { done, total: targetIds.length };
  }, [jobs, targetIds]);
  const [checking, setChecking] = useState(false);
  const generateEpisode = async () => {
    setChecking(true);
    setNotice(null);
    try {
      const outcome = await runTool("generate_episode", { node_code: node.code });
      if (outcome.status === "ok") {
        const ids = (outcome.data as { target_shot_ids?: string[] } | undefined)?.target_shot_ids ?? [];
        if (ids.length > 0) setTargetIds(ids);
      } else if (outcome.code !== "cancelled") {
        setNotice(outcome.message);
      }
    } finally {
      setChecking(false);
    }
  };
  const anyBusy = shots.some((s) => activeShotJob(jobs, s.id));

  const deleteEpisode = async () => {
    const ok = await askConfirm({
      title: "Borrar episodio",
      message: `¿Borrar «${node.title || `Episodio ${num}`}» con sus ${shots.length} clips${outgoing.length ? " y sus conexiones" : ""}? No se puede deshacer.`,
      confirmLabel: "Borrar episodio",
    });
    if (!ok) return;
    await mutate("node", "delete", { id: node.id });
    selectNode(null);
    onClose();
  };

  const askDirector = (text: string) => {
    setComposerDraft(text);
    onClose();
  };

  // Acción principal según el estado del episodio.
  const primary = (() => {
    if (shots.length === 0) return null;
    if (progress)
      return (
        <Button className="h-9" disabled>
          <Loader2 className="animate-spin" /> Generando {Math.min(progress.done + 1, progress.total)} de {progress.total}…
        </Button>
      );
    if (cost.pendingCount > 0) {
      // Con algún modelo sin precio conocido el importe es orientativo: el diálogo de confirmación da el exacto.
      const price = formatUsd(cost.pending);
      return (
        <Button className="h-9" onClick={() => void generateEpisode()} disabled={checking || anyBusy} title="Te enseña el coste exacto antes de empezar">
          {checking ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {checking ? "Comprobando…" : anyBusy ? "Se está generando…" : `${cost.pendingCount === shots.length ? "Generar los clips" : `Generar ${cost.pendingCount === 1 ? "el clip que falta" : `los ${cost.pendingCount} que faltan`}`} · ${price}`}
        </Button>
      );
    }
    if (!video || state.label === "Hay que volver a montar")
      return (
        <Button className="h-9" onClick={() => setTab("montaje")}>
          <Scissors /> Ir al montaje
        </Button>
      );
    return null;
  })();

  const tabs = [
    { id: "guion" as const, label: "Guion", icon: <FileText /> },
    // «Fotograma primero» (26-12-2026): decorado por escena y fotograma por clip, antes de rodar.
    ...(storyboardActive(graph.series.production_settings) ? [{ id: "fotogramas" as const, label: "Fotogramas", icon: <ImageIcon /> }] : []),
    { id: "clips" as const, label: "Clips", icon: <Clapperboard />, count: shots.length },
    { id: "montaje" as const, label: "Montaje", icon: <Scissors /> },
    ...(showDecisions ? [{ id: "decisiones" as const, label: "Decisiones", icon: <GitBranch />, count: outgoing.length || undefined }] : []),
  ];

  const overlineParts = [`Episodio ${num}`];
  if (advanced) overlineParts.push(episodeLabel(node, graph.seasons ?? []));
  if (advanced && season) overlineParts.push(seasonLabel(season));
  if (node.is_start && graph.series.format === "interactive") overlineParts.push("Inicio");
  if (node.is_ending) overlineParts.push("Final");

  return (
    <>
      {/* ── Cabecera ── */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background/95 px-4 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={onClose} title="Volver a los episodios (Esc)" className="-ml-1 text-muted-foreground hover:text-foreground">
          <ArrowLeft /> Episodios
        </Button>
        <span className="h-6 w-px shrink-0 bg-border" />
        <div className="flex min-w-0 max-w-[520px] flex-1 flex-col justify-center">
          <div className="truncate pl-2 text-[11px] font-medium uppercase leading-4 tracking-[0.14em] text-muted-foreground">{overlineParts.join(" · ")}</div>
          <EditableText
            value={node.title ?? ""}
            onSave={(v) => mutate("node", "update", { id: node.id, data: { title: v } })}
            placeholder="Título del episodio"
            className="h-7 py-0 text-base font-semibold leading-7"
          />
        </div>
        <Badge tone={state.tone} className="shrink-0">
          {state.pulse && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
          {state.label}
        </Badge>
        <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground xl:inline" title={advanced ? `Pendiente ${formatUsd(cost.pending)} · ya gastado ${formatUsd(cost.spent)}` : "Coste total del episodio"}>
          {shots.length > 0 ? `${formatSeconds(seconds)} · ${formatUsd(cost.total)}` : null}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Segmented
            size="sm"
            value={mode}
            onChange={setMode}
            items={[
              { id: "simple", label: "Sencillo" },
              { id: "advanced", label: "Avanzado" },
            ]}
          />
          <MoreMenu items={[{ label: "Borrar episodio", icon: <Trash2 />, tone: "danger", onSelect: () => void deleteEpisode() }]} />
          {primary}
        </div>
      </header>

      {notice && (
        <div className="flex shrink-0 items-start gap-3 border-b border-warning/30 bg-warning/10 px-6 py-3 text-sm text-foreground">
          <p className="min-w-0 flex-1 whitespace-pre-line">{notice}</p>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Cerrar aviso">
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* ── Contenido ── */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1120px] space-y-8 px-8 py-8">
          <EpisodeHero node={node} shots={shots} onGoMontage={() => setTab("montaje")} />

          <div className="space-y-6">
            <div className="sticky top-0 z-20 -mx-8 border-b border-border bg-background/95 px-8 py-3 backdrop-blur">
              <Segmented value={tab} onChange={setTab} items={tabs} />
            </div>

            {tab === "guion" && (
              <div className={node.script_doc ? "grid grid-cols-[minmax(0,1fr)_360px] items-start gap-6" : ""}>
                <div className="rounded-xl border border-border bg-card/60 px-8 py-7">
                  {node.script ? (
                    <ScriptDocument markdown={node.script} names={names} />
                  ) : (
                    <EmptyState
                      icon={<FileText />}
                      title="Aún no hay guion"
                      description="El Director lo escribe con la sala de guion y lo verás aquí, listo para leer."
                      action={
                        <Button className="h-9" onClick={() => askDirector("Escribe el guion de este episodio.")}>
                          <Sparkles /> Pídeselo al Director
                        </Button>
                      }
                      className="border-0 py-12"
                    />
                  )}
                </div>
                {node.script_doc && <EpisodeScriptPanel node={node} graph={graph} />}
              </div>
            )}

            {tab === "fotogramas" && <StoryboardView node={node} shots={shots} onAskDirector={askDirector} />}

            {tab === "clips" && <ClipsTab node={node} shots={shots} onOpenClip={setOpenShotId} onAskDirector={askDirector} />}

            {tab === "montaje" && <MontageView node={node} showPlayer={false} />}

            {tab === "decisiones" && showDecisions && <DecisionsTab node={node} />}
          </div>
        </div>
      </div>

      <ClipDrawer shots={shots} shotId={openShotId} onChange={closeClip} />
    </>
  );
}
