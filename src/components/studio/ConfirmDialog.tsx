"use client";
import { useEffect } from "react";
import { useStudio } from "@/lib/store";
import { AlertTriangle } from "lucide-react";

/**
 * Modal de confirmación reutilizable, controlado por el store (askConfirm).
 * Sustituye a window.confirm(): `const ok = await askConfirm({ message });`.
 * Se cierra con Esc (= cancelar) o pulsando fuera.
 */
export function ConfirmDialog() {
  const confirmState = useStudio((s) => s.confirmState);
  const resolveConfirm = useStudio((s) => s.resolveConfirm);

  useEffect(() => {
    if (!confirmState) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") resolveConfirm(false);
      if (e.key === "Enter") resolveConfirm(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmState, resolveConfirm]);

  if (!confirmState) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={() => resolveConfirm(false)}
    >
      <div
        className="w-full max-w-sm rounded-xl border border-border bg-background p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-full bg-primary/15 p-2 text-primary">
            <AlertTriangle className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            {confirmState.title && <h3 className="font-semibold">{confirmState.title}</h3>}
            <p className="mt-0.5 text-sm text-muted-foreground">{confirmState.message}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={() => resolveConfirm(false)}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-card hover:text-foreground"
          >
            Cancelar
          </button>
          <button
            onClick={() => resolveConfirm(true)}
            className="rounded-lg border border-primary bg-primary/15 px-3 py-1.5 text-sm font-semibold text-primary transition hover:bg-primary/25"
          >
            {confirmState.confirmLabel ?? "Confirmar"}
          </button>
        </div>
      </div>
    </div>
  );
}
