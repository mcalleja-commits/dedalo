"use client";
import { Bell, CircleAlert, RotateCcw } from "lucide-react";
import { useStudio, type ChatLine } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { stripWarningEmoji } from "./labels";

/**
 * Línea de rol "system": error inline con "Reintentar" (`ok:false`), o aviso discreto (`ok:true` o
 * ausente) — p. ej. "Aviso automático" (turno oculto de un lote terminado) o "El Director se
 * interrumpió…" (servidor reiniciado a media tarea, ver `api/series/[id]/chat`).
 * En Sencillo el error se explica con palabras; el mensaje técnico, solo en Avanzado.
 */
export function ErrorRow({ line }: { line: ChatLine }) {
  const streaming = useStudio((s) => s.streaming);
  const advanced = useAdvanced();
  const text = stripWarningEmoji(line.text);

  if (line.ok !== false) {
    const notice = text === "Aviso automático" ? "Aviso automático: ha terminado un trabajo" : text;
    return (
      <div className="flex items-center gap-3 py-0.5 text-[11px] text-muted-foreground" role="note">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="flex min-w-0 items-center gap-1.5">
          <Bell className="size-3 shrink-0" />
          <span className="truncate">{notice}</span>
        </span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
    );
  }

  const retry = () => {
    if (streaming || !line.retryText) return;
    void useStudio.getState().send(line.retryText);
  };

  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-foreground">El Director no ha podido terminar</div>
        <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
          {line.retryText ? "Vuelve a intentarlo; si sigue fallando, espera un momento." : "Espera un momento y vuelve a escribirle."}
        </p>
        {advanced && text && <p className="mt-1 break-words text-[11px] leading-snug text-danger/90">{text}</p>}
      </div>
      {line.retryText && (
        <button
          onClick={retry}
          disabled={streaming}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-danger/40 px-2.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <RotateCcw className="size-3.5" /> Reintentar
        </button>
      )}
    </div>
  );
}
