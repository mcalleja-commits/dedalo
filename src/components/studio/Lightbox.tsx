"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";

const NAV_BTN =
  "inline-flex items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/80 backdrop-blur transition hover:bg-black/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Visor de imágenes a pantalla completa. Abre una imagen suelta (`src`/`caption`) o un conjunto
 * navegable (`items` + `index`) que se recorre con ‹ › o las flechas del teclado. Esc o clic fuera lo cierran.
 */
export function Lightbox() {
  const lb = useStudio((s) => s.lightbox);
  const setLightbox = useStudio((s) => s.setLightbox);
  const closeRef = useRef<HTMLButtonElement>(null);

  const items = useMemo(() => lb?.items ?? (lb ? [{ src: lb.src, caption: lb.caption }] : []), [lb]);
  const index = Math.min(lb?.index ?? 0, Math.max(0, items.length - 1));
  const current = items[index];
  const multi = items.length > 1;

  const go = useCallback(
    (delta: number) => {
      if (!lb || items.length < 2) return;
      const next = (index + delta + items.length) % items.length;
      setLightbox({ ...lb, items, index: next, src: items[next].src, caption: items[next].caption });
    },
    [lb, items, index, setLightbox],
  );

  const open = !!lb;
  // Al abrir: foco en «Cerrar»; al cerrar: vuelve a donde estaba (solo al abrir/cerrar, no al pasar de imagen).
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!lb) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lb, go, setLightbox]);

  if (!lb || !current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.caption ?? "Imagen"}
      onClick={() => setLightbox(null)}
      data-overlay-top=""
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/90 px-20 py-14 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <button ref={closeRef} type="button" aria-label="Cerrar" title="Cerrar (Esc)" onClick={() => setLightbox(null)} className={cn(NAV_BTN, "absolute right-4 top-4 size-10 [&_svg]:size-5")}>
        <X />
      </button>

      {multi && (
        <>
          <button
            type="button"
            aria-label="Anterior"
            title="Anterior (←)"
            onClick={(e) => {
              e.stopPropagation();
              go(-1);
            }}
            className={cn(NAV_BTN, "absolute left-4 top-1/2 size-11 -translate-y-1/2 [&_svg]:size-5")}
          >
            <ChevronLeft />
          </button>
          <button
            type="button"
            aria-label="Siguiente"
            title="Siguiente (→)"
            onClick={(e) => {
              e.stopPropagation();
              go(1);
            }}
            className={cn(NAV_BTN, "absolute right-4 top-1/2 size-11 -translate-y-1/2 [&_svg]:size-5")}
          >
            <ChevronRight />
          </button>
        </>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
      <img
        key={current.src}
        src={current.src}
        alt={current.caption ?? ""}
        onClick={(e) => e.stopPropagation()}
        className="min-h-0 max-w-full flex-1 rounded-xl object-contain shadow-2xl animate-in fade-in duration-200"
      />

      <div className="mt-4 flex h-5 max-w-full items-center gap-3 text-sm text-white/80" onClick={(e) => e.stopPropagation()}>
        {current.caption && <span className="truncate">{current.caption}</span>}
        {multi && (
          <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs tabular-nums text-white/70">
            {index + 1} de {items.length}
          </span>
        )}
      </div>
    </div>
  );
}
