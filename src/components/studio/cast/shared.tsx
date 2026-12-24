"use client";
/**
 * Piezas comunes de las secciones «Reparto» y «Mundo»: página y cabecera, hueco sin imagen, capa de
 * «Generando…», campos de edición en línea, secciones del panel de detalle, botón de generar con su
 * coste y reproductor de voz. Siguen docs/ui/design-system.md (tokens, escala tipográfica, 11 px mínimo).
 */
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ImageIcon, Loader2, MessageSquare, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { formatUsd } from "@/lib/ui-copy";
import { FRAME_IMAGE_COST_USD } from "@/lib/pricing/vulcano-prices";

/** Coste de una imagen de la biblia (retrato, hoja, imagen de localización u objeto). */
export const ELEMENT_IMAGE_COST_USD = FRAME_IMAGE_COST_USD;

// ───────────────────────── Página ─────────────────────────

/** Contenedor de sección: scroll propio y ancho máximo 1120 px centrado. */
export function StudioPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1120px] px-8 py-8">{children}</div>
    </div>
  );
}

/** Cabecera de página: título, una frase y la acción principal. */
export function PageHeader({
  title,
  description,
  action,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </header>
  );
}

/** Rejilla de tarjetas: columnas automáticas con un ancho mínimo, mismos huecos en todo el estudio. */
export function CardGrid({ min = 180, children }: { min?: number; children: React.ReactNode }) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>
      {children}
    </div>
  );
}

/** Botón «Pídeselo al Director»: deja el texto sugerido en la caja del chat (no lo envía). */
export function AskDirectorButton({ text, children, variant = "outline", compact }: { text: string; children?: React.ReactNode; variant?: "default" | "outline" | "secondary" | "ghost"; compact?: boolean }) {
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  return (
    <Button variant={variant} size="sm" className={compact ? "h-8 px-2.5" : "h-9 px-3 text-sm"} onClick={() => setComposerDraft(text)} title="Escribe la petición en el chat del Director para que la revises y la envíes">
      <MessageSquare />
      {children ?? "Pídeselo al Director"}
    </Button>
  );
}

// ───────────────────────── Imágenes ─────────────────────────

/** Hueco elegante cuando aún no hay imagen: nunca un recuadro roto. */
export function NoImage({ icon, label = "Sin imagen todavía", compact }: { icon?: React.ReactNode; label?: string; compact?: boolean }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-b from-surface-2 to-card text-muted-foreground">
      <div className={cn("flex items-center justify-center rounded-full bg-muted/50 text-muted-foreground/80", compact ? "size-8 [&_svg]:size-4" : "size-11 [&_svg]:size-5")}>
        {icon ?? <ImageIcon />}
      </div>
      {!compact && <span className="text-xs">{label}</span>}
    </div>
  );
}

/**
 * Imagen remota (CDN) que rellena su contenedor: primero la miniatura optimizada de Next
 * (`/_next/image`, los originales pesan 2-3 MB) y, si el host no está permitido (400), la original.
 * Mientras carga se ve un esqueleto; si no carga, el hueco «No se ha podido cargar». Dale `key={src}`
 * desde fuera si la URL puede cambiar.
 */
export function RemoteImage({
  src,
  alt,
  width = 640,
  className,
  icon,
  compact,
}: {
  src: string;
  alt: string;
  /** Hueco de error sin texto (miniaturas pequeñas). */
  compact?: boolean;
  /** Ancho de la miniatura (uno de los tamaños de Next: 384, 640, 750, 828, 1080…). */
  width?: number;
  className?: string;
  icon?: React.ReactNode;
}) {
  const [stage, setStage] = useState<"opt" | "raw" | "broken">("opt");
  const [loaded, setLoaded] = useState(false);
  if (stage === "broken") return <NoImage icon={icon} label="No se ha podido cargar la imagen" compact={compact} />;
  return (
    <>
      {!loaded && <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-surface-2 to-card" />}
      {/* eslint-disable-next-line @next/next/no-img-element -- miniatura de /_next/image o URL remota del CDN */}
      <img
        key={stage}
        src={stage === "opt" ? `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=75` : src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          setStage((s) => (s === "opt" ? "raw" : "broken"));
        }}
        className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300", loaded ? "opacity-100" : "opacity-0", className)}
      />
    </>
  );
}

/** Miniatura pequeña (referencias, ángulos) con hueco y error elegantes; `onClick` la amplía. */
export function Thumb({ src, alt, ratio = "1/1", onClick, icon }: { src: string; alt: string; ratio?: string; onClick?: () => void; icon?: React.ReactNode }) {
  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `Ver ${alt} en grande` : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick()) : undefined}
      style={{ aspectRatio: ratio }}
      className={cn(
        "relative w-full overflow-hidden rounded-lg border border-border bg-surface-2 transition",
        onClick && "cursor-zoom-in hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <RemoteImage key={src} src={src} alt={alt} width={384} icon={icon} compact />
    </div>
  );
}

/** Capa sobre una imagen mientras se genera, con reloj en vivo. */
export function GeneratingOverlay({ since, queued, compact }: { since?: number | null; queued?: boolean; compact?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/75 text-center backdrop-blur-[2px]">
      <Loader2 className={cn("animate-spin text-primary", compact ? "size-4" : "size-5")} />
      <span className="px-2 text-xs font-medium text-foreground">
        {queued ? "Esperando turno" : "Generando imagen"}
        {secs != null && <span className="tabular-nums text-muted-foreground"> · {secs} s</span>}
      </span>
    </div>
  );
}

/** Aviso sobre una imagen cuyo último intento falló. */
export function FailedOverlay({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-lg border border-danger/30 bg-background/90 px-2.5 py-1.5 text-xs text-danger backdrop-blur">
      <AlertTriangle className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Ha fallado</span>
      {onRetry && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onRetry(); }} className="shrink-0 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
          Reintentar
        </button>
      )}
    </div>
  );
}

/** Botón de generar/regenerar una imagen con su coste en el propio botón (la confirmación la pide `runTool`). */
export function GenerateButton({
  hasImage,
  busy,
  disabled,
  disabledReason,
  onClick,
  generateLabel = "Generar",
  className,
}: {
  hasImage: boolean;
  busy?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onClick: () => void;
  generateLabel?: string;
  className?: string;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      disabled={busy || disabled}
      title={disabled ? disabledReason : "Tiene coste: te lo confirmamos antes de generar"}
      className={cn("h-8 gap-1.5 px-2.5", className)}
    >
      {busy ? <Loader2 className="animate-spin" /> : hasImage ? <RefreshCw /> : <Sparkles />}
      {busy ? "Generando…" : hasImage ? "Regenerar" : generateLabel}
      {!busy && <span className="tabular-nums text-muted-foreground">· {formatUsd(ELEMENT_IMAGE_COST_USD)}</span>}
    </Button>
  );
}

// ───────────────────────── Panel de detalle ─────────────────────────

/** Último momento (ms) en que se cerró un Lightbox o un diálogo de confirmación (ver `guardedClose`). */
let overlayClosedAt = 0;
if (typeof window !== "undefined") {
  useStudio.subscribe((s, prev) => {
    const was = !!(prev.lightbox || prev.confirmState || prev.toolConfirmState);
    const is = !!(s.lightbox || s.confirmState || s.toolConfirmState);
    if (was && !is) overlayClosedAt = Date.now();
  });
}

/**
 * Cierre de un `Drawer` que no se dispara si hay encima (o se acaba de cerrar con la misma tecla) un
 * Lightbox o un diálogo de confirmación: la tecla Esc la escuchan todos en `window` y, sin esto, cerrar
 * la imagen ampliada cerraba también la ficha.
 */
export function guardedClose(onClose: () => void): () => void {
  return () => {
    const s = useStudio.getState();
    if (s.lightbox || s.confirmState || s.toolConfirmState || Date.now() - overlayClosedAt < 150) return;
    onClose();
  };
}

/** Bloque del panel de detalle con sobretítulo, descripción opcional y acción a la derecha. */
export function DetailSection({
  title,
  description,
  action,
  children,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-t border-border pt-5 first:border-t-0 first:pt-0", className)}>
      <div className="mb-3 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** Etiqueta de campo (11 px, versalitas). */
export function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
      {children}
    </label>
  );
}

/** Campo con etiqueta y ayuda opcional. */
export function Field({ label, hint, children, className }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <Label>{label}</Label>
      {children}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const inputCls =
  "h-9 w-full rounded-lg border border-input bg-background/60 px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/60 hover:border-border focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40";
export const areaCls =
  "w-full resize-none rounded-lg border border-input bg-background/60 px-3 py-2 text-sm leading-relaxed text-foreground outline-none transition placeholder:text-muted-foreground/60 focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40";

/** Borrador local de un campo que se resincroniza cuando cambia el valor guardado (p. ej. tras recargar). */
function useSyncedDraft(value: string) {
  const [v, setV] = useState(value);
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    setV(value);
  }
  return [v, setV] as const;
}

/** Texto de una línea que guarda al salir del campo o con Enter (solo si cambió); Esc deshace. */
export function InlineInput({
  value,
  onSave,
  placeholder,
  className,
  mono,
  inputMode,
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  className?: string;
  mono?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
}) {
  const [v, setV] = useSyncedDraft(value);
  return (
    <input
      value={v}
      placeholder={placeholder}
      inputMode={inputMode}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && void onSave(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setV(value);
      }}
      className={cn(inputCls, mono && "font-mono text-xs", className)}
    />
  );
}

/** Área de texto que crece con el contenido y guarda al salir del campo (solo si cambió). */
export function InlineArea({
  value,
  onSave,
  placeholder,
  rows = 2,
  className,
  mono,
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  rows?: number;
  className?: string;
  mono?: boolean;
}) {
  const [v, setV] = useSyncedDraft(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }, [v]);
  return (
    <textarea
      ref={ref}
      value={v}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && void onSave(v)}
      className={cn(areaCls, mono && "font-mono text-xs leading-relaxed", className)}
    />
  );
}

/** Selector nativo con el mismo aspecto que los campos. */
export function SelectInput({ value, onChange, options, className }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputCls, "cursor-pointer pr-8", className)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Texto técnico de solo lectura (Avanzado): ids, URLs, prompts que no se editan desde aquí. */
export function ReadOnlyValue({ children, mono = true }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <div className={cn("break-all rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs text-muted-foreground", mono && "font-mono")}>
      {children}
    </div>
  );
}

// ───────────────────────── Audio ─────────────────────────

/** Solo suena un audio a la vez en Reparto: al reproducir uno se pausa el anterior. */
let playingAudio: HTMLAudioElement | null = null;
function claimAudio(a: HTMLAudioElement) {
  if (playingAudio && playingAudio !== a) playingAudio.pause();
  playingAudio = a;
}

function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function useAudio(src: string, preload: "metadata" | "none" = "metadata") {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      claimAudio(a);
      void a.play().catch(() => setError(true));
    } else a.pause();
  };
  const seekTo = (fraction: number) => {
    const a = ref.current;
    if (a && duration) a.currentTime = Math.max(0, Math.min(1, fraction)) * duration;
  };
  const el = (
    <audio
      ref={ref}
      src={src}
      preload={preload}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={() => setPlaying(false)}
      onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      onError={() => setError(true)}
      className="hidden"
    />
  );
  return { el, playing, time, duration, error, toggle, seekTo };
}

/**
 * Botón redondo de escuchar (para las tarjetas): no abre la tarjeta al pulsarlo. Con `preload="none"`:
 * en una rejilla, siete audios cargando metadatos a la vez ocupan las conexiones al CDN y retrasan los
 * retratos; el audio se pide al pulsar.
 */
export function PlayVoiceButton({ src, label, className }: { src: string; label: string; className?: string }) {
  const a = useAudio(src, "none");
  return (
    <>
      {a.el}
      <button
        type="button"
        aria-label={a.playing ? `Pausar ${label}` : `Escuchar ${label}`}
        title={a.error ? "No se puede reproducir la voz" : a.playing ? "Pausar" : "Escuchar su voz"}
        onClick={(e) => {
          e.stopPropagation();
          a.toggle();
        }}
        onKeyDown={(e) => e.stopPropagation()}
        disabled={a.error}
        className={cn(
          "flex size-9 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur transition hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 [&_svg]:size-4",
          a.playing && "bg-primary text-primary-foreground",
          className,
        )}
      >
        {a.playing ? <Pause className="fill-current" /> : <Play className="ml-0.5 fill-current" />}
      </button>
    </>
  );
}

/** Reproductor compacto: botón, barra de progreso (se puede pulsar para saltar) y tiempo. */
export function AudioPlayer({ src, title, subtitle, action, className }: { src: string; title?: React.ReactNode; subtitle?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const a = useAudio(src);
  const pct = a.duration > 0 ? Math.min(100, (a.time / a.duration) * 100) : 0;
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    a.seekTo((e.clientX - r.left) / r.width);
  };
  return (
    <div className={cn("flex items-center gap-3 rounded-lg border border-border bg-card/60 px-3 py-2.5", className)}>
      {a.el}
      <button
        type="button"
        onClick={a.toggle}
        disabled={a.error}
        aria-label={a.playing ? "Pausar" : "Escuchar"}
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 [&_svg]:size-3.5"
      >
        {a.playing ? <Pause className="fill-current" /> : <Play className="ml-0.5 fill-current" />}
      </button>
      <div className="min-w-0 flex-1">
        {(title || subtitle) && (
          <div className="mb-1.5 flex items-baseline gap-2">
            {title && <span className="truncate text-sm font-medium text-foreground">{title}</span>}
            {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
          </div>
        )}
        {a.error ? (
          <div className="text-xs text-muted-foreground">No se puede reproducir este audio.</div>
        ) : (
          <div className="flex items-center gap-2">
            <div role="slider" aria-label="Posición" aria-valuemin={0} aria-valuemax={Math.round(a.duration)} aria-valuenow={Math.round(a.time)} onClick={seek} className="relative h-1.5 flex-1 cursor-pointer rounded-full bg-muted">
              <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {fmtClock(a.time)} / {fmtClock(a.duration)}
            </span>
          </div>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
