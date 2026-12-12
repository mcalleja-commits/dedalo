"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * Capa "Procesando…" con cronómetro en vivo, para mostrar sobre una imagen/clip mientras
 * su job de generación está en cola o en curso. `since` = created_at del job (en ms).
 */
export function ProcessingOverlay({ since }: { since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/70 text-[10px] text-primary">
      <Loader2 className="size-5 animate-spin" />
      <span>Procesando{secs != null ? ` · ${secs}s` : "…"}</span>
    </div>
  );
}
