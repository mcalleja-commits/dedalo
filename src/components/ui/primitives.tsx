"use client";
/**
 * Piezas base de la interfaz de Dedalo. Úsalas en vez de repetir clases a mano: así todo el
 * estudio tiene los mismos tamaños, radios, colores y estados. Ver docs/ui/design-system.md.
 */
import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAdvanced } from "@/lib/ui-mode";

// ───────────────────────── Sencillo / Avanzado ─────────────────────────

/** Muestra su contenido solo en modo Avanzado (detalle técnico). */
export function Advanced({ children }: { children: React.ReactNode }) {
  return useAdvanced() ? <>{children}</> : null;
}

/** Muestra su contenido solo en modo Sencillo. */
export function SimpleOnly({ children }: { children: React.ReactNode }) {
  return useAdvanced() ? null : <>{children}</>;
}

// ───────────────────────── Superficies ─────────────────────────

/** Tarjeta: superficie con borde y radio estándar. `interactive` añade hover/foco. */
export function Card({
  className,
  interactive,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card/60",
        interactive && "cursor-pointer transition hover:border-primary/40 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      {...props}
    />
  );
}

/** Cabecera de sección: título (con icono opcional), descripción y acciones a la derecha. */
export function SectionHeader({
  icon,
  title,
  description,
  actions,
  className,
  size = "md",
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "flex items-center gap-2 font-semibold text-foreground",
            size === "lg" && "text-xl",
            size === "md" && "text-base",
            size === "sm" && "text-[11px] uppercase tracking-[0.14em] text-muted-foreground",
          )}
        >
          {icon && <span className={cn("shrink-0 text-primary [&_svg]:size-4", size === "lg" && "[&_svg]:size-5")}>{icon}</span>}
          <span className="truncate">{title}</span>
        </div>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

// ───────────────────────── Etiquetas y estados ─────────────────────────

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger" | "info";

const TONE: Record<Tone, string> = {
  neutral: "border-border bg-muted/40 text-muted-foreground",
  primary: "border-primary/30 bg-primary/10 text-primary",
  success: "border-success/30 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-danger/30 bg-danger/10 text-danger",
  info: "border-info/30 bg-info/10 text-info",
};

/** Etiqueta pequeña (estado, formato, duración…). */
export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-medium leading-none [&_svg]:size-3",
        TONE[tone],
        className,
      )}
      {...props}
    />
  );
}

/** Punto de estado con etiqueta. `pulse` para trabajos en curso. */
export function StatusDot({ tone = "neutral", pulse, label, className }: { tone?: Tone; pulse?: boolean; label?: React.ReactNode; className?: string }) {
  const dot: Record<Tone, string> = {
    neutral: "bg-muted-foreground/60",
    primary: "bg-primary",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    info: "bg-info",
  };
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <span className={cn("size-2 shrink-0 rounded-full", dot[tone], pulse && "animate-pulse")} />
      {label}
    </span>
  );
}

// ───────────────────────── Navegación ─────────────────────────

/** Pestañas segmentadas (dentro de una página: Guion · Clips · Montaje). */
export function Segmented<T extends string>({
  value,
  onChange,
  items,
  className,
  size = "md",
}: {
  value: T;
  onChange: (v: T) => void;
  items: { id: T; label: React.ReactNode; icon?: React.ReactNode; count?: number; disabled?: boolean }[];
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="tablist" className={cn("inline-flex items-center gap-1 rounded-lg border border-border bg-background/60 p-1", className)}>
      {items.map((it) => {
        const active = it.id === value;
        return (
          <button
            key={it.id}
            role="tab"
            aria-selected={active}
            disabled={it.disabled}
            onClick={() => onChange(it.id)}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md font-medium transition disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4",
              size === "md" ? "h-8 px-3 text-sm" : "h-7 px-2.5 text-xs",
              active ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {it.icon}
            {it.label}
            {typeof it.count === "number" && (
              <span className={cn("rounded-full px-1.5 text-[11px] leading-4", active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>{it.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Botón de icono cuadrado con tooltip nativo (`label` es obligatorio: accesibilidad). */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: "default" | "danger"; size?: "sm" | "md" }
>(({ label, tone = "default", size = "md", className, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    title={label}
    aria-label={label}
    className={cn(
      "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40",
      size === "md" ? "size-8 [&_svg]:size-4" : "size-7 [&_svg]:size-3.5",
      tone === "danger" ? "hover:bg-danger/10 hover:text-danger" : "hover:bg-accent hover:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
  </button>
));
IconButton.displayName = "IconButton";

// ───────────────────────── Vacíos y medios ─────────────────────────

/** Estado vacío: icono, título, explicación y una acción (normalmente «Pídeselo al Director»). */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-10 text-center", className)}>
      {icon && <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted/60 text-muted-foreground [&_svg]:size-5">{icon}</div>}
      <div className="text-sm font-semibold text-foreground">{title}</div>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * Miniatura de imagen o vídeo con proporción fija (por defecto 9:16) y un hueco elegante cuando no
 * hay medio. Para vídeo muestra el primer fotograma (`preload="metadata"`), sin reproducir.
 */
export function MediaThumb({
  src,
  video,
  poster,
  alt = "",
  ratio = "9/16",
  fallback,
  className,
  overlay,
  onClick,
}: {
  src?: string | null;
  video?: string | null;
  poster?: string | null;
  alt?: string;
  ratio?: string;
  fallback?: React.ReactNode;
  className?: string;
  overlay?: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      style={{ aspectRatio: ratio }}
      className={cn("relative w-full overflow-hidden rounded-lg border border-border bg-surface-2", onClick && "cursor-pointer", className)}
    >
      {video ? (
        <video src={`${video}#t=0.1`} poster={poster ?? undefined} preload="metadata" muted playsInline className="absolute inset-0 size-full object-cover" />
      ) : src ? (
        // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
        <img src={src} alt={alt} loading="lazy" className="absolute inset-0 size-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs text-muted-foreground/70">{fallback}</div>
      )}
      {overlay}
    </div>
  );
}

// ───────────────────────── Panel lateral ─────────────────────────

/** Panel lateral deslizante (edición de una ficha). Esc o el fondo lo cierran. */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
}) {
  React.useEffect(() => {
    if (!open) return;
    // Esc cierra el panel salvo que haya algo encima (visor de imágenes, diálogo): ese se cierra primero.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-overlay-top]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        style={{ width }}
        className="flex h-full max-w-[100vw] flex-col border-l border-border bg-background shadow-2xl animate-in slide-in-from-right duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-semibold">{title}</div>
            {subtitle && <div className="mt-0.5 truncate text-sm text-muted-foreground">{subtitle}</div>}
          </div>
          <IconButton label="Cerrar" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="shrink-0 border-t border-border px-5 py-3">{footer}</footer>}
      </aside>
    </div>
  );
}
