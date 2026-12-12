"use client";
import { useEffect } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { useStudio } from "@/lib/store";

export function Lightbox() {
  const lb = useStudio((s) => s.lightbox);
  const setLightbox = useStudio((s) => s.setLightbox);

  // Conjunto navegable: si hay items, el modal puede recorrerlos con ‹ ›.
  const items = lb?.items ?? (lb ? [{ src: lb.src, caption: lb.caption }] : []);
  const index = Math.min(lb?.index ?? 0, Math.max(0, items.length - 1));
  const current = items[index];
  const multi = items.length > 1;

  const go = (delta: number) => {
    if (!lb || !multi) return;
    const next = (index + delta + items.length) % items.length;
    setLightbox({ ...lb, items, index: next, src: items[next].src, caption: items[next].caption });
  };

  useEffect(() => {
    if (!lb) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lb, index, items.length]);

  if (!lb || !current) return null;

  return (
    <div
      onClick={() => setLightbox(null)}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
    >
      <button onClick={() => setLightbox(null)} className="absolute right-4 top-4 rounded-full border border-white/20 bg-black/40 p-2 text-white/80 transition hover:text-white">
        <X className="size-5" />
      </button>

      {multi && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); go(-1); }}
            aria-label="Anterior"
            className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-black/40 p-3 text-white/80 transition hover:text-white"
          >
            <ChevronLeft className="size-6" />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); go(1); }}
            aria-label="Siguiente"
            className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-black/40 p-3 text-white/80 transition hover:text-white"
          >
            <ChevronRight className="size-6" />
          </button>
        </>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={current.src}
        alt={current.caption ?? ""}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] max-w-[90vw] rounded-xl object-contain shadow-2xl"
      />
      {current.caption && (
        <div className="mt-3 text-sm text-white/80">
          {current.caption}
          {multi && <span className="ml-2 text-white/40">{index + 1}/{items.length}</span>}
        </div>
      )}
      <div className="mt-1 text-[11px] text-white/40">
        {multi ? "‹ › o flechas para navegar · " : ""}clic fuera o Esc para cerrar
      </div>
    </div>
  );
}
