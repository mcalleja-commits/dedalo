"use client";
/** Interruptor (sí/no) con el estilo del sistema de diseño: 36×20 px, dorado cuando está activo. */
import { cn } from "@/lib/utils";

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  busy,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Nombre accesible (obligatorio: el interruptor no lleva texto propio). */
  label: string;
  disabled?: boolean;
  /** Guardando: se ve el estado pedido y no se puede volver a pulsar. */
  busy?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
        checked ? "border-primary bg-primary" : "border-border bg-muted",
        busy && "animate-pulse",
        className,
      )}
    >
      <span
        className={cn(
          "inline-block size-3.5 rounded-full shadow-sm transition-transform",
          checked ? "translate-x-[18px] bg-primary-foreground" : "translate-x-[2px] bg-foreground/70",
        )}
      />
    </button>
  );
}
