"use client";
/**
 * Una viñeta del storyboard (un clip): fotograma o hueco con su estado, número, tipo de plano y movimiento,
 * duración, primera frase, transición con el anterior, chips de lo que cambia (en naranja lo que no cuadra
 * con el anterior) y, si ya hay clip, el vídeo encima del fotograma y el informe de su revisión.
 */
import { Check, CheckCircle2, ChevronRight, ChevronsRight, ImageOff, Loader2, RotateCcw, SlidersHorizontal, Sparkles, XCircle } from "lucide-react";
import { useStudio } from "@/lib/store";
import { formatSeconds, formatUsd } from "@/lib/ui-copy";
import { Badge, IconButton } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Shot } from "@/lib/types";
import type { StateChainFinding } from "@/lib/storyboard/state";
import { VideoPreview } from "../VideoPreview";
import { humanize } from "../episode/episode-utils";
import {
  IMAGE_STATUS,
  STORYBOARD_IMAGE_USD,
  cameraLabel,
  endChanges,
  formatAt,
  imageStatus,
  lastChecklistReview,
  shotTypeLabel,
  storyboardJobActive,
  type ImageStatus,
} from "./storyboard-utils";

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export interface PanelActions {
  busy: string | null;
  /** Se pueden generar imágenes (storyboard visual activado). */
  canGenerate: boolean;
  approve: (shot: Shot) => void;
  redo: (shot: Shot) => void;
  generate: (shot: Shot) => void;
  editState: (shot: Shot) => void;
  openImage: (shot: Shot) => void;
}

export function StoryboardPanel({
  shot,
  continues,
  showConnector,
  ratio,
  names,
  dialogue,
  findings,
  actions,
}: {
  shot: Shot;
  /** Caso A: continúa la acción del anterior sin corte (sin fotograma propio). */
  continues: boolean;
  /** Pinta la transición con el anterior (no en el primero del episodio). */
  showConnector: boolean;
  ratio: string;
  names: Record<string, string>;
  dialogue: string | null;
  findings: StateChainFinding[];
  actions: PanelActions;
}) {
  const jobs = useStudio((s) => s.jobs);
  const n = shot.order_index + 1;
  const kf = shot.keyframe ?? null;
  const st: ImageStatus = imageStatus(kf, storyboardJobActive(jobs, { shotId: shot.id }));
  const type = shotTypeLabel(shot);
  const cam = cameraLabel(shot.camera_motion);
  const clip = shot.clip_video_url ?? null;
  const review = clip ? lastChecklistReview(shot) : null;
  const allowed = (shot.state?.allowed_changes ?? []).map((c) => humanize(c, names));
  const ends = endChanges(shot.state, names);
  const busyHere = actions.busy?.endsWith(`:${shot.id}`) ?? false;
  const status = continues ? { label: "Continúa", tone: "neutral" as const } : st === "none" ? { label: "Sin fotograma", tone: "neutral" as const } : IMAGE_STATUS[st];

  return (
    <div className="flex min-w-0 flex-col">
      {/* Fotograma (con el clip encima si ya existe) */}
      <div className="relative">
        {showConnector && (
          <span
            title={continues ? "Continúa la acción sin corte: espera al clip anterior" : "Corte"}
            aria-label={continues ? "Continúa del anterior" : "Corte"}
            className={cn(
              "absolute -left-5 top-1/2 z-10 flex size-5 -translate-y-1/2 items-center justify-center rounded-full border bg-background [&_svg]:size-3",
              continues ? "border-primary/50 text-primary" : "border-border text-muted-foreground",
            )}
          >
            {continues ? <ChevronsRight /> : <ChevronRight />}
          </span>
        )}
        <div
          style={{ aspectRatio: ratio }}
          className={cn(
            "relative w-full overflow-hidden rounded-lg border bg-surface-2",
            continues && !clip ? "border-dashed border-border" : st === "note" ? "border-warning/50" : st === "approved" ? "border-success/40" : "border-border",
          )}
        >
          {clip ? (
            <>
              <VideoPreview src={clip} title={`Clip ${n}`} className="absolute inset-0 size-full rounded-none border-0" />
              {kf?.url && (
                <button
                  type="button"
                  onClick={() => actions.openImage(shot)}
                  title="Ver el fotograma del storyboard"
                  aria-label={`Ver el fotograma del clip ${n}`}
                  style={{ aspectRatio: ratio }}
                  className="absolute bottom-2 left-2 z-10 w-[34%] overflow-hidden rounded-md border border-white/30 bg-black shadow-lg outline-none transition hover:border-primary focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
                  <img src={kf.url} alt="" loading="lazy" className="size-full object-cover" />
                </button>
              )}
            </>
          ) : continues ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground">
              <ChevronsRight className="size-5 text-primary/70" />
              Continúa del anterior
              <span className="text-[11px] text-muted-foreground/70">Empieza con el último fotograma del clip {n - 1}</span>
            </div>
          ) : kf?.url ? (
            <button
              type="button"
              onClick={() => actions.openImage(shot)}
              title="Ampliar"
              aria-label={`Ampliar el fotograma del clip ${n}`}
              className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
              <img src={kf.url} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground/80">
              {st === "generating" ? <Loader2 className="size-5 animate-spin text-info" /> : <ImageOff className="size-5" />}
              {st === "generating" ? "Generando el fotograma…" : st === "note" ? "Pendiente de rehacer" : "Sin fotograma"}
            </div>
          )}

          <span className="pointer-events-none absolute left-2 top-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-md bg-background/80 px-1.5 text-xs font-semibold tabular-nums text-foreground backdrop-blur">
            {n}
          </span>
          {(!continues || clip) && (
            <Badge tone={status.tone} className="pointer-events-none absolute right-2 top-2 z-10 bg-background/85 backdrop-blur">
              {st === "generating" && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
              {status.label}
            </Badge>
          )}
          <span className="pointer-events-none absolute bottom-2 right-2 z-10 rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground backdrop-blur">
            {formatSeconds(shot.duration_seconds)}
          </span>
        </div>
      </div>

      {/* Pie de la viñeta */}
      <div className="mt-2 min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground" title={[type?.full, shot.camera_motion].filter(Boolean).join(" · ")}>
          <span className="truncate">{[type?.short ?? "Clip", cam].filter(Boolean).join(" · ")}</span>
        </div>
        <p className={cn("line-clamp-2 text-xs leading-relaxed", dialogue ? "text-foreground/80" : "text-muted-foreground/60")} title={dialogue ?? undefined}>
          {dialogue ? `«${humanize(dialogue, names)}»` : "—"}
        </p>

        {(allowed.length > 0 || ends.length > 0 || findings.length > 0) && (
          <div className="flex flex-wrap gap-1">
            {findings.map((f, i) => (
              <span
                key={`f${i}`}
                title={humanize(f.message, names)}
                className={cn(
                  "line-clamp-3 rounded-md border px-1.5 py-0.5 text-[11px] leading-snug",
                  f.severity === "blocker" ? "border-warning/50 bg-warning/15 text-warning" : "border-warning/30 bg-warning/10 text-warning",
                )}
              >
                ⚠ {capitalize(humanize(f.message.replace(/^Plano \d+:\s*/, ""), names))}
              </span>
            ))}
            {allowed.map((c, i) => (
              <span key={`a${i}`} title={c} className="max-w-full truncate rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                {c}
              </span>
            ))}
            {ends.map((c, i) => (
              <span key={`e${i}`} title={`Al acabar: ${c}`} className="max-w-full truncate rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-[11px] text-info">
                → {c}
              </span>
            ))}
          </div>
        )}

        {kf?.notes && !kf.approved_at && (
          <p className="line-clamp-2 text-[11px] leading-snug text-warning" title={kf.notes}>
            Nota: {kf.notes}
          </p>
        )}

        {review?.checklist && (
          <div className="rounded-md border border-border bg-surface-2/60 px-2 py-1.5">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              Revisión de la toma {review.attempt}
              <span className={cn("ml-auto", review.verdict === "ok" ? "text-success" : review.verdict === "retake" ? "text-danger" : "text-warning")}>
                {review.verdict === "ok" ? "Bien" : review.verdict === "retake" ? "Repetir" : "Con avisos"}
              </span>
            </div>
            <ul className="space-y-0.5">
              {review.checklist.map((c) => (
                <li key={c.check} className="flex items-start gap-1 text-[11px] leading-snug" title={c.note ?? undefined}>
                  {c.ok ? <CheckCircle2 className="mt-px size-3 shrink-0 text-success" /> : <XCircle className="mt-px size-3 shrink-0 text-danger" />}
                  <span className={cn("min-w-0", c.ok ? "text-muted-foreground" : "text-foreground")}>
                    {humanize(c.label, names)}
                    {!c.ok && formatAt(c.at_seconds) && <span className="tabular-nums text-danger"> · {formatAt(c.at_seconds)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Acciones */}
        <div className="flex items-center gap-0.5 pt-0.5">
          {!continues && (st === "pending" || (st === "note" && !!kf?.url)) && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              disabled={busyHere}
              onClick={() => actions.approve(shot)}
              title="Aprobar este fotograma"
            >
              {actions.busy === `approve:${shot.id}` ? <Loader2 className="animate-spin" /> : <Check />} Aprobar
            </Button>
          )}
          {!continues && (st === "none" || st === "note") && (
            <Button
              variant={st === "note" && !kf?.url ? "outline" : "ghost"}
              size="sm"
              className="h-7 px-2 text-[11px]"
              disabled={busyHere || !actions.canGenerate}
              onClick={() => actions.generate(shot)}
              title={actions.canGenerate ? `Generar el fotograma (≈ ${formatUsd(STORYBOARD_IMAGE_USD)}; te enseña el coste exacto antes)` : "Activa el storyboard visual para generar"}
            >
              {actions.busy === `generate:${shot.id}` ? <Loader2 className="animate-spin" /> : <Sparkles />} {kf?.url ? "Rehacer" : "Generar"}
            </Button>
          )}
          <span className="ml-auto flex items-center">
            {!continues && kf?.url && (
              <IconButton size="sm" label="Repetir con una nota" disabled={busyHere || !actions.canGenerate} onClick={() => actions.redo(shot)}>
                <RotateCcw />
              </IconButton>
            )}
            <IconButton size="sm" label="Editar el estado del clip" onClick={() => actions.editState(shot)}>
              <SlidersHorizontal />
            </IconButton>
          </span>
        </div>
      </div>
    </div>
  );
}
