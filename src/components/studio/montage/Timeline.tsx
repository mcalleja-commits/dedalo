"use client";
/**
 * Línea de tiempo del montaje, estilo editor profesional: regla con tiempos, pista de clips con sus
 * miniaturas, pistas de bloques de color (paleta de `tracks.ts`) y cabezal de reproducción. Pulsar en
 * cualquier punto salta a ese momento del vídeo. Solo lectura: la edición va en los paneles de Avanzado.
 */
import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { clock } from "./labels";
import { TRACKS, type TrackId } from "./tracks";

export interface TimelineBlock {
  id: string;
  from: number;
  to: number;
  label: string;
  /** Tooltip completo (nombre, tramo y, en Avanzado, el detalle técnico). */
  tooltip: string;
  /** Clips: miniatura del plano. */
  thumb?: string | null;
  /** Clips: número del clip en el montaje. */
  num?: number;
  /** Falta su medio (clip sin generar, audio sin crear). */
  missing?: boolean;
  /** Tiene un aviso. */
  flagged?: boolean;
  selected?: boolean;
  /** Solo marca un tramo (no suena aparte: p. ej. la voz original, que va dentro del clip). */
  ghost?: boolean;
  onSelect?: () => void;
}

export interface TimelineLane {
  track: TrackId;
  blocks: TimelineBlock[];
  /** Texto en la pista vacía. */
  emptyText?: string;
  /** Muestra el recuento junto al nombre de la pista. */
  showCount?: boolean;
  /** Aclaración discreta de la pista (icono con tooltip junto a su nombre). */
  note?: string;
}

const GUTTER = "w-32";
const ROW_H = 28;
const ROW_GAP = 2;
const CLIP_H = 52;
/** Solape (s) que se dibuja en la misma fila: un fundido entre dos tramos, no dos pistas. */
const CROSSFADE = 2.5;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Reparte los bloques en filas sin solapes (salvo fundidos cortos). */
function pack(blocks: TimelineBlock[]): TimelineBlock[][] {
  const rows: TimelineBlock[][] = [];
  for (const b of [...blocks].sort((a, c) => a.from - c.from)) {
    const row = rows.find((r) => r[r.length - 1].to - b.from <= CROSSFADE);
    if (row) row.push(b);
    else rows.push([b]);
  }
  return rows.length ? rows : [[]];
}

function tickStep(duration: number, width: number): number {
  const maxTicks = Math.max(2, Math.floor(width / 64));
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 300]) if (duration / s <= maxTicks) return s;
  return 600;
}

export function Timeline({
  lanes,
  duration,
  time,
  onSeek,
  className,
}: {
  lanes: TimelineLane[];
  duration: number;
  /** Posición del cabezal (s); null = sin vídeo que reproducir. */
  time: number | null;
  onSeek?: (t: number) => void;
  className?: string;
}) {
  const [areaRef, width] = useWidth<HTMLDivElement>();
  const total = Math.max(duration, 1);
  const pct = (s: number) => `${(Math.max(0, Math.min(total, s)) / total) * 100}%`;
  const pxOf = (s: number) => (s / total) * width;
  const step = tickStep(total, width || 800);
  const minor = step >= 10 ? step / 5 : step / 2 >= 1 ? step / 2 : step;
  const ticks: number[] = [];
  for (let s = 0; s <= total + 1e-6; s += minor) ticks.push(Math.round(s * 100) / 100);

  const seekAt = (e: React.MouseEvent<HTMLElement>) => {
    if (!onSeek) return;
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(total, ((e.clientX - r.left) / r.width) * total)));
  };
  const seekable = onSeek ? "cursor-pointer" : "";

  return (
    <div className={cn("relative isolate select-none", className)}>
      {/* Regla */}
      <div className="flex">
        <div className={cn(GUTTER, "shrink-0")} />
        <div ref={areaRef} onClick={seekAt} className={cn("relative h-7 min-w-0 flex-1 border-b border-border", seekable)}>
          {ticks.map((s) => {
            const major = Math.abs(s / step - Math.round(s / step)) < 1e-6;
            const p = (s / total) * 100;
            return (
              <div key={s} className="absolute bottom-0" style={{ left: `${p}%` }}>
                <div className={cn("w-px", major ? "h-2.5 bg-muted-foreground/60" : "h-1.5 bg-border")} />
                {major && (
                  <span
                    className={cn(
                      "absolute bottom-3 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground",
                      p < 2 ? "left-2" : p > 97 ? "right-0" : "-translate-x-1/2",
                    )}
                  >
                    {clock(s)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pistas */}
      <div className="space-y-1 pt-2">
        {lanes.map((lane) => {
          const st = TRACKS[lane.track];
          const Icon = st.icon;
          const isClips = lane.track === "clips";
          const rows = isClips ? [lane.blocks] : pack(lane.blocks);
          const h = isClips ? CLIP_H : rows.length * ROW_H + (rows.length - 1) * ROW_GAP;
          return (
            <div key={lane.track} className="flex items-stretch">
              <div className={cn(GUTTER, "flex shrink-0 items-center gap-2 pr-3")}>
                <span className={cn("h-4 w-1 shrink-0 rounded-full", st.dot)} />
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-xs font-medium text-foreground/90" title={st.label}>{st.label}</span>
                {lane.note && (
                  <span title={lane.note} aria-label={lane.note} className="shrink-0 cursor-help text-muted-foreground/70 transition hover:text-foreground">
                    <Info className="size-3.5" />
                  </span>
                )}
                {lane.showCount && <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{lane.blocks.length}</span>}
              </div>
              <div
                onClick={seekAt}
                style={{ height: h }}
                className={cn("relative min-w-0 flex-1 rounded-md bg-background/40 ring-1 ring-inset ring-border/60", seekable)}
              >
                {lane.blocks.length === 0 && lane.emptyText && (
                  <span className="absolute inset-0 flex items-center px-3 text-[11px] text-muted-foreground/70">{lane.emptyText}</span>
                )}
                {rows.map((row, ri) =>
                  row.map((b) => {
                    const wpx = pxOf(b.to - b.from);
                    const style: React.CSSProperties = {
                      left: `calc(${pct(b.from)} + 1px)`,
                      width: `max(calc(${pct(b.to - b.from)} - 2px), 3px)`,
                      top: isClips ? 0 : ri * (ROW_H + ROW_GAP),
                      height: isClips ? CLIP_H : ROW_H,
                    };
                    if (isClips) {
                      return (
                        <div
                          key={b.id}
                          title={b.tooltip}
                          onClick={b.onSelect}
                          style={{
                            ...style,
                            ...(b.thumb && !b.missing
                              ? { backgroundImage: `url("${b.thumb}")`, backgroundSize: "auto 100%", backgroundRepeat: "repeat-x", backgroundPosition: "left center" }
                              : {}),
                          }}
                          className={cn(
                            "absolute overflow-hidden rounded-md border bg-surface-2 transition hover:brightness-110",
                            b.missing ? "border-dashed border-muted-foreground/50" : "border-border",
                            b.flagged && "ring-1 ring-inset ring-warning",
                            b.selected && "ring-2 ring-primary",
                          )}
                        >
                          {b.missing && wpx >= 36 && (
                            <span className="absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">Falta</span>
                          )}
                          {b.num != null && wpx >= 20 && (
                            <span className="absolute bottom-1 left-1 rounded bg-background/80 px-1 text-[11px] font-medium leading-4 tabular-nums text-foreground">
                              {b.num}
                            </span>
                          )}
                          {b.flagged && <span className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-background/80" />}
                        </div>
                      );
                    }
                    return (
                      <div
                        key={b.id}
                        title={b.tooltip}
                        onClick={b.onSelect}
                        style={style}
                        className={cn(
                          "absolute flex items-center overflow-hidden rounded-[5px] border px-1.5 transition hover:brightness-125",
                          st.block,
                          b.ghost && "bg-transparent",
                          b.missing && "border-dashed opacity-60",
                          b.selected && "ring-2 ring-primary",
                          b.onSelect && "cursor-pointer",
                        )}
                      >
                        {wpx >= 40 && <span className="truncate text-[11px] font-medium leading-none">{b.label}</span>}
                      </div>
                    );
                  }),
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Cabezal */}
      {time != null && (
        <div className="pointer-events-none absolute inset-y-0 left-32 right-0">
          <div className="absolute inset-y-0 z-10 -translate-x-1/2" style={{ left: pct(time) }}>
            <div className="mx-auto h-full w-px bg-primary" />
            <div className="absolute left-1/2 top-0 h-3 w-2.5 -translate-x-1/2 rounded-b-[3px] rounded-t-sm bg-primary" />
          </div>
        </div>
      )}
    </div>
  );
}
