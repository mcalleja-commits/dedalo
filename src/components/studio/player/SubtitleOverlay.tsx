"use client";
/**
 * Subtítulos superpuestos al vídeo (24-12-2026). El vídeo maestro va limpio y los subtítulos son pistas por
 * idioma (`subtitleCues` de `src/lib/i18n/subtitles.ts`): aquí se pintan encima, sincronizados con el
 * `currentTime` del vídeo que se ve. Legibles en 9:16: el tamaño de letra sigue el ancho del vídeo.
 *
 * `getVideo` se consulta en cada fotograma (el reproductor alterna dos `<video>` en el fundido), y solo se
 * vuelve a pintar cuando cambia la frase.
 */
import { useEffect, useMemo, useState } from "react";
import type { Cue } from "@/lib/i18n/subtitles";
import { cn } from "@/lib/utils";

/** Índice de la frase que suena en `t` (o -1). `cues` ordenadas por `from`. */
function cueAt(cues: Cue[], t: number): number {
  for (let i = cues.length - 1; i >= 0; i--) {
    const c = cues[i];
    if (c.from <= t) return t < c.to ? i : -1;
  }
  return -1;
}

const isNarrator = (speaker?: string | null) => (speaker ?? "").replace(/^@/, "").trim().toLowerCase() === "narrador";

export function SubtitleOverlay({
  cues,
  getVideo,
  className,
}: {
  cues: Cue[];
  getVideo: () => HTMLVideoElement | null;
  /** Posición del texto (por defecto, abajo con margen; súbelo si el vídeo lleva controles nativos). */
  className?: string;
}) {
  const sorted = useMemo(() => cues.filter((c) => c.to > c.from && c.text.trim()).sort((a, b) => a.from - b.from), [cues]);
  const [idx, setIdx] = useState(-1);

  useEffect(() => {
    if (!sorted.length) return;
    let raf = 0;
    let last = -2;
    const tick = () => {
      const v = getVideo();
      const i = v ? cueAt(sorted, v.currentTime) : -1;
      if (i !== last) {
        last = i;
        setIdx(i);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sorted, getVideo]);

  const cue = sorted.length ? sorted[idx] : undefined;
  if (!cue) return null;
  return (
    <div aria-live="off" className="pointer-events-none absolute inset-0 z-[5] @container">
      <div className={cn("absolute inset-x-0 bottom-[9%] flex justify-center px-[6%]", className)}>
        <p
          className={cn(
            "max-w-full whitespace-pre-line text-balance rounded-md bg-black/70 px-[0.6em] py-[0.25em] text-center font-medium leading-snug text-white",
            "text-[clamp(12px,4.4cqw,30px)] [box-decoration-break:clone] [-webkit-box-decoration-break:clone]",
            isNarrator(cue.speaker) && "italic",
          )}
        >
          {cue.text}
        </p>
      </div>
    </div>
  );
}
