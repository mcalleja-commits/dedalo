"use client";
/**
 * Carcasa común de los diálogos del estudio (confirmaciones): fondo oscuro, panel centrado con el
 * tamaño del sistema de diseño, Esc / clic fuera para cerrar, foco atrapado dentro del panel mientras
 * está abierto (Tab y Mayús+Tab dan la vuelta) y vuelta del foco a donde estaba al cerrar.
 * El elemento con `data-autofocus` recibe el foco al abrir (normalmente la acción principal).
 */
import * as React from "react";
import { cn } from "@/lib/utils";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ModalShell({
  onClose,
  children,
  size = "sm",
  labelledBy,
  describedBy,
  className,
}: {
  onClose: () => void;
  children: React.ReactNode;
  /** sm = 400 px (confirmación simple) · md = 480 px (confirmación con detalle). */
  size?: "sm" | "md";
  labelledBy?: string;
  describedBy?: string;
  className?: string;
}) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstEl || !panel.contains(document.activeElement))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (document.activeElement === lastEl || !panel.contains(document.activeElement))) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    // En captura: el diálogo manda sobre otros atajos (Lightbox, paneles) mientras está abierto.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-2xl animate-in zoom-in-95 duration-150",
          size === "sm" ? "max-w-[400px]" : "max-w-[480px]",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
