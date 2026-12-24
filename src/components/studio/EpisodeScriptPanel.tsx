"use client";
/**
 * Guion ESTRUCTURADO de un episodio (sala de guion): de qué va, el gancho, lo que entiende el editor que
 * lo lee a ciegas, las escenas con sus momentos y el gancho final. Columna derecha de la pestaña «Guion»
 * de la página del episodio. En Sencillo sin códigos (S1, S1.B2) ni tipos internos.
 */
import { VOICE_FX_LABEL } from "@/lib/voice-fx";
import { useState } from "react";
import { AlertTriangle, ChevronDown, CheckCircle2, ShieldAlert } from "lucide-react";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds } from "@/lib/ui-copy";
import { Badge, Card, type Tone } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { EpisodeScript, ScriptScene, StoryNode, SeriesGraph } from "@/lib/types";
import { episodeNumber, humanize, aliasNames } from "./episode/episode-utils";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

const STATUS: Record<EpisodeScript["status"], { label: string; tone: Tone }> = {
  draft: { label: "Borrador", tone: "neutral" },
  in_review: { label: "En revisión", tone: "info" },
  approved: { label: "Aprobado", tone: "success" },
};

export function EpisodeScriptPanel({ node, graph }: { node: StoryNode; graph: SeriesGraph }) {
  if (!node.script_doc) return null;
  return <EpisodeScriptSection node={node} doc={node.script_doc} graph={graph} />;
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className={overline}>{label}</div>
      <div className="mt-1 text-sm leading-relaxed text-foreground/90">{children}</div>
    </div>
  );
}

function EpisodeScriptSection({ node, doc, graph }: { node: StoryNode; doc: EpisodeScript; graph: SeriesGraph }) {
  const advanced = useAdvanced();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const names = aliasNames(graph);
  // Sencillo: sin @alias ni códigos de escena («S4.B2» → «escena 4, momento 2»).
  const h = (t: string) =>
    advanced
      ? t
      : humanize(t, names)
          .replace(/\bS(\d+)\.B(\d+)\b/g, "escena $1, momento $2")
          .replace(/\bS(\d+)\b/g, "escena $1");
  // Con el guion ya aprobado, los avisos del editor son historia: en Sencillo no se enseñan.
  const showFindings = advanced || doc.status !== "approved";
  const st = STATUS[doc.status] ?? STATUS.draft;
  const report = doc.editor_report;
  const blockers = report?.findings.filter((f) => f.severity === "blocker").length ?? 0;
  const warnings = (report?.findings.length ?? 0) - blockers;

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <aside className="space-y-4">
      <Card className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">Guion del episodio</span>
          <Badge tone={st.tone} className="ml-auto">
            {st.label}
          </Badge>
        </div>
        <p className="text-[15px] leading-relaxed text-foreground">{h(doc.logline)}</p>
        <Item label="Gancho inicial">{h(doc.hook)}</Item>
        <Item label="Qué quiere el protagonista">{h(doc.protagonist_goal)}</Item>
        <div className="grid grid-cols-2 gap-4">
          <Item label="Duración prevista">
            <span className="tabular-nums">{formatSeconds(doc.target_duration_seconds)}</span>
          </Item>
          <Item label="Escenas">
            <span className="tabular-nums">{doc.scenes.length}</span>
          </Item>
        </div>
        <Item label="Gancho final">{h(doc.ending_hook)}</Item>
      </Card>

      {report && (
        <Card className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">Lectura del editor</span>
            {showFindings && report.findings.length > 0 && (
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                {blockers > 0 && `${blockers} ${blockers === 1 ? "bloqueo" : "bloqueos"}`}
                {blockers > 0 && warnings > 0 && " · "}
                {warnings > 0 && `${warnings} ${warnings === 1 ? "aviso" : "avisos"}`}
              </span>
            )}
          </div>
          <Item label="Lo que entiende el espectador">{h(report.viewer_summary)}</Item>
          {report.confusions.length > 0 && (
            <div>
              <div className={overline}>Dudas que le quedan</div>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-sm text-muted-foreground">
                {report.confusions.map((c, i) => (
                  <li key={i}>{h(c)}</li>
                ))}
              </ul>
            </div>
          )}
          {showFindings && report.findings.length > 0 && (
            <div className="space-y-2">
              {report.findings.map((f, i) => (
                <div key={i} className={cn("flex items-start gap-2 rounded-lg border p-3 text-xs", f.severity === "blocker" ? "border-danger/30 bg-danger/10" : "border-warning/30 bg-warning/10")}>
                  {f.severity === "blocker" ? <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                  <div className="min-w-0 space-y-1">
                    {advanced && (
                      <div className="font-mono text-muted-foreground">
                        {f.scene_id}
                        {f.beat_id ? ` / ${f.beat_id}` : ""} · {f.kind}
                      </div>
                    )}
                    <div className="text-foreground">{h(f.message)}</div>
                    {f.fix && <div className="text-muted-foreground">Arreglo: {h(f.fix)}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {report.verdict === "approve" && report.findings.length === 0 && doc.status !== "approved" && (
            <div className="flex items-start gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-foreground">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
              El editor recomienda aprobarlo. Dile al Director: «Aprueba el guion del episodio {episodeNumber(node, graph)}».
            </div>
          )}
        </Card>
      )}

      <div className="space-y-2">
        <div className={`${overline} px-1`}>Escenas</div>
        {doc.scenes.map((scene, i) => (
          <SceneCard key={scene.id} index={i} scene={scene} expanded={expanded.has(scene.id)} onToggle={() => toggle(scene.id)} graph={graph} advanced={advanced} h={h} />
        ))}
      </div>
    </aside>
  );
}

function SceneCard({
  index,
  scene,
  expanded,
  onToggle,
  graph,
  advanced,
  h,
}: {
  index: number;
  scene: ScriptScene;
  expanded: boolean;
  onToggle: () => void;
  graph: SeriesGraph;
  advanced: boolean;
  h: (t: string) => string;
}) {
  const getName = (alias: string) => (alias === "narrador" ? "Narrador" : (graph.characters.find((c) => c.alias === alias)?.name ?? alias));

  return (
    <Card className={cn(expanded && "bg-card")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-start gap-3 rounded-xl px-4 py-3 text-left outline-none transition hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-snug">
            {advanced && <span className="mr-1.5 font-mono text-xs text-muted-foreground">{scene.id}</span>}
            {scene.heading}
          </div>
          <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {formatSeconds(scene.duration_seconds)} · {scene.beats.length} {scene.beats.length === 1 ? "momento" : "momentos"}
          </div>
        </div>
        <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-border px-4 py-4">
          <Item label="Objetivo">{h(scene.objective)}</Item>
          <Item label="Conflicto">{h(scene.conflict)}</Item>
          <Item label="Qué cambia">{h(scene.change)}</Item>
          {advanced && (
            <div className="space-y-2 text-xs text-muted-foreground">
              <div>
                <span className="font-medium text-foreground/80">El espectador sabe antes:</span> {scene.audience_before}
              </div>
              <div>
                <span className="font-medium text-foreground/80">Y después:</span> {scene.audience_after}
              </div>
              {scene.mysteries && scene.mysteries.length > 0 && (
                <div>
                  <span className="font-medium text-foreground/80">Misterios a propósito:</span> {scene.mysteries.join("; ")}
                </div>
              )}
              {scene.music && (
                <div>
                  <span className="font-medium text-foreground/80">Música:</span> {scene.music.function} ({scene.music.mood}, intensidad {scene.music.intensity}/5)
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            {scene.beats.map((beat) => (
              <div key={beat.id} className="rounded-lg border border-border bg-surface-2/60 p-3">
                <div className="mb-1 flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
                  {advanced && <span className="font-mono">{beat.id}</span>}
                  <span>{formatSeconds(beat.seconds)}</span>
                </div>
                <p className="text-sm leading-relaxed text-foreground/90">{h(beat.action)}</p>
                {beat.dialogue && beat.dialogue.length > 0 && (
                  <div className="mt-2 space-y-1.5 border-l-2 border-primary/40 pl-3">
                    {beat.dialogue.map((d, i) => (
                      <div key={i} className="text-sm">
                        <span className="font-semibold">{getName(d.speaker)}</span>
                        {!d.on_screen && <span className="ml-1 text-xs text-muted-foreground">(voz en off)</span>}
                        {d.voice_fx && <span className="ml-1 text-xs text-warning">({VOICE_FX_LABEL[d.voice_fx].toLowerCase()})</span>}
                        {d.delivery && <span className="ml-1 text-xs italic text-muted-foreground">({d.delivery})</span>}
                        <span className="text-foreground/90">: «{d.text}»</span>
                      </div>
                    ))}
                  </div>
                )}
                {advanced && beat.purpose && <p className="mt-2 text-xs italic text-muted-foreground">Propósito: {beat.purpose}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
