"use client";
import { useId } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ModalShell } from "./ModalShell";

/**
 * Modal de confirmación reutilizable, controlado por el store (askConfirm).
 * Sustituye a window.confirm(): `const ok = await askConfirm({ message });`.
 * Esc o clic fuera = cancelar; la acción principal tiene el foco al abrir (Intro la confirma).
 */
export function ConfirmDialog() {
  const confirmState = useStudio((s) => s.confirmState);
  const resolveConfirm = useStudio((s) => s.resolveConfirm);
  const titleId = useId();
  const descId = useId();

  if (!confirmState) return null;

  const confirmLabel = confirmState.confirmLabel ?? "Confirmar";
  const danger = confirmState.tone === "danger" || (confirmState.tone == null && /^(borrar|eliminar|quitar)/i.test(confirmLabel));

  return (
    <ModalShell onClose={() => resolveConfirm(false)} labelledBy={titleId} describedBy={descId}>
      <div className="flex items-start gap-3 px-5 pb-2 pt-5">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-4",
            danger ? "bg-danger/10 text-danger" : "bg-primary/10 text-primary",
          )}
        >
          {danger ? <AlertTriangle /> : <HelpCircle />}
        </div>
        <div className="min-w-0 flex-1 pt-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {confirmState.title ?? "¿Seguro?"}
          </h2>
          <p id={descId} className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {confirmState.message}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2 px-5 pb-5 pt-4">
        <Button variant="ghost" className="h-9" onClick={() => resolveConfirm(false)}>
          Cancelar
        </Button>
        <Button
          data-autofocus
          className={cn("h-9", danger && "bg-danger text-destructive-foreground shadow-none hover:bg-danger/90 hover:opacity-100")}
          onClick={() => resolveConfirm(true)}
        >
          {confirmLabel}
        </Button>
      </div>
    </ModalShell>
  );
}
