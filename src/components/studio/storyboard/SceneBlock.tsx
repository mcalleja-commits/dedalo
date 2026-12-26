"use client";
/**
 * Una escena del storyboard: cabecera con el encabezado, la imagen maestra y el decorado (distribución, luz,
 * entorno y cómo está cada personaje al empezar), sus acciones y la tira de viñetas de sus clips.
 */
import { Check, CheckCheck, ImageOff, Loader2, Pencil, Play, RotateCcw, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatUsd } from "@/lib/ui-copy";
import { Badge, Card } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Shot, StoryNode } from "@/lib/types";
import type { StateChainFinding } from "@/lib/storyboard/state";
import { humanize } from "../episode/episode-utils";
import { Markdown } from "../chat/Markdown";
import { StoryboardPanel, type PanelActions } from "./StoryboardPanel";
import {
  IMAGE_STATUS,
  STORYBOARD_IMAGE_USD,
  characterSummary,
  firstDialogue,
  imageStatus,
  sceneAnimatic,
  shotCase,
  storyboardJobActive,
  type StoryboardScene,
} from "./storyboard-utils";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

export interface SceneActions extends PanelActions {
  generateMaster: (scene: StoryboardScene) => void;
  approveMaster: (scene: StoryboardScene) => void;
  redoMaster: (scene: StoryboardScene) => void;
  approveScene: (scene: StoryboardScene) => void;
  editSetup: (scene: StoryboardScene) => void;
  openMaster: (scene: StoryboardScene) => void;
  openAnimatic: (scene: StoryboardScene, a: { url: string; from: number; to: number }) => void;
}

export function sceneTitle(scene: StoryboardScene, advanced: boolean): string {
  if (!scene.id) return "Clips sin escena";
  return advanced ? scene.id : `Escena ${scene.index + 1}`;
}

export function SceneBlock({
  node,
  scene,
  allShots,
  ratio,
  names,
  findings,
  notice,
  onDismissNotice,
  actions,
}: {
  node: StoryNode;
  scene: StoryboardScene;
  /** Planos de todo el episodio en orden (para saber el anterior de cada uno). */
  allShots: Shot[];
  ratio: string;
  names: Record<string, string>;
  findings: StateChainFinding[];
  notice: { ok: boolean; text: string } | null;
  onDismissNotice: () => void;
  actions: SceneActions;
}) {
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const advanced = useAdvanced();
  const setup = scene.setup;
  const master = setup?.master ?? null;
  const masterSt = imageStatus(master, storyboardJobActive(jobs, { nodeId: node.id, sceneId: scene.id }));
  const prevOf = (s: Shot) => allShots.filter((o) => o.order_index < s.order_index).pop() ?? null;
  const framed = scene.shots.filter((s) => shotCase(s, prevOf(s)) !== "A");
  const framesApproved = framed.filter((s) => imageStatus(s.keyframe) === "approved").length;
  const allImages = !!master?.url && framed.every((s) => !!s.keyframe?.url);
  const sceneApproved = masterSt === "approved" && framesApproved === framed.length;
  const approvedCount = (masterSt === "approved" ? 1 : 0) + framesApproved;
  const totalCount = 1 + framed.length;
  const first = scene.shots[0];
  const startChars = first?.state?.characters ?? [];
  const animatic = sceneAnimatic(node, scene.shots.map((s) => s.id));
  const busyScene = (k: string) => actions.busy === `${k}:${scene.id}`;
  const lines = graph.lines;

  return (
    <Card className="overflow-hidden">
      {/* Cabecera */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-3">
        <span className={cn(overline, "tabular-nums")}>{sceneTitle(scene, advanced)}</span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground" title={scene.heading ?? undefined}>
          {scene.heading ?? (scene.id ? "Sin encabezado" : "Estos clips no tienen escena del guion")}
        </h3>
        {scene.id && (
          <Badge tone={sceneApproved ? "success" : approvedCount > 0 ? "primary" : "neutral"} className="tabular-nums">
            {sceneApproved ? (
              <>
                <CheckCheck /> Escena aprobada
              </>
            ) : (
              `${approvedCount} de ${totalCount} aprobadas`
            )}
          </Badge>
        )}
        {scene.id && (
          <div className="flex shrink-0 items-center gap-2">
            {animatic ? (
              <Button variant="ghost" size="sm" onClick={() => actions.openAnimatic(scene, animatic)}>
                <Play /> Ver animático
              </Button>
            ) : (
              <span title="Próximamente" className="inline-flex">
                <Button variant="ghost" size="sm" disabled aria-label="Ver animático de la escena (próximamente)">
                  <Play /> Ver animático
                </Button>
              </span>
            )}
            {!sceneApproved && (
              <span title={allImages ? "Aprueba la maestra y todos los fotogramas de la escena" : "Faltan imágenes por generar"} className="inline-flex">
                <Button variant="outline" size="sm" disabled={!allImages || busyScene("scene")} onClick={() => actions.approveScene(scene)}>
                  {busyScene("scene") ? <Loader2 className="animate-spin" /> : <CheckCheck />} Aprobar escena
                </Button>
              </span>
            )}
          </div>
        )}
      </header>

      {notice && (
        <div className={cn("flex items-start gap-3 border-b px-5 py-2.5 text-sm", notice.ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10")}>
          <div className="min-w-0 flex-1 text-foreground [&_li]:ml-4 [&_li]:list-disc [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:mb-2">
            <Markdown text={notice.text} />
          </div>
          <button type="button" onClick={onDismissNotice} className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
            Cerrar
          </button>
        </div>
      )}

      {/* Maestra y decorado */}
      {scene.id && (
        <div className="grid gap-5 border-b border-border p-5 sm:grid-cols-[132px_minmax(0,1fr)]">
          <div className="mx-auto w-[132px] sm:mx-0">
            <div
              style={{ aspectRatio: ratio }}
              className={cn(
                "relative w-full overflow-hidden rounded-lg border bg-surface-2",
                masterSt === "approved" ? "border-success/40" : masterSt === "note" ? "border-warning/50" : "border-border",
              )}
            >
              {master?.url ? (
                <button type="button" onClick={() => actions.openMaster(scene)} title="Ampliar" aria-label="Ampliar la imagen maestra" className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
                  <img src={master.url} alt="" loading="lazy" className="size-full object-cover" />
                </button>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground/80">
                  {masterSt === "generating" ? <Loader2 className="size-5 animate-spin text-info" /> : <ImageOff className="size-5" />}
                  {masterSt === "generating" ? "Generando…" : "Sin imagen maestra"}
                </div>
              )}
              <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] font-semibold text-foreground backdrop-blur">Maestra</span>
              {masterSt !== "none" && (
                <Badge tone={IMAGE_STATUS[masterSt].tone} className="pointer-events-none absolute bottom-2 left-2 bg-background/85 backdrop-blur">
                  {IMAGE_STATUS[masterSt].label}
                </Badge>
              )}
            </div>
            <div className="mt-2 flex flex-col gap-1.5">
              {masterSt === "pending" || (masterSt === "note" && master?.url) ? (
                <Button variant="outline" size="sm" disabled={busyScene("approve-master")} onClick={() => actions.approveMaster(scene)}>
                  {busyScene("approve-master") ? <Loader2 className="animate-spin" /> : <Check />} Aprobar
                </Button>
              ) : null}
              {(masterSt === "none" || masterSt === "note") && (
                <Button
                  variant={masterSt === "none" ? "outline" : "ghost"}
                  size="sm"
                  disabled={busyScene("generate-master") || !actions.canGenerate}
                  onClick={() => actions.generateMaster(scene)}
                  title={actions.canGenerate ? "Te enseña el coste exacto antes de generar" : "Activa el storyboard visual para generar"}
                >
                  {busyScene("generate-master") ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  {masterSt === "none" ? "Generar" : "Rehacer"} · ≈ {formatUsd(STORYBOARD_IMAGE_USD)}
                </Button>
              )}
              {master?.url && masterSt !== "note" && (
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" disabled={!actions.canGenerate} onClick={() => actions.redoMaster(scene)}>
                  <RotateCcw /> Rehacer con nota
                </Button>
              )}
            </div>
          </div>

          <div className="min-w-0 space-y-4">
            <div className="flex items-start gap-3">
              <dl className="grid min-w-0 flex-1 gap-x-6 gap-y-3 md:grid-cols-2">
                <div className="min-w-0 md:col-span-2">
                  <dt className={overline}>Decorado</dt>
                  <dd className={cn("mt-1 text-sm leading-relaxed", setup?.layout?.trim() ? "text-foreground/90" : "text-muted-foreground")}>
                    {setup?.layout?.trim() ? humanize(setup.layout, names) : "Sin definir: el Director lo fija al planificar, o edítalo tú."}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className={overline}>Luz</dt>
                  <dd className={cn("mt-1 text-sm leading-relaxed", setup?.lighting?.trim() ? "text-foreground/90" : "text-muted-foreground")}>
                    {setup?.lighting?.trim() || "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className={overline}>Entorno al empezar</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1">
                    {setup?.environment?.length ? (
                      setup.environment.map((e, i) => (
                        <span key={i} className="max-w-full truncate rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground" title={`${e.item}: ${e.state}`}>
                          {humanize(`${e.item}: ${e.state}`, names)}
                        </span>
                      ))
                    ) : (
                      <span className="text-sm text-muted-foreground">—</span>
                    )}
                  </dd>
                </div>
              </dl>
              <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => actions.editSetup(scene)}>
                <Pencil /> Editar
              </Button>
            </div>

            <div>
              <div className={overline}>Al empezar la escena</div>
              {startChars.length ? (
                <ul className="mt-1.5 space-y-1">
                  {startChars.map((c) => {
                    const parts = characterSummary(c);
                    return (
                      <li key={c.ref} className="flex min-w-0 gap-2 text-sm">
                        <span className="shrink-0 font-medium text-foreground">{humanize(c.ref, names)}</span>
                        <span className="min-w-0 truncate text-muted-foreground" title={parts.join(" · ")}>
                          {parts.length ? humanize(parts.join(" · "), names) : "sin detalles"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Sin estado todavía: edita el primer clip de la escena o pídeselo al Director.</p>
              )}
            </div>

            {(setup?.continues_previous_scene || (master?.notes && !master.approved_at)) && (
              <div className="flex flex-wrap items-center gap-2">
                {setup?.continues_previous_scene && <Badge tone="info">Sigue a la escena anterior</Badge>}
                {master?.notes && !master.approved_at && (
                  <span className="text-xs text-warning" title={master.notes}>
                    Nota para rehacerla: {master.notes}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tira de viñetas */}
      <div className="px-5 pb-5 pt-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span className="tabular-nums">
            {scene.shots.length === 1 ? "1 clip" : `${scene.shots.length} clips`}
            {framed.length > 0 && ` · ${framesApproved} de ${framed.length} fotogramas aprobados`}
          </span>
          <span className="ml-auto">▸ corte · ⇢ continúa (espera al anterior)</span>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-5 gap-y-6">
          {scene.shots.map((s) => {
            const prev = prevOf(s);
            return (
              <StoryboardPanel
                key={s.id}
                shot={s}
                continues={shotCase(s, prev) === "A"}
                showConnector={!!prev}
                ratio={ratio}
                names={names}
                dialogue={firstDialogue(s, lines)}
                findings={findings.filter((f) => f.order === s.order_index)}
                actions={actions}
              />
            );
          })}
        </div>
      </div>
    </Card>
  );
}
