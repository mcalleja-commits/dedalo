"use client";
import { useEffect, useState } from "react";
import { Clock, Loader2 } from "lucide-react";

/**
 * Capa sobre una imagen/clip mientras su job está activo, con cronómetro en vivo:
 * - `queued`: «En cola · Xs», contando desde que se encoló (created_at).
 * - en curso: «Procesando · Xs», contando desde que el motor lo lanzó de verdad (started_at).
 * Antes todo era «Procesando» desde created_at: un clip en cola del lote marcaba 5000 s sin haber empezado.
 */
export function ProcessingOverlay({ since, queued = false }: { since?: number; queued?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/70 text-[10px] text-primary">
      {queued ? <Clock className="size-5 text-muted-foreground" /> : <Loader2 className="size-5 animate-spin" />}
      <span className={queued ? "text-muted-foreground" : undefined}>
        {queued ? "En cola" : "Procesando"}
        {secs != null ? ` · ${secs}s` : "…"}
      </span>
    </div>
  );
}
