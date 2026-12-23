"use client";
import { useStudio } from "@/lib/store";
import { EditableArea, EditableText, FieldLabel } from "./fields";
import type { EpisodeScript, ScriptScene, SeriesGraph, Season } from "@/lib/types";
import { useState } from "react";
import { episodeLabel, formatLabel, seasonEpisodes, seasonLabel, sortSeasons } from "@/lib/seasons";

/**
 * Pestaña «Guion»: muestra el guion de la serie (sinopsis) Y, si hay un nodo seleccionado con guion
 * estructurado (script_doc), lo muestra por escenas/beats con su estado y el informe del editor.
 */
export function ScriptView() {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const selectedNodeId = useStudio((s) => s.selectedNodeId);

  const { title, logline, genre, tone, synopsis } = graph.series;
  const selectedNode = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) ?? null : null;
  const scriptDoc = selectedNode?.script_doc ?? null;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <h1 className="text-gradient-gold text-2xl font-bold">{title}</h1>
        {logline && <p className="mt-1 text-muted-foreground">{logline}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-foreground/80">{formatLabel(graph.series.format)}</span>
          {genre && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-primary">{genre}</span>}
          {tone && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{tone}</span>}
        </div>
      </header>

      {scriptDoc ? (
        <EpisodeScriptSection node={selectedNode!} scriptDoc={scriptDoc} graph={graph} />
      ) : (
        <section className="rounded-xl border border-border bg-card/40 p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Guion de la serie
          </div>
          <EditableArea
            value={synopsis ?? ""}
            onSave={(v) => mutate("series", "update", { data: { synopsis: v } })}
            rows={14}
            className="text-sm leading-relaxed"
            placeholder="Cuenta aquí la historia de corrido: de qué va, quién es quién, el conflicto y hacia dónde va. Puedes escribirlo tú o pedírselo al Director. El desglose por escenas y planos está en el grafo."
          />
          {selectedNode && (
            <div className="mt-4 rounded-lg bg-muted/20 p-3 text-sm text-muted-foreground">
              Episodio <strong>{selectedNode.code}</strong> seleccionado. Para escribir su guion estructurado, usa el Director:
              «Escribe el guion estructurado del episodio {selectedNode.code}»
            </div>
          )}
        </section>
      )}

      {!scriptDoc && <SeasonsSection graph={graph} />}
    </div>
  );
}

const SEASON_STATUS: Record<Season["status"], string> = {
  planning: "En planificación",
  writing: "Escribiendo",
  producing: "Produciendo",
  ready: "Lista",
  published: "Publicada",
};

/**
 * Temporadas de una serie lineal (arco, gancho final y episodios) o, en un film interactivo, la nota
 * de que es una sola obra y sus actos si los tiene. Los textos se editan aquí o con el Director.
 */
function SeasonsSection({ graph }: { graph: SeriesGraph }) {
  const mutate = useStudio((s) => s.mutate);
  const selectNode = useStudio((s) => s.selectNode);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const linear = graph.series.format === "linear";
  const seasons = sortSeasons((graph.seasons ?? []).filter((s) => s.kind === (linear ? "season" : "act")));

  if (!linear && seasons.length === 0) {
    return (
      <section className="rounded-xl border border-border bg-card/40 p-4 text-sm text-muted-foreground">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider">Estructura</div>
        Film interactivo: una sola obra con sus decisiones y sus finales, sin temporadas. El mapa completo está en el grafo.
      </section>
    );
  }
  if (seasons.length === 0) return null;

  const up = (id: string, data: Partial<Season>) => mutate("season", "update", { id, data });
  const open = (id: string) => {
    selectNode(id);
    setNodeModal(true);
  };

  return (
    <section className="space-y-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {linear ? `Temporadas (${seasons.length})` : `Actos (${seasons.length})`}
      </div>
      {seasons.map((s) => {
        const eps = seasonEpisodes(s.id, graph.nodes, graph.choices);
        return (
          <article key={s.id} className="rounded-xl border border-border bg-card/40 p-4">
            <header className="flex items-baseline gap-3">
              <span className="shrink-0 font-mono text-xs font-semibold text-primary">
                {linear ? `T${s.number}` : `Acto ${s.number}`}
              </span>
              <div className="min-w-0 flex-1">
                <EditableText value={s.title ?? ""} onSave={(v) => up(s.id, { title: v })} placeholder={seasonLabel(s)} className="font-semibold" />
              </div>
              <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                {SEASON_STATUS[s.status] ?? s.status} · {eps.length}{s.episode_count ? `/${s.episode_count}` : ""} ep.
              </span>
            </header>
            <div className="mt-3 grid gap-3">
              <div>
                <FieldLabel>Logline</FieldLabel>
                <EditableText value={s.logline ?? ""} onSave={(v) => up(s.id, { logline: v })} placeholder="De qué va en una frase" />
              </div>
              {linear && (
                <>
                  <div>
                    <FieldLabel>Arco de la temporada</FieldLabel>
                    <EditableArea value={s.arc ?? ""} onSave={(v) => up(s.id, { arc: v })} rows={3} className="text-sm" placeholder="De dónde parte el protagonista, qué escala y cómo acaba" />
                  </div>
                  <div>
                    <FieldLabel>Gancho final</FieldLabel>
                    <EditableArea value={s.finale_hook ?? ""} onSave={(v) => up(s.id, { finale_hook: v })} rows={2} className="text-sm" placeholder="Con qué deja enganchado al espectador para la siguiente temporada" />
                  </div>
                </>
              )}
            </div>
            {eps.length > 0 && (
              <ol className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
                {eps.map((n) => (
                  <li key={n.id}>
                    <button onClick={() => open(n.id)} className="flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left hover:bg-muted/20">
                      <span className="w-14 shrink-0 font-mono text-[11px] text-primary">{episodeLabel(n, graph.seasons ?? [])}</span>
                      <span className="truncate">{n.title || n.ending_label || "(sin título)"}</span>
                      {n.is_ending && <span className="ml-auto shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground">final</span>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </article>
        );
      })}
    </section>
  );
}

function EpisodeScriptSection({ node, scriptDoc, graph }: { node: { code: string }; scriptDoc: EpisodeScript; graph: { characters: { id: string; name: string; alias?: string | null }[] } }) {
  const [expandedScenes, setExpandedScenes] = useState<Set<string>>(new Set());

  const toggleScene = (sceneId: string) => {
    setExpandedScenes((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) next.delete(sceneId);
      else next.add(sceneId);
      return next;
    });
  };

  const statusIcons = {
    draft: "📝",
    in_review: "🔄",
    approved: "✅",
  };

  const statusLabels = {
    draft: "Borrador",
    in_review: "En revisión",
    approved: "Aprobado",
  };

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Guion del episodio {node.code}
            </div>
            <h2 className="mt-1 text-lg font-semibold">{scriptDoc.logline}</h2>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="rounded-full border border-border px-3 py-1">
              {statusIcons[scriptDoc.status]} {statusLabels[scriptDoc.status]}
            </span>
          </div>
        </div>

        <div className="space-y-2 text-sm">
          <div><strong>Gancho:</strong> {scriptDoc.hook}</div>
          <div><strong>Objetivo del protagonista:</strong> {scriptDoc.protagonist_goal}</div>
          <div><strong>Duración objetivo:</strong> {scriptDoc.target_duration_seconds} s</div>
          <div><strong>Escenas:</strong> {scriptDoc.scenes.length}</div>
        </div>
      </div>

      {scriptDoc.editor_report && (
        <div className="rounded-xl border border-border bg-card/40 p-4">
          <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Informe del editor a ciegas
          </div>
          <div className="space-y-3 text-sm">
            <div>
              <strong className="text-muted-foreground">Lo que entiende el espectador:</strong>
              <p className="mt-1">{scriptDoc.editor_report.viewer_summary}</p>
            </div>

            {scriptDoc.editor_report.confusions.length > 0 && (
              <div>
                <strong className="text-muted-foreground">Confusiones:</strong>
                <ul className="mt-1 list-inside list-disc space-y-1 text-muted-foreground">
                  {scriptDoc.editor_report.confusions.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            {scriptDoc.editor_report.findings.length > 0 && (
              <div>
                <strong className="text-muted-foreground">
                  Hallazgos ({scriptDoc.editor_report.findings.filter((f) => f.severity === "blocker").length} blockers,{" "}
                  {scriptDoc.editor_report.findings.filter((f) => f.severity === "warning").length} warnings):
                </strong>
                <ul className="mt-2 space-y-2">
                  {scriptDoc.editor_report.findings.map((f, i) => (
                    <li key={i} className="rounded-lg border border-border bg-muted/10 p-2">
                      <div className="flex items-start gap-2">
                        <span className="text-lg">{f.severity === "blocker" ? "🚫" : "⚠️"}</span>
                        <div className="flex-1 space-y-1">
                          <div className="text-xs text-muted-foreground">
                            {f.scene_id}{f.beat_id ? ` / ${f.beat_id}` : ""} · {f.kind}
                          </div>
                          <div>{f.message}</div>
                          {f.fix && (
                            <div className="text-xs text-muted-foreground">
                              <strong>Arreglo:</strong> {f.fix}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {scriptDoc.editor_report.verdict === "approve" && scriptDoc.editor_report.findings.length === 0 && (
              <div className="rounded-lg bg-green-500/10 p-3 text-sm text-green-600 dark:text-green-400">
                El editor recomienda aprobar. Llama al Director: «Aprueba el guion del episodio {node.code}»
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {scriptDoc.scenes.map((scene) => (
          <SceneCard key={scene.id} scene={scene} expanded={expandedScenes.has(scene.id)} onToggle={() => toggleScene(scene.id)} characters={graph.characters} />
        ))}
      </div>

      <div className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Gancho final
        </div>
        <p className="text-sm">{scriptDoc.ending_hook}</p>
      </div>
    </section>
  );
}

function SceneCard({
  scene,
  expanded,
  onToggle,
  characters,
}: {
  scene: ScriptScene;
  expanded: boolean;
  onToggle: () => void;
  characters: { id: string; name: string; alias?: string | null }[];
}) {
  const getName = (alias: string) => {
    if (alias === "narrador") return "Narrador";
    return characters.find((c) => c.alias === alias)?.name ?? alias;
  };

  return (
    <div className="rounded-xl border border-border bg-card/40">
      <button
        onClick={onToggle}
        className="flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-muted/5"
      >
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">{scene.id}</span>
            <span className="text-sm text-muted-foreground">·</span>
            <span className="text-sm">{scene.heading}</span>
            <span className="text-sm text-muted-foreground">·</span>
            <span className="text-xs text-muted-foreground">{scene.duration_seconds} s</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {scene.beats.length} beat{scene.beats.length !== 1 ? "s" : ""}
          </div>
        </div>
        <span className="text-muted-foreground">{expanded ? "▼" : "▶"}</span>
      </button>

      {expanded && (
        <div className="border-t border-border p-4 pt-3 space-y-3 text-sm">
          <div className="grid gap-2">
            <div><strong>Objetivo:</strong> {scene.objective}</div>
            <div><strong>Conflicto:</strong> {scene.conflict}</div>
            <div><strong>Cambio:</strong> {scene.change}</div>
          </div>

          <div className="grid gap-2 text-xs text-muted-foreground">
            <div><strong>Espectador sabe antes:</strong> {scene.audience_before}</div>
            <div><strong>Espectador sabe después:</strong> {scene.audience_after}</div>
            {scene.mysteries && scene.mysteries.length > 0 && (
              <div><strong>Misterios intencionados:</strong> {scene.mysteries.join("; ")}</div>
            )}
          </div>

          {scene.music && (
            <div className="text-xs text-muted-foreground">
              <strong>Música:</strong> {scene.music.function} ({scene.music.mood}, intensidad {scene.music.intensity}/5)
            </div>
          )}

          <div className="mt-3 space-y-2">
            {scene.beats.map((beat) => (
              <div key={beat.id} className="rounded-lg border border-border bg-muted/5 p-3">
                <div className="mb-1 text-xs font-semibold text-muted-foreground">
                  {beat.id} ({beat.seconds} s)
                </div>
                <div className="mb-2">{beat.action}</div>
                {beat.dialogue && beat.dialogue.length > 0 && (
                  <div className="mt-2 space-y-1 border-l-2 border-primary/30 pl-3">
                    {beat.dialogue.map((d, i) => (
                      <div key={i} className="text-sm">
                        <strong>{getName(d.speaker)}</strong>
                        {!d.on_screen && <span className="ml-1 text-xs text-muted-foreground">(voz en off)</span>}
                        {d.delivery && <span className="ml-1 text-xs italic text-muted-foreground">({d.delivery})</span>}: &ldquo;{d.text}&rdquo;
                      </div>
                    ))}
                  </div>
                )}
                {beat.purpose && (
                  <div className="mt-2 text-xs italic text-muted-foreground">Propósito: {beat.purpose}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
