"use client";
import { useStudio } from "@/lib/store";
import { Wrench, User, Bot, Brain } from "lucide-react";

export function HistoryView() {
  const history = useStudio((s) => s.history);

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-6">
      <h1 className="text-xl font-bold">Historial de generación</h1>
      <p className="text-sm text-muted-foreground">Cada turno del Director: lo que le pediste, lo que respondió y las herramientas que ejecutó con sus parámetros (los prompts reales de la generación).</p>

      {history.length === 0 && (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Esta serie no tiene historial registrado todavía. Háblale al Director desde el panel de la izquierda y aquí quedará la traza completa.
        </div>
      )}

      {history.map((t) => (
        <div key={t.id} className="rounded-xl border border-border bg-card/40 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground">
            {t.role === "user" ? <User className="size-3.5" /> : <Bot className="size-3.5 text-primary" />}
            {t.role === "user" ? "Tú" : "Director"}
          </div>
          {t.thinking && (
            <details className="mb-2">
              <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground"><Brain className="size-3.5" /> razonamiento</summary>
              <div className="mt-1 whitespace-pre-wrap rounded-md border border-border bg-background/50 p-2 text-[11px] text-muted-foreground">{t.thinking}</div>
            </details>
          )}
          {t.text && <div className="whitespace-pre-wrap text-sm text-foreground/90">{t.text}</div>}
          {t.tools.map((tool, i) => (
            <div key={i} className="mt-2 rounded-md border border-primary/30 bg-primary/5 p-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-primary"><Wrench className="size-3.5" /> {tool.name}</div>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[11px] text-foreground/80">{JSON.stringify(tool.input, null, 2)}</pre>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
