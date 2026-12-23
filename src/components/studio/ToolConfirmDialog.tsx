"use client";
import { useEffect } from "react";
import { useStudio } from "@/lib/store";
import { AlertTriangle, Sparkles } from "lucide-react";
import { Markdown } from "./chat/Markdown";

/**
 * Diálogo de confirmación de una tool con coste/avisos/varias opciones (ver `ToolOutcome` en
 * `src/lib/director/tool-groups/shared.ts` y el flujo en `src/lib/tools-client.ts`). Lo dispara
 * `useStudio().runTool(name, input)` cuando la tool devuelve `needs_confirmation`. Cada botón es una
 * opción de la tool (p. ej. «Validar storyboard y generar»); "Cancelar" siempre está disponible.
 */
export function ToolConfirmDialog() {
  const state = useStudio((s) => s.toolConfirmState);
  const resolve = useStudio((s) => s.resolveToolOptions);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") resolve(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, resolve]);

  if (!state) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => resolve(null)}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-full bg-primary/15 p-2 text-primary">
            <Sparkles className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            {/* El mensaje de la tool viene en markdown (títulos en negrita, listas, tablas de coste). */}
            <div className="text-sm text-foreground/90 [&_p]:mb-2 [&_table]:my-2 [&_td]:whitespace-nowrap [&_ul]:mb-2">
              <Markdown text={state.message} />
            </div>
            {typeof state.cost_usd === "number" && (
              <p className="mt-1 text-sm font-semibold text-primary">Coste estimado: ${state.cost_usd.toFixed(3)}</p>
            )}
            {state.warnings && state.warnings.length > 0 && (
              <div className="mt-2 space-y-1 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
                {state.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5 text-[11px] text-amber-300">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-2">
          {state.options.map((o) => (
            <button
              key={o.id}
              onClick={() => resolve(o.id)}
              className="rounded-lg border border-primary bg-primary/15 px-3 py-2 text-left text-sm font-semibold text-primary transition hover:bg-primary/25"
              title={o.description}
            >
              {o.label}
              {o.description && <span className="mt-0.5 block text-[11px] font-normal text-primary/70">{o.description}</span>}
            </button>
          ))}
          <button
            onClick={() => resolve(null)}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-card hover:text-foreground"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
