"use client";
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAdvanced } from "@/lib/ui-mode";
import { FailedOverlay, GenerateButton, GeneratingOverlay, NoImage, RemoteImage } from "../cast/shared";
import type { ElementSlotState } from "./elementJobs";

/**
 * Una imagen de un elemento (retrato/imagen principal, hoja, hoja de un vestuario) en la galería del
 * panel de detalle: imagen con su proporción real (se amplía en el Lightbox), estado del trabajo
 * («Generando imagen · 12 s», «Ha fallado · Reintentar»), título y el botón de generar/regenerar con
 * su coste (la confirmación la pide `runTool`). La reutilizan Reparto y Mundo.
 */
export function ElementImageSlot({
  title,
  hint,
  imageUrl,
  ratio = "16/9",
  state,
  disabled,
  disabledReason,
  generateLabel,
  onGenerate,
  onOpen,
  icon,
  layout = "inline",
  className,
}: {
  title: string;
  hint?: string;
  imageUrl?: string | null;
  ratio?: string;
  state: ElementSlotState;
  disabled?: boolean;
  disabledReason?: string;
  generateLabel?: string;
  onGenerate: () => void;
  onOpen?: () => void;
  icon?: React.ReactNode;
  /** «inline»: botón a la derecha del título (si cabe); «stack»: siempre debajo (para alinear parejas de distinto ancho). */
  layout?: "inline" | "stack";
  className?: string;
}) {
  const advanced = useAdvanced();
  const busy = state.since != null;
  const canOpen = !!imageUrl && !!onOpen;
  const note = disabled && !busy && !imageUrl ? disabledReason : hint;
  return (
    <figure className={cn("min-w-0", className)}>
      <div
        role={canOpen ? "button" : undefined}
        tabIndex={canOpen ? 0 : undefined}
        aria-label={canOpen ? `Ver ${title} en grande` : undefined}
        onClick={canOpen ? onOpen : undefined}
        onKeyDown={canOpen ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen!()) : undefined}
        style={{ aspectRatio: ratio }}
        className={cn(
          "group relative w-full overflow-hidden rounded-lg border border-border bg-surface-2 transition",
          canOpen && "cursor-zoom-in hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        {imageUrl ? <RemoteImage key={imageUrl} src={imageUrl} alt={title} width={1080} icon={icon} /> : <NoImage icon={icon} />}
        {canOpen && !busy && (
          <span className="pointer-events-none absolute right-2 top-2 flex size-7 items-center justify-center rounded-md bg-black/55 text-white opacity-0 backdrop-blur transition group-hover:opacity-100 [&_svg]:size-3.5">
            <Maximize2 />
          </span>
        )}
        {busy && <GeneratingOverlay since={state.since} queued={state.queued} />}
        {!busy && state.failed && <FailedOverlay onRetry={disabled ? undefined : onGenerate} />}
      </div>
      <figcaption className={cn("mt-2.5 flex gap-x-3 gap-y-2", layout === "stack" ? "flex-col items-start" : "flex-wrap items-center")}>
        <div className={cn("min-w-0", layout === "inline" && "min-w-[7rem] flex-1", layout === "stack" && "w-full")}>
          <div className="truncate text-sm font-medium text-foreground" title={title}>{title}</div>
          {note && <div className="truncate text-xs text-muted-foreground" title={note}>{note}</div>}
          {advanced && !busy && state.lastSecs != null && imageUrl && (
            <div className="text-xs tabular-nums text-muted-foreground">Generada en {state.lastSecs} s</div>
          )}
        </div>
        <GenerateButton
          hasImage={!!imageUrl}
          busy={busy}
          disabled={disabled}
          disabledReason={disabledReason}
          generateLabel={generateLabel}
          onClick={onGenerate}
        />
      </figcaption>
    </figure>
  );
}
