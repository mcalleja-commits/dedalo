"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Play, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Miniatura de un vídeo (su primer fotograma, sin reproducir) que al pulsarla abre el vídeo en grande
 * con controles. El reproductor va en un portal sobre todo lo demás (también sobre la página del
 * episodio) y Esc cierra solo el vídeo.
 */
export function VideoPreview({
  src,
  title,
  className = "",
  compact = false,
}: {
  src: string;
  title?: string;
  className?: string;
  /** Solo un botón redondo ▶ (sin miniatura del vídeo): para ponerlo encima de otra imagen. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // En captura y sin propagar: si no, la página del episodio (que también escucha Esc) se cerraría a la vez.
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Ver el clip"
          aria-label={title ? `Ver ${title}` : "Ver el clip"}
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-full bg-background/85 text-foreground shadow-sm backdrop-blur outline-none transition hover:bg-background hover:text-primary focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <Play className="size-3.5 translate-x-px fill-current" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Ver el vídeo"
          aria-label={title ? `Ver ${title}` : "Ver el vídeo"}
          className={cn(
            "group relative shrink-0 overflow-hidden rounded-lg border border-border bg-black outline-none transition hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          {/* `#t=0.1` fuerza a mostrar el primer fotograma como miniatura sin cargar el vídeo entero. */}
          <video src={`${src}#t=0.1`} preload="metadata" muted playsInline className="pointer-events-none size-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/30 transition group-hover:bg-black/10">
            <span className="flex size-10 items-center justify-center rounded-full bg-background/80 text-foreground backdrop-blur transition group-hover:scale-105">
              <Play className="size-4 translate-x-px fill-current" />
            </span>
          </span>
        </button>
      )}

      {open &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={title ?? "Vídeo"}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm animate-in fade-in duration-150"
            onClick={() => setOpen(false)}
          >
            <div className="relative flex max-h-full flex-col items-center" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex w-full items-center gap-3">
                {title && <span className="truncate text-sm font-semibold text-foreground">{title}</span>}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="ml-auto inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title="Cerrar (Esc)"
                  aria-label="Cerrar"
                >
                  <X className="size-5" />
                </button>
              </div>
              <video src={src} controls autoPlay playsInline className="max-h-[85vh] max-w-[90vw] rounded-xl border border-border bg-black shadow-2xl" />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
