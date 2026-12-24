"use client";
import { useEffect, useState } from "react";
import { Clock, Loader2 } from "lucide-react";
import { formatSeconds } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";

/**
 * Capa sobre una imagen/clip mientras su trabajo está en marcha, con cronómetro en vivo:
 * - `queued`: «En cola · 12 s», contando desde que se encoló (created_at).
 * - en curso: «Generando · 1:05», contando desde que el motor lo lanzó de verdad (started_at).
 * Antes todo contaba desde created_at: un clip en cola del lote marcaba 5000 s sin haber empezado.
 */
export function ProcessingOverlay({ since, queued = false }: { since?: number; queued?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/75 p-2 text-center backdrop-blur-[2px]"
    >
      <span
        className={cn(
          "flex size-9 items-center justify-center rounded-full border [&_svg]:size-4",
          queued ? "border-border bg-surface-2 text-muted-foreground" : "border-primary/30 bg-primary/10 text-primary",
        )}
      >
        {queued ? <Clock /> : <Loader2 className="animate-spin" />}
      </span>
      <span className={cn("text-[11px] font-medium leading-tight tabular-nums", queued ? "text-muted-foreground" : "text-foreground")}>
        {queued ? "En cola" : "Generando"}
        {secs != null ? ` · ${formatSeconds(secs)}` : "…"}
      </span>
    </div>
  );
}
