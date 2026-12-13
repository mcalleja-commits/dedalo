"use client";
import { Bell, CircleAlert } from "lucide-react";
import { useStudio, type ChatLine } from "@/lib/store";

/**
 * Línea de rol "system": error inline con "Reintentar" (`ok:false`), o aviso discreto (`ok:true` o
 * ausente) — p. ej. "Aviso automático" (turno oculto de un lote terminado) o "El Director se
 * interrumpió…" (servidor reiniciado a media tarea, ver `api/series/[id]/chat`).
 */
export function ErrorRow({ line }: { line: ChatLine }) {
  const streaming = useStudio((s) => s.streaming);

  if (line.ok !== false) {
    return (
      <div className="flex items-center gap-2 px-1 py-0.5 text-[11px] text-muted-foreground/70">
        <Bell className="size-3 shrink-0" />
        <span>{line.text}</span>
      </div>
    );
  }

  const retry = () => {
    if (streaming || !line.retryText) return;
    void useStudio.getState().send(line.retryText);
  };

  return (
    <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
      <CircleAlert className="size-3.5 shrink-0" />
      <span className="flex-1">{line.text}</span>
      {line.retryText && (
        <button
          onClick={retry}
          disabled={streaming}
          className="shrink-0 rounded-md border border-destructive/40 px-2 py-0.5 text-[11px] font-medium hover:bg-destructive/10 disabled:opacity-50"
        >
          Reintentar
        </button>
      )}
    </div>
  );
}
