"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

/** Campo de texto en línea: guarda al salir del foco o con Enter, solo si cambió. */
export function EditableText({
  value,
  onSave,
  placeholder,
  className = "",
  mono = false,
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  className?: string;
  mono?: boolean;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    if (v !== value) void onSave(v);
  };
  return (
    <input
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setV(value);
      }}
      className={`w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-foreground outline-none transition hover:border-border focus:border-primary focus:bg-background/60 ${mono ? "font-mono" : ""} ${className}`}
    />
  );
}

/** Área de texto que crece: guarda al salir del foco si cambió. */
export function EditableArea({
  value,
  onSave,
  placeholder,
  rows = 4,
  className = "",
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  rows?: number;
  className?: string;
}) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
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
      className={`w-full resize-none rounded-lg border border-border bg-background/50 px-3 py-2 text-sm leading-relaxed text-foreground/90 outline-none transition focus:border-primary ${className}`}
    />
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">{children}</div>;
}

/**
 * Tarjeta de sección con cabecera (icono + título + contador + acción opcional) y un acento
 * de color a la izquierda. Sirve para delimitar visualmente cada parte del detalle de escena.
 */
export function Section({
  icon: Icon,
  title,
  count,
  action,
  summary,
  accent = "border-l-primary",
  iconClass = "text-primary",
  bodyClassName = "p-3",
  collapsible = false,
  defaultCollapsed = false,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  count?: number | string;
  action?: React.ReactNode;
  /** Resumen siempre visible a la derecha de la cabecera (p. ej. un total). Si la sección es
   * plegable, al hacer clic abre/cierra el cuerpo. */
  summary?: React.ReactNode;
  accent?: string;
  iconClass?: string;
  bodyClassName?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(!defaultCollapsed);
  const showBody = !collapsible || open;
  return (
    <section className={`overflow-hidden rounded-xl border border-border border-l-[3px] bg-card/20 shadow-sm ${accent}`}>
      <header
        {...(collapsible
          ? {
              role: "button",
              tabIndex: 0,
              "aria-expanded": open,
              title: open ? "Colapsar" : "Abrir",
              onClick: () => setOpen((o) => !o),
              onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setOpen((o) => !o);
                }
              },
            }
          : {})}
        className={`flex items-center gap-2 bg-card/60 px-3 py-2 ${showBody ? "border-b border-border/60" : ""} ${
          collapsible ? "group/head cursor-pointer select-none transition hover:bg-card/80" : ""
        }`}
      >
        {collapsible && (
          <ChevronDown
            className={`size-3.5 shrink-0 text-muted-foreground transition-transform group-hover/head:text-foreground ${open ? "" : "-rotate-90"}`}
          />
        )}
        <Icon className={`size-4 shrink-0 ${iconClass}`} />
        <span className="text-xs font-semibold uppercase tracking-wider text-foreground/90">{title}</span>
        {count != null && <span className="text-[10px] text-muted-foreground">({count})</span>}
        {summary != null && (
          <span title={collapsible ? (open ? "Ocultar desglose" : "Ver desglose") : undefined} className="ml-auto shrink-0">
            {summary}
          </span>
        )}
        {/* Las acciones (añadir, borrar, expandir…) no pliegan el panel. */}
        {action && (
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} className={`${summary != null ? "" : "ml-auto "}flex items-center gap-2`}>
            {action}
          </div>
        )}
      </header>
      {showBody && <div className={bodyClassName}>{children}</div>}
    </section>
  );
}
