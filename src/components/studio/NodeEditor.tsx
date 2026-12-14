"use client";
import { useEffect, useMemo, useState } from "react";
import { useStudio } from "@/lib/store";
import { EditableText, FieldLabel, Section } from "./fields";
import { ShotEditor } from "./ShotEditor";
import { Film, GitBranch, Trash2, Plus, Clapperboard, Maximize2, ArrowRight, FileText, Sparkles, Loader2, Coins } from "lucide-react";
import { cn } from "@/lib/utils";
import { estimateShotCost, type AllProviderCaps } from "@/lib/production";
import type { StoryNode } from "@/lib/types";

/**
 * Estimación de coste de ESTE episodio (decisión 6): pendiente de generar frente a ya gastado, con
 * desglose por plano. Usa el mismo estimador que el servidor (`estimateShotCost`), así que el número
 * coincide siempre con el que valida `generate_episode`/`generate_shot`.
 */
function EpisodeCostSection({ node }: { node: StoryNode }) {
  const graph = useStudio((s) => s.graph)!;
  const [caps, setCaps] = useState<AllProviderCaps | null>(null);

  useEffect(() => {
    fetch("/api/providers/capabilities")
      .then((res) => res.json())
      .then(setCaps)
      .catch((err) => console.error("Error loading provider capabilities:", err));
  }, []);

  const shots = graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  if (shots.length === 0) return null;

  let pending = 0;
  let spent = 0;
  let unknown = 0;
  const rows = shots.map((s, idx) => {
    const est = estimateShotCost(s, graph, caps);
    const done = !!s.clip_video_url && !s.clip_stale;
    if (done) spent += est.cost_usd ?? 0;
    else if (est.cost_usd != null) pending += est.cost_usd;
    else unknown++;
    return { idx, done, est };
  });

  const total = pending + spent;
  const summary = (
    <span className="text-xs font-semibold tabular-nums text-amber-300" title="Coste total del episodio (pendiente + ya gastado)">
      ${total.toFixed(2)}
      {unknown > 0 && <span className="ml-1 font-normal text-red-300/80">+ ?</span>}
    </span>
  );

  return (
    <Section icon={Coins} title="Coste del episodio" summary={summary} accent="border-l-amber-500" iconClass="text-amber-400" collapsible defaultCollapsed>
      <div className="flex items-center gap-3 text-[11px]">
        <span className="font-semibold text-amber-300">Pendiente: ${pending.toFixed(3)}</span>
        <span className="text-muted-foreground">Ya gastado: ${spent.toFixed(3)}</span>
        {unknown > 0 && <span className="text-red-300/80">{unknown} plano(s) con modelo sin precio conocido</span>}
      </div>
      <div className="mt-2 space-y-0.5 text-[10px] text-muted-foreground">
        {rows.map(({ idx, done, est }) => (
          <div key={idx} className="flex items-center gap-2">
            <span className="w-14 shrink-0">Clip {idx + 1}</span>
            <span className={cn("shrink-0", done ? "text-emerald-400/80" : "text-foreground/70")}>{done ? "generado" : "pendiente"}</span>
            <span className="truncate">{est.effective.provider}/{est.effective.model || "(por defecto)"}</span>
            <span className="ml-auto shrink-0">{est.cost_usd != null ? `$${est.cost_usd.toFixed(3)}` : "precio desconocido"}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

export function NodeEditor({ node, wide = false }: { node: StoryNode; wide?: boolean }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const selectNode = useStudio((s) => s.selectNode);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const askConfirm = useStudio((s) => s.askConfirm);

  // Progreso de "Generar episodio": ids de los planos que encoló la última llamada a generate_episode
  // (null = no hay generación en curso desde este panel).
  const [episodeTargetIds, setEpisodeTargetIds] = useState<string[] | null>(null);

  const outgoing = graph.choices.filter((c) => c.from_node_id === node.id);
  const isBranch = outgoing.length >= 2; // 2+ salidas = decisión (ramificación); 0-1 = flujo lineal
  const flow = outgoing.length === 1 ? outgoing[0] : null;
  const shots = graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const otherNodes = graph.nodes.filter((n) => n.id !== node.id);

  // Conecta el flujo lineal a la siguiente escena (sin etiqueta: no es una decisión).
  const connectNext = () => {
    const target = otherNodes[0];
    if (!target) return;
    void mutate("choice", "create", { data: { from_node_id: node.id, to_node_id: target.id, label: "", order_index: 0 } });
  };

  const up = (data: Record<string, unknown>) => mutate("node", "update", { id: node.id, data });

  const addChoice = () => {
    const target = otherNodes[0];
    if (!target) return alert("Crea otro nodo antes de añadir una decisión.");
    void mutate("choice", "create", { data: { from_node_id: node.id, to_node_id: target.id, label: "Nueva decisión", order_index: outgoing.length } });
  };

  const addShot = () =>
    mutate("shot", "create", { data: { node_id: node.id, order_index: shots.length, shot_type: "plano medio", duration_seconds: 5, description: "Describe el plano…" } });

  const delNode = async () => {
    const ok = await askConfirm({
      title: "Borrar nodo",
      message: `¿Borrar el nodo ${node.code} y sus decisiones/planos?`,
      confirmLabel: "Borrar",
    });
    if (ok) {
      await mutate("node", "delete", { id: node.id });
      selectNode(null);
      setNodeModal(false);
    }
  };

  const mergeScene = async () => {
    const clipsReady = shots.filter((s) => s.clip_video_url).length;
    if (clipsReady === 0) {
      alert("No hay clips generados para montar.");
      return;
    }
    const ok = await askConfirm({
      title: "Montar escena",
      message: `Montar ${clipsReady} clips del nodo ${node.code} con FFmpeg?`,
      confirmLabel: "Montar",
    });
    if (!ok) return;

    // Encola job de merge
    try {
      const res = await fetch("/api/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity: "job",
          op: "create",
          seriesId: graph.series.id,
          data: {
            kind: "merge",
            node_id: node.id,
            payload: {},
          },
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) throw new Error(json.error || "Error encolando merge");

      alert("Job de merge encolado. El tick procesará la concatenación con FFmpeg.");
    } catch (error) {
      alert(`Error: ${(error as Error).message}`);
    }
  };

  // Progreso de "Generar episodio": el servidor encola TODOS los jobs de golpe (generate_episode, la
  // misma tool que usa el Director); aquí solo miramos la cola (`useJobsPolling` la refresca cada
  // ~4s) para calcular "X de N" a partir de los jobs de vídeo de los planos encolados.
  const episodeProgress = useMemo(() => {
    if (!episodeTargetIds) return null;
    const videoJobs = jobs.filter((j) => j.kind === "video" && j.shot_id && episodeTargetIds.includes(j.shot_id));
    const done = videoJobs.filter((j) => j.status === "done" || j.status === "failed").length;
    return { done, total: episodeTargetIds.length };
  }, [jobs, episodeTargetIds]);

  useEffect(() => {
    if (episodeProgress && episodeProgress.done >= episodeProgress.total) {
      setEpisodeTargetIds(null);
    }
  }, [episodeProgress]);

  // Genera los planos PENDIENTES de la escena (generate_episode): el servidor encola todo respetando
  // las cadenas "continue" y monta el vídeo final cuando todos los planos tengan clip. `runTool`
  // muestra el diálogo de confirmación (coste, avisos) antes de encolar nada.
  const generateEpisode = async () => {
    const outcome = await runTool("generate_episode", { node_code: node.code });
    if (outcome.status === "ok") {
      const ids = (outcome.data as { target_shot_ids?: string[] } | undefined)?.target_shot_ids ?? [];
      if (ids.length > 0) setEpisodeTargetIds(ids);
    } else if (outcome.status !== "error" || outcome.code !== "cancelled") {
      alert(outcome.message);
    }
  };

  return (
    <div className={cn("space-y-3 p-4", wide && "mx-auto max-w-4xl p-5")}>
      {/* ── Identidad: código, título, resumen, flags ── */}
      <Section
        icon={Clapperboard}
        title="Escena"
        accent="border-l-primary"
        iconClass="text-primary"
        action={
          <>
            {!wide && (
              <button onClick={() => setNodeModal(true)} className="text-muted-foreground transition hover:text-primary" title="Expandir en grande">
                <Maximize2 className="size-4" />
              </button>
            )}
            <button onClick={delNode} className="text-muted-foreground transition hover:text-red-400" title="Borrar nodo">
              <Trash2 className="size-4" />
            </button>
          </>
        }
      >
        <div className="flex gap-2">
          <div className="w-20 shrink-0">
            <FieldLabel>Código</FieldLabel>
            <EditableText value={node.code} onSave={(v) => up({ code: v })} mono className="text-xs" />
          </div>
          <div className="flex-1">
            <FieldLabel>Título</FieldLabel>
            <EditableText value={node.title ?? ""} onSave={(v) => up({ title: v })} placeholder="Título de la escena" className="font-semibold" />
          </div>
        </div>
        <div className="mt-2">
          <FieldLabel>Resumen (lo compone el Director desde los clips · solo lectura)</FieldLabel>
          <div className="mt-1 min-h-[96px] whitespace-pre-wrap rounded-md border border-border bg-background/40 px-3 py-2 text-sm leading-relaxed text-foreground/90">
            {node.summary || <span className="text-muted-foreground/60">Aún sin resumen. El Director lo generará a partir de los guiones de los clips.</span>}
          </div>
        </div>
        {/* DEBUG · Continuidad. Contexto dominante de la escena: lo heredan los planos que no fijan su
            propio `context`. Se inyecta en el prompt de generación de cada clip del nodo. */}
        <div className="mt-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
          <FieldLabel>Debug · Continuity del nodo (contexto dominante · se inyecta en el prompt)</FieldLabel>
          <EditableText
            value={node.continuity ?? ""}
            onSave={(v) => up({ continuity: v || null })}
            placeholder='Ej.: "Noche · salón de la casa rural La Solana · chimenea · los cinco con ropa de fiesta". Vacío = los planos sin context propio quedan sin ancla.'
          />
          <div className="mt-1.5 text-[11px] text-muted-foreground">
            <span className="uppercase tracking-wide">Localización dominante:</span>{" "}
            {(() => {
              const loc = node.location_id ? graph.locations.find((l) => l.id === node.location_id) : null;
              if (!loc) return <span className="text-amber-500/80">— (sin asignar: los planos sin location propia no tienen imagen de lugar)</span>;
              return <span className="text-foreground/80">{loc.name}{loc.image_url ? "" : " · sin imagen base"}</span>;
            })()}
          </div>
        </div>
      </Section>

      {/* ── Coste del episodio: pendiente / ya gastado, con desglose por plano ── */}
      <EpisodeCostSection node={node} />

      {/* ── Guion de la escena (solo lectura: lo compone el Director desde los clips) — colapsado ── */}
      <Section icon={FileText} title="Guion de la escena" accent="border-l-sky-500" iconClass="text-sky-400" collapsible defaultCollapsed>
        <div className={cn("max-h-[480px] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background/40 px-3 py-2 text-sm leading-relaxed text-foreground/90", wide ? "min-h-[220px]" : "min-h-[160px]")}>
          {node.script || <span className="text-muted-foreground/60">Aún sin guion. El Director lo compondrá a partir de los guiones de los clips (compose_scene_from_shots).</span>}
        </div>
      </Section>

      {/* El resumen y el guion de la escena los alimenta el Director desde los clips (ShotEditor). */}

      {/* ── Planos + clip (controles E4) ── */}
      <Section
        icon={Film}
        title="Planos / clips"
        count={shots.length}
        accent="border-l-rose-500"
        iconClass="text-rose-400"
        action={<button onClick={addShot} className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="size-3.5" /> añadir</button>}
      >
        {/* Un plano por fila (card grande), independientemente del ancho. */}
        <div className="space-y-3">
          {shots.map((s) => (
            <ShotEditor key={s.id} shot={s} />
          ))}
          {shots.length === 0 && <div className="text-[11px] text-muted-foreground/70">Sin planos. Añade uno o pide al Director &quot;planifica los planos&quot;.</div>}
        </div>
      </Section>

      {/* ── Flujo / decisiones: 1 salida = FLUJO lineal; 2+ = DECISIÓN (ramificación) — hacia el final ── */}
      {isBranch ? (
        <Section
          icon={GitBranch}
          title="Decisiones"
          count={outgoing.length}
          accent="border-l-fuchsia-500"
          iconClass="text-fuchsia-400"
          action={<button onClick={addChoice} className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="size-3.5" /> añadir</button>}
        >
          <div className="space-y-2">
            {outgoing.map((c) => (
              <div key={c.id} className="rounded-lg border border-border bg-card/40 p-2">
                <div className="flex items-center gap-1">
                  <EditableText value={c.label} onSave={(v) => mutate("choice", "update", { id: c.id, data: { label: v } })} placeholder="Texto del botón" className="text-sm" />
                  <button onClick={() => mutate("choice", "delete", { id: c.id })} className="shrink-0 text-muted-foreground hover:text-red-400" title="Borrar decisión">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span>→</span>
                  <select
                    value={c.to_node_id}
                    onChange={(e) => mutate("choice", "update", { id: c.id, data: { to_node_id: e.target.value } })}
                    className="flex-1 rounded border border-border bg-card px-1.5 py-0.5 outline-none"
                  >
                    {graph.nodes.map((n) => <option key={n.id} value={n.id}>{n.code} · {n.title || n.ending_label || "—"}</option>)}
                  </select>
                </div>
                <div className="mt-1">
                  <EditableText value={c.effect ?? ""} onSave={(v) => mutate("choice", "update", { id: c.id, data: { effect: v } })} placeholder="efecto, p. ej. confianza += 1" mono className="text-[11px]" />
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : (
        <Section icon={ArrowRight} title="Flujo" accent="border-l-emerald-500" iconClass="text-emerald-400">
          {node.is_ending ? (
            <div className="text-[11px] text-muted-foreground/70">Es un final: no tiene salida.</div>
          ) : flow ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card/40 p-2 text-[11px] text-muted-foreground">
              <span>Continúa a</span>
              <select
                value={flow.to_node_id}
                onChange={(e) => mutate("choice", "update", { id: flow.id, data: { to_node_id: e.target.value } })}
                className="flex-1 rounded border border-border bg-card px-1.5 py-0.5 outline-none"
              >
                {graph.nodes.filter((n) => n.id !== node.id).map((n) => <option key={n.id} value={n.id}>{n.code} · {n.title || n.ending_label || "—"}</option>)}
              </select>
              <button onClick={() => mutate("choice", "delete", { id: flow.id })} className="shrink-0 text-muted-foreground hover:text-red-400" title="Desconectar">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ) : (
            <button onClick={connectNext} disabled={otherNodes.length === 0} className="flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-40">
              <Plus className="size-3.5" /> conectar a la siguiente escena
            </button>
          )}
          <button onClick={addChoice} className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary">
            <GitBranch className="size-3" /> convertir en decisión (ramificar)
          </button>
        </Section>
      )}

      {/* ── Generar episodio: encola en el servidor los planos pendientes (generate_episode) — debajo de las decisiones ── */}
      {shots.length > 0 && (
        <Section icon={Sparkles} title="Generación del episodio" accent="border-l-amber-500" iconClass="text-amber-400">
          <button
            onClick={generateEpisode}
            disabled={!!episodeProgress}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {episodeProgress ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {episodeProgress
              ? `Procesando ${Math.min(episodeProgress.done + 1, episodeProgress.total)} de ${episodeProgress.total}…`
              : "Generar episodio (planos pendientes)"}
          </button>
          <p className="mt-2 text-[11px] text-muted-foreground/70">
            Encola en el servidor los planos que falten o estén desfasados, respetando el orden de las cadenas encadenadas ("continue"); los ya generados no se tocan (para rehacer uno, usa su botón "Rehacer").
          </p>
        </Section>
      )}

      {/* ── Clip final: el vídeo mergeado de todos los clips — SIEMPRE lo último ── */}
      <Section icon={Clapperboard} title="Clip final de la escena" accent="border-l-primary" iconClass="text-primary">
        {node.clip_video_url ? (
          <video src={node.clip_video_url} controls className="w-full rounded-lg border border-border" />
        ) : (
          <div className="text-[11px] text-muted-foreground/70">
            Aún no hay clip final. Genera los clips de los planos y móntalos para obtener el vídeo de la escena.
          </div>
        )}
        {shots.some((s) => s.clip_video_url) && (
          <button
            onClick={mergeScene}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-primary bg-primary/10 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/20"
          >
            <Clapperboard className="size-4" /> {node.clip_video_url ? "Volver a montar" : "Montar escena"} con FFmpeg
          </button>
        )}
      </Section>
    </div>
  );
}
