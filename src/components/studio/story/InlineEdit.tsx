"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Edición en línea «invisible»: el texto se lee como texto normal y, al pasar el ratón, muestra un
 * borde suave; al hacer clic se edita. Guarda al salir del foco (o con Enter en una línea), solo si
 * cambió; Esc deshace. El margen negativo alinea el texto con lo que tiene encima y debajo.
 */
// `!` en los bordes: la regla global `* { border-color }` de globals.css va fuera de capa y si no ganaría.
const BASE =
  "-mx-2 w-[calc(100%+1rem)] rounded-lg border !border-transparent bg-transparent px-2 text-foreground outline-none transition placeholder:text-muted-foreground/50 hover:!border-border hover:bg-card/40 focus:!border-primary/60 focus:bg-card/60";

export function InlineText({
  value,
  onSave,
  placeholder,
  className,
  label,
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  className?: string;
  /** Nombre accesible del campo. */
  label: string;
}) {
  const [v, setV] = useState(value);
  // Si el valor cambia desde fuera (el Director, otra pestaña), se adopta sin un efecto.
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    setV(value);
  }
  return (
    <input
      value={v}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value.trim() && void onSave(v.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setV(value);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
      className={cn(BASE, "h-9 py-1", className)}
    />
  );
}

export function InlineArea({
  value,
  onSave,
  placeholder,
  className,
  label,
  rows = 1,
}: {
  value: string;
  onSave: (v: string) => unknown;
  placeholder?: string;
  className?: string;
  label: string;
  rows?: number;
}) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    setV(value);
  }
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [v]);
  return (
    <textarea
      ref={ref}
      value={v}
      rows={rows}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value.trim() && void onSave(v.trim())}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setV(value);
          requestAnimationFrame(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
      className={cn(BASE, "block resize-none overflow-hidden py-1.5", className)}
    />
  );
}

/** Etiqueta de campo / sobretítulo del sistema de diseño. */
export function Overline({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground", className)}>{children}</div>;
}
