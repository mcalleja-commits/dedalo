"use client";
import { AlertTriangle, Loader2 } from "lucide-react";
import { NoImage, RemoteImage } from "../cast/shared";

/**
 * Tarjeta visual de un elemento del «Mundo» (localización u objeto): imagen grande con su proporción,
 * nombre, una línea de descripción e insignias. Toda la tarjeta abre el panel de detalle.
 */
export function ElementCard({
  name,
  line,
  image,
  ratio,
  icon,
  badges,
  busy,
  failed,
  onOpen,
}: {
  name: string;
  line?: string | null;
  image?: string | null;
  ratio: string;
  icon: React.ReactNode;
  badges?: React.ReactNode;
  busy?: boolean;
  failed?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Abrir la ficha de ${name}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card/60 text-left transition hover:border-primary/40 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative w-full overflow-hidden bg-surface-2" style={{ aspectRatio: ratio }}>
        {image ? (
          <RemoteImage key={image} src={image} alt={name} icon={icon} className="transition duration-500 group-hover:scale-[1.03]" />
        ) : (
          <NoImage icon={icon} />
        )}
        {badges && <div className="absolute left-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap gap-1">{badges}</div>}
        {busy && (
          <div className="absolute inset-x-2 bottom-2 flex h-8 items-center gap-2 rounded-lg bg-black/65 px-2.5 text-xs font-medium text-white backdrop-blur">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
            <span className="truncate">Generando imagen…</span>
          </div>
        )}
        {!busy && failed && (
          <div className="absolute inset-x-2 bottom-2 flex h-8 items-center gap-2 rounded-lg border border-danger/30 bg-background/90 px-2.5 text-xs text-danger backdrop-blur">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="truncate">Ha fallado · ábrelo para reintentar</span>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="truncate text-sm font-semibold text-foreground" title={name}>{name}</div>
        <div className="line-clamp-1 text-xs text-muted-foreground" title={line ?? undefined}>{line || "Sin descripción todavía"}</div>
      </div>
    </button>
  );
}

/** Etiqueta legible sobre una imagen. */
export function ImageChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-5 max-w-full items-center truncate rounded-full border border-white/10 bg-black/55 px-2 text-[11px] font-medium leading-none text-white backdrop-blur">
      {children}
    </span>
  );
}
