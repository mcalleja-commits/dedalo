"use client";
/**
 * Reproductor de audio compacto con el estilo del estudio: botón redondo, barra de progreso que se
 * puede pulsar para saltar y tiempo «0:12 / 0:31». Solo suena uno a la vez en toda la página.
 */
import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { clock } from "./labels";

let playing: HTMLAudioElement | null = null;

export function AudioPill({
  src,
  duration: knownDuration,
  label = "Escuchar",
  size = "md",
  className,
}: {
  src: string;
  /** Duración conocida (del asset) mientras el navegador lee la del archivo. */
  duration?: number | null;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState<number | null>(knownDuration ?? null);

  useEffect(() => {
    const a = ref.current;
    return () => {
      if (a && playing === a) playing = null;
    };
  }, []);

  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      if (playing && playing !== a) playing.pause();
      playing = a;
      void a.play();
    } else a.pause();
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = ref.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
    setT(a.currentTime);
  };

  const pct = dur ? Math.min(100, (t / dur) * 100) : 0;

  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDur(e.currentTarget.duration)}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => {
          setOn(false);
          setT(0);
        }}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={on ? "Pausar" : label}
        title={on ? "Pausar" : label}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm shadow-primary/20 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          size === "md" ? "size-9 [&_svg]:size-4" : "size-8 [&_svg]:size-3.5",
        )}
      >
        {on ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
      </button>
      <div
        role="slider"
        aria-label="Posición"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur ?? 0)}
        aria-valuenow={Math.round(t)}
        tabIndex={-1}
        onClick={seek}
        className="group relative flex h-5 min-w-12 flex-1 cursor-pointer items-center"
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/15">
          <div className="h-full rounded-full bg-primary transition-[width] duration-150" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {on || t > 0 ? `${clock(t)} / ${clock(dur)}` : clock(dur)}
      </span>
    </div>
  );
}
