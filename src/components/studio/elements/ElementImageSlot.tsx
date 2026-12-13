"use client";
import { Sparkles, Loader2, RefreshCw } from "lucide-react";
import { ProcessingOverlay } from "../ProcessingOverlay";

/**
 * Una imagen de un elemento (retrato/imagen maestra, hoja por defecto u hoja de un vestuario) con su
 * botón de generar/regenerar. Lo reutilizan `CharacterCard`/`LocationCard`/`PropCard` para cada ranura
 * de imagen: comparten el mismo aspecto (overlay "Procesando…" mientras el job está activo, deshabilitar
 * con motivo, tiempo real de la última generación).
 */
export function ElementImageSlot({
  label,
  imageUrl,
  aspect = "aspect-square",
  busy,
  since,
  genSecs,
  disabled,
  disabledReason,
  onGenerate,
  onOpen,
}: {
  label: string;
  imageUrl?: string | null;
  aspect?: string;
  busy: boolean;
  since?: number | null;
  genSecs?: number | null;
  disabled?: boolean;
  disabledReason?: string;
  onGenerate: () => void;
  onOpen?: () => void;
}) {
  const isRegenerate = !!imageUrl;
  return (
    <div className="space-y-1">
      <div className={`relative flex ${aspect} items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-background/60`}>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={label}
            onClick={onOpen}
            className={`h-full w-full object-cover transition ${onOpen ? "cursor-zoom-in hover:opacity-90" : ""}`}
          />
        ) : (
          <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin imagen</div>
        )}
        {busy && <ProcessingOverlay since={since ?? undefined} />}
      </div>
      <button
        onClick={onGenerate}
        disabled={busy || disabled}
        title={disabled ? disabledReason : `${isRegenerate ? "Regenera" : "Genera"} ${label.toLowerCase()} (tiene coste)`}
        className="flex w-full items-center justify-center gap-1 rounded-md border border-primary/60 px-1.5 py-1 text-[10px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? <Loader2 className="size-3 animate-spin" /> : isRegenerate ? <RefreshCw className="size-3" /> : <Sparkles className="size-3" />}
        {busy ? "Procesando…" : isRegenerate ? "Regenerar" : label}
      </button>
      {disabled && disabledReason && !busy && <div className="text-center text-[9px] text-amber-400/90">{disabledReason}</div>}
      {!busy && !disabled && genSecs != null && imageUrl && (
        <div className="text-center text-[9px] text-muted-foreground/70">⚡ generada en {genSecs}s</div>
      )}
    </div>
  );
}
