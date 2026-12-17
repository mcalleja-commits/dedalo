"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Play, X } from "lucide-react";

/**
 * Miniatura de un vídeo (su primer fotograma, sin reproducir) que al pulsarla abre el vídeo en un modal
 * con controles. El modal va en un portal sobre todo lo demás (también sobre el modal del nodo) y Esc
 * cierra solo el vídeo.
 */
export function VideoPreview({ src, title, className = "" }: { src: string; title?: string; className?: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // En captura y sin propagar: si no, el modal del nodo (que también escucha Esc) se cerraría a la vez.
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Ver el vídeo"
        className={`group relative shrink-0 overflow-hidden rounded-lg border border-border bg-black ${className}`}
      >
        {/* `#t=0.1` fuerza a mostrar el primer fotograma como miniatura sin cargar el vídeo entero. */}
        <video src={`${src}#t=0.1`} preload="metadata" muted playsInline className="pointer-events-none h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/30 transition group-hover:bg-black/10">
          <span className="rounded-full bg-black/60 p-2 text-white backdrop-blur transition group-hover:scale-110">
            <Play className="size-4 fill-current" />
          </span>
        </span>
      </button>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" onClick={() => setOpen(false)}>
            <div className="relative flex max-h-full flex-col items-center" onClick={(e) => e.stopPropagation()}>
              <div className="mb-2 flex w-full items-center gap-2 text-sm text-white/90">
                {title && <span className="truncate font-semibold">{title}</span>}
                <button onClick={() => setOpen(false)} className="ml-auto rounded-md p-1 text-white/70 hover:bg-white/10 hover:text-white" title="Cerrar (Esc)">
                  <X className="size-5" />
                </button>
              </div>
              <video src={src} controls autoPlay playsInline className="max-h-[85vh] max-w-[90vw] rounded-lg border border-white/10 bg-black" />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
