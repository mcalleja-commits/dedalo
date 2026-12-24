"use client";
import { Flag, Play, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { MediaThumb, type Tone } from "@/components/ui/primitives";
import { formatSeconds } from "@/lib/ui-copy";
import type { EpisodeMeta } from "./episode-meta";

const DOT: Record<Tone, string> = {
  neutral: "bg-white/50",
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/** Píldora legible sobre imagen (fondo oscuro translúcido). */
export function OverlayPill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full bg-black/65 px-2.5 text-[11px] font-medium leading-none text-white ring-1 ring-white/10 backdrop-blur-sm [&_svg]:size-3",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusPill({ status, running }: { status: EpisodeMeta["status"]; running: boolean }) {
  return (
    <OverlayPill>
      <span className={cn("size-1.5 shrink-0 rounded-full", DOT[status.tone], running && "animate-pulse")} />
      {status.label}
    </OverlayPill>
  );
}

/** Hueco del póster cuando el episodio aún no tiene imagen ni vídeo: su número, grande y sobrio. */
export function PosterFallback({ number, compact, backdrop }: { number?: string | null; compact?: boolean; backdrop?: string | null }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-b from-surface-2 to-card">
      {backdrop && (
        // eslint-disable-next-line @next/next/no-img-element -- URL externa del CDN
        <img src={backdrop} alt="" loading="lazy" className="absolute inset-0 size-full object-cover opacity-25 grayscale-[60%]" />
      )}
      {backdrop && <div className="absolute inset-0 bg-gradient-to-b from-background/40 via-background/10 to-background/70" />}
      {number ? (
        <span className={cn("relative font-semibold tabular-nums tracking-tight", backdrop ? "text-foreground/45" : "text-foreground/15", compact ? "text-2xl" : "text-6xl")}>{number}</span>
      ) : (
        <Sparkles className="relative size-5 text-foreground/25" />
      )}
    </div>
  );
}

/**
 * Póster del episodio: fotograma del primer clip (imagen) o, si solo hay vídeo, su primer fotograma
 * sobre la localización atenuada (así nunca queda un hueco negro mientras carga). Sin nada: el número.
 */
export function Poster({ meta, number, compact }: { meta: EpisodeMeta; number?: string | null; compact?: boolean }) {
  if (meta.posterImage) {
    // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
    return <img src={meta.posterImage} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />;
  }
  if (meta.posterVideo) {
    return (
      <>
        {meta.backdrop && (
          // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
          <img src={meta.backdrop} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
        )}
        <video src={`${meta.posterVideo}#t=0.5`} preload="metadata" muted playsInline className="absolute inset-0 size-full object-cover" />
      </>
    );
  }
  return <PosterFallback number={number} backdrop={meta.backdrop} compact={compact} />;
}

/** Tarjeta de episodio con póster vertical (9:16): rejilla de «Episodios» y lista del film interactivo. */
export function EpisodeCard({
  meta,
  name,
  number,
  badge,
  onOpen,
}: {
  meta: EpisodeMeta;
  /** «Episodio 3» (Sencillo) o «T1·E3» (Avanzado). */
  name: string;
  /** Número grande del hueco sin póster. */
  number?: string | null;
  /** Etiqueta extra (Inicio / Final) para el film interactivo. */
  badge?: { label: string; kind: "start" | "ending" } | null;
  onOpen: () => void;
}) {
  const { node } = meta;
  const title = node.title?.trim() || node.ending_label?.trim() || "Sin título";
  const hasMedia = !!(meta.posterVideo || meta.posterImage);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex min-w-0 flex-col gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <MediaThumb
        alt={title}
        className="rounded-xl transition duration-200 group-hover:!border-primary/50 group-hover:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.8)]"
        fallback={<Poster meta={meta} number={number} />}
        overlay={
          <>
            {hasMedia && <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/55" />}
            <div className="absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2">
              <StatusPill status={meta.status} running={meta.running} />
              {badge && (
                <OverlayPill className={badge.kind === "start" ? "text-primary" : "text-foreground"}>
                  {badge.kind === "ending" ? <Flag /> : <Play />}
                  {badge.label}
                </OverlayPill>
              )}
            </div>
            {meta.seconds != null && (
              <div className="absolute bottom-2.5 right-2.5">
                <OverlayPill className="tabular-nums">{formatSeconds(meta.seconds)}</OverlayPill>
              </div>
            )}
            {hasMedia && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition duration-200 group-hover:opacity-100">
                <span className="flex size-12 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur-sm">
                  <Play className="ml-0.5 size-5 fill-current" />
                </span>
              </div>
            )}
          </>
        }
      />
      <div className="min-w-0 px-0.5">
        <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{name}</div>
        <div className="mt-1 truncate text-sm font-semibold text-foreground transition group-hover:text-primary">{title}</div>
        {node.summary ? (
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{node.summary}</p>
        ) : (
          <p className="mt-1 text-xs italic text-muted-foreground/60">Sin resumen todavía</p>
        )}
      </div>
    </button>
  );
}
