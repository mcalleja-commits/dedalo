"use client";
/**
 * Storyboard CLÁSICO (modo Sencillo): una hoja de viñetas grandes de todo el episodio en orden, separadas
 * solo por el encabezado de cada escena. Cada viñeta: la imagen, su número, una insignia mínima y una línea
 * con lo que pasa (y la primera frase, en cursiva). Al pasar el ratón o tocarla: «Aprobar» y «Cambiar».
 */
import { Check, CheckCheck, ChevronsRight, Loader2, Pencil, Sparkles, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Shot } from "@/lib/types";
import { Markdown } from "../chat/Markdown";
import { humanize } from "../episode/episode-utils";
import { firstDialogue, imageStatus, shotAction, shotCase, storyboardJobActive, type ImageStatus, type StoryboardScene } from "./storyboard-utils";

export interface SimpleStoryboardProps {
  scenes: StoryboardScene[];
  shots: Shot[];
  ratio: string;
  names: Record<string, string>;
  on: boolean;
  busy: string | null;
  notice: { scope: string; ok: boolean; text: string } | null;
  sceneScope: (s: StoryboardScene) => string;
  onDismissNotice: () => void;
  approvedCount: number;
  totalCount: number;
  /** Viñetas generadas sin aprobar (las que aprueba «Aprobar todas»). */
  approvable: Shot[];
  pending: number;
  onPrepare: () => void;
  onApproveAll: () => void;
  onToggle: (next: boolean) => void;
  onApprove: (shot: Shot) => void;
  onChange: (shot: Shot) => void;
  onOpenImage: (shot: Shot) => void;
  /** Episodio (para saber si la maestra de una escena se está generando). */
  nodeId: string;
  onApproveMaster: (scene: StoryboardScene) => void;
  onChangeMaster: (scene: StoryboardScene) => void;
  onOpenMaster: (scene: StoryboardScene) => void;
  /** Fotogramas automáticos (por defecto): se dibujan y aprueban solos al rodar; aquí solo se ven y se cambian. */
  auto: boolean;
}

const BADGE: Partial<Record<ImageStatus, { label: string; cls: string; icon: React.ReactNode }>> = {
  approved: { label: "Aprobada", cls: "bg-success text-background", icon: <Check className="size-3" strokeWidth={3} /> },
  pending: { label: "Por aprobar", cls: "bg-background/85 text-primary", icon: <span className="size-2 rounded-full bg-primary" /> },
  note: { label: "Con nota: pendiente de cambiar", cls: "bg-warning text-background", icon: <Pencil className="size-3" strokeWidth={2.5} /> },
  generating: { label: "Generando", cls: "bg-background/85 text-info", icon: <Loader2 className="size-3 animate-spin" /> },
};

export function SimpleStoryboard(p: SimpleStoryboardProps) {
  const graph = useStudio((s) => s.graph)!;
  const lines = graph.lines;
  const topNotice = p.notice?.scope === "top" ? p.notice : null;

  return (
    <div className="@container space-y-8">
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {p.pending > 0 ? (
          <Button className="h-9" disabled={p.busy === "prepare"} onClick={p.onPrepare} title="Dibuja las viñetas que falten; te enseña el coste antes">
            {p.busy === "prepare" ? <Loader2 className="animate-spin" /> : <Sparkles />} Preparar fotogramas
          </Button>
        ) : (
          <span className="inline-flex h-9 items-center gap-2 text-sm font-medium text-success">
            <CheckCheck className="size-4" /> Fotogramas listos
          </span>
        )}
        {!p.auto && p.approvable.length > 0 && (
          <Button variant="outline" className="h-9" disabled={p.busy === "approve-all"} onClick={p.onApproveAll}>
            {p.busy === "approve-all" ? <Loader2 className="animate-spin" /> : <CheckCheck />} Aprobar todas
          </Button>
        )}
        {p.auto ? (
          <span className="text-sm text-muted-foreground">Se dibujan solos al rodar el episodio; puedes cambiar cualquiera.</span>
        ) : (
          <span className="text-sm tabular-nums text-muted-foreground">
            {p.approvedCount} de {p.totalCount} fotogramas aprobados
          </span>
        )}
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground" title="Cada clip de corte se rueda a partir de su fotograma aprobado (la primera imagen del vídeo); los que continúan, del último fotograma del anterior">
          <Switch checked={p.on} busy={p.busy === "toggle"} onChange={p.onToggle} label="Rodar a partir de los fotogramas" />
          Rodar a partir de los fotogramas
        </label>
      </div>

      {topNotice && <NoticeBox notice={topNotice} onClose={p.onDismissNotice} />}

      {/* Hoja de viñetas */}
      {p.scenes.map((scene) => {
        const notice = p.notice?.scope === p.sceneScope(scene) ? p.notice : null;
        return (
          <section key={scene.id ?? "none"} className="space-y-4">
            <div className="flex items-center gap-3">
              <h3 className="min-w-0 truncate text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground" title={scene.heading ?? undefined}>
                {scene.id ? `Escena ${scene.index + 1}` : "Sin escena"}
                {scene.heading && <span className="text-foreground/80"> · {scene.heading}</span>}
              </h3>
              <span className="h-px min-w-8 flex-1 bg-border" />
            </div>
            {notice && <NoticeBox notice={notice} onClose={p.onDismissNotice} />}
            <ol className="grid grid-cols-2 gap-x-5 gap-y-7 @xl:grid-cols-3 @3xl:grid-cols-4 @4xl:grid-cols-5">
              {scene.id && scene.setup && (
                <MasterCard
                  scene={scene}
                  nodeId={p.nodeId}
                  ratio={p.ratio}
                  busy={p.busy}
                  auto={p.auto}
                  onApprove={() => p.onApproveMaster(scene)}
                  onChange={() => p.onChangeMaster(scene)}
                  onOpen={() => p.onOpenMaster(scene)}
                />
              )}
              {scene.shots.map((shot) => {
                const prev = p.shots.filter((o) => o.order_index < shot.order_index).pop() ?? null;
                return (
                  <Vineta
                    key={shot.id}
                    shot={shot}
                    continues={shotCase(shot, prev) === "A"}
                    ratio={p.ratio}
                    action={shotAction(shot, p.names)}
                    dialogue={firstDialogue(shot, lines)}
                    names={p.names}
                    busy={p.busy}
                    auto={p.auto}
                    onApprove={() => p.onApprove(shot)}
                    onChange={() => p.onChange(shot)}
                    onOpen={() => p.onOpenImage(shot)}
                  />
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

function Vineta({
  shot,
  continues,
  ratio,
  action,
  dialogue,
  names,
  busy,
  auto,
  onApprove,
  onChange,
  onOpen,
}: {
  shot: Shot;
  continues: boolean;
  ratio: string;
  action: string;
  dialogue: string | null;
  names: Record<string, string>;
  busy: string | null;
  auto: boolean;
  onApprove: () => void;
  onChange: () => void;
  onOpen: () => void;
}) {
  const jobs = useStudio((s) => s.jobs);
  const n = shot.order_index + 1;
  const kf = shot.keyframe ?? null;
  const st = imageStatus(kf, storyboardJobActive(jobs, { shotId: shot.id }));
  const badge = continues || (auto && st !== "generating" && st !== "note") ? null : BADGE[st];
  const canApprove = !auto && !continues && !!kf?.url && st !== "approved" && st !== "generating";
  const canChange = !continues && !!kf?.url && st !== "generating";
  const approving = busy === `approve:${shot.id}`;

  return (
    <li className="group min-w-0">
      <div style={{ aspectRatio: ratio }} className="relative w-full overflow-hidden rounded-sm border border-foreground/15 bg-muted/70">
        {kf?.url && !continues ? (
          <button type="button" onClick={onOpen} aria-label={`Ampliar la viñeta ${n}`} className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
            <img src={kf.url} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground">
            {continues ? (
              <>
                <ChevronsRight className="size-5" />
                Continúa del anterior
              </>
            ) : st === "generating" ? (
              <>
                <Loader2 className="size-5 animate-spin" />
                Dibujando…
              </>
            ) : (
              "Viñeta pendiente"
            )}
          </div>
        )}

        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-sm bg-background/80 px-1.5 text-[11px] font-semibold leading-5 tabular-nums text-foreground backdrop-blur">
          {n}
        </span>
        {badge && (
          <span title={badge.label} aria-label={badge.label} className={cn("absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full shadow-sm", badge.cls)}>
            {badge.icon}
          </span>
        )}

        {/* Acciones: al pasar el ratón, con el foco o siempre en pantallas táctiles */}
        {(canApprove || canChange) && (
          <div className={cn("absolute inset-x-0 bottom-0 flex gap-1.5 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100")}>
            {canApprove && (
              <Button size="sm" className="h-7 min-w-0 flex-1 gap-1 px-1.5 text-xs [&_svg]:size-3.5" disabled={approving} onClick={onApprove}>
                {approving ? <Loader2 className="animate-spin" /> : <Check />} Aprobar
              </Button>
            )}
            {canChange && (
              <Button size="sm" variant="secondary" className="h-7 min-w-0 flex-1 gap-1 px-1.5 text-xs [&_svg]:size-3.5" onClick={onChange}>
                <Pencil /> Cambiar
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-foreground/85" title={action}>
        {action || <span className="text-muted-foreground/60">Sin descripción</span>}
      </p>
      {dialogue && (
        <p className="mt-0.5 line-clamp-1 text-xs italic text-muted-foreground" title={dialogue}>
          «{humanize(dialogue, names)}»
        </p>
      )}
    </li>
  );
}

/**
 * Imagen MAESTRA de la escena: la habitación entera con la disposición del decorado. De ella salen los
 * fotogramas de los clips de la escena, así que es lo primero que hay que revisar (dónde está la puerta,
 * la ventana, los muebles).
 */
function MasterCard({ scene, nodeId, ratio, busy, auto, onApprove, onChange, onOpen }: { scene: StoryboardScene; nodeId: string; ratio: string; busy: string | null; auto: boolean; onApprove: () => void; onChange: () => void; onOpen: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const m = scene.setup?.master ?? null;
  // Con la hoja leída, las viñetas salen de sus vistas y no hay maestra: se enseña la vista general.
  const sheetView = !m?.url ? scene.setup?.cameras?.find((c) => c.view_url)?.view_url ?? null : null;
  if (sheetView) {
    return (
      <li className="min-w-0">
        <div style={{ aspectRatio: ratio }} className="relative w-full overflow-hidden rounded-sm border-2 border-dashed border-foreground/25 bg-muted/70">
          <button type="button" onClick={onOpen} aria-label="Ampliar el decorado de la escena" className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
            <img src={sheetView} alt="" loading="lazy" className="size-full object-cover" />
          </button>
          <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-sm bg-background/80 px-1.5 text-[11px] font-semibold leading-5 text-foreground backdrop-blur">Decorado · hoja</span>
        </div>
        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-foreground/85">De la hoja de la localización: cada clip parte de la vista de su cámara.</p>
      </li>
    );
  }
  const st = imageStatus(m, storyboardJobActive(jobs, { nodeId, sceneId: scene.id }));
  const badge = auto && st !== "generating" && st !== "note" ? null : BADGE[st];
  const canApprove = !auto && !!m?.url && st !== "approved" && st !== "generating";
  const canChange = !!m?.url && st !== "generating";
  const approving = busy === `approve-master:${scene.id}`;
  return (
    <li className="group min-w-0">
      <div style={{ aspectRatio: ratio }} className="relative w-full overflow-hidden rounded-sm border-2 border-dashed border-foreground/25 bg-muted/70">
        {m?.url ? (
          <button type="button" onClick={onOpen} aria-label="Ampliar el decorado de la escena" className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
            <img src={m.url} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground">
            {st === "generating" ? (
              <>
                <Loader2 className="size-5 animate-spin" />
                Dibujando el decorado…
              </>
            ) : (
              "Decorado pendiente"
            )}
          </div>
        )}
        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-sm bg-background/80 px-1.5 text-[11px] font-semibold leading-5 text-foreground backdrop-blur">Decorado</span>
        {badge && (
          <span title={badge.label} aria-label={badge.label} className={cn("absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full shadow-sm", badge.cls)}>
            {badge.icon}
          </span>
        )}
        {(canApprove || canChange) && (
          <div className="absolute inset-x-0 bottom-0 flex gap-1.5 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            {canApprove && (
              <Button size="sm" className="h-7 min-w-0 flex-1 gap-1 px-1.5 text-xs [&_svg]:size-3.5" disabled={approving} onClick={onApprove}>
                {approving ? <Loader2 className="animate-spin" /> : <Check />} Aprobar
              </Button>
            )}
            {canChange && (
              <Button size="sm" variant="secondary" className="h-7 min-w-0 flex-1 gap-1 px-1.5 text-xs [&_svg]:size-3.5" onClick={onChange}>
                <Pencil /> Cambiar
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-foreground/85">La habitación de la escena: los fotogramas de sus clips salen de aquí.</p>
    </li>
  );
}

function NoticeBox({ notice, onClose }: { notice: { ok: boolean; text: string }; onClose: () => void }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm", notice.ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10")}>
      <div className="min-w-0 flex-1 text-foreground [&_li]:ml-4 [&_li]:list-disc [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:mb-2">
        <Markdown text={notice.text} />
      </div>
      <IconButton size="sm" label="Cerrar aviso" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}
