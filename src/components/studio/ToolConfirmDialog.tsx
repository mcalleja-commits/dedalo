"use client";
import { useId } from "react";
import { AlertTriangle, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { formatUsd } from "@/lib/ui-copy";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Markdown } from "./chat/Markdown";
import { ModalShell } from "./ModalShell";

/** Quita del mensaje la línea suelta «Coste estimado: $0.040.»: el coste ya va destacado arriba. */
function stripCostLine(message: string): string {
  return message
    .split("\n")
    .filter((l) => !/^\s*\**coste estimado\**\s*:?\s*\**\s*\$?\s*[\d.,]+\s*\$?\s*\**\.?\s*$/i.test(l))
    .join("\n")
    .trim();
}

/**
 * Diálogo de confirmación de una tool con coste/avisos/varias opciones (ver `ToolOutcome` en
 * `src/lib/director/tool-groups/shared.ts` y el flujo en `src/lib/tools-client.ts`). Lo dispara
 * `useStudio().runTool(name, input)` cuando la tool devuelve `needs_confirmation`. Cada botón es una
 * opción de la tool (p. ej. «Validar storyboard y generar»); «Cancelar» siempre está disponible.
 * El coste va arriba y grande: nadie debería gastar sin verlo.
 */
export function ToolConfirmDialog() {
  const state = useStudio((s) => s.toolConfirmState);
  const resolve = useStudio((s) => s.resolveToolOptions);
  const titleId = useId();
  const descId = useId();

  if (!state) return null;

  const hasCost = typeof state.cost_usd === "number";
  const free = hasCost && state.cost_usd === 0;
  const message = hasCost ? stripCostLine(state.message) : state.message.trim();
  // La primera opción es la acción principal; las que no cambian nada («No») van como secundarias.
  const [primary, ...rest] = state.options;

  return (
    <ModalShell onClose={() => resolve(null)} size="md" labelledBy={titleId} describedBy={descId}>
      <header className="flex shrink-0 items-center gap-3 px-5 pb-4 pt-5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary [&_svg]:size-4">
          <Sparkles />
        </div>
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {hasCost && !free ? "Confirma el gasto" : "Confirma antes de seguir"}
        </h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        {hasCost && (
          <div
            className={cn(
              "flex items-baseline justify-between gap-3 rounded-lg border px-4 py-3",
              free ? "border-border bg-surface-2" : "border-primary/30 bg-primary/10",
            )}
          >
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Coste estimado</span>
            <span className={cn("text-2xl font-semibold tabular-nums tracking-tight", free ? "text-foreground" : "text-primary")}>
              {free ? "Gratis" : formatUsd(state.cost_usd)}
            </span>
          </div>
        )}

        {message && (
          <div
            id={descId}
            className="mt-4 text-sm leading-relaxed text-foreground/90 [&_p]:mb-2 [&_p:last-child]:mb-0 [&_table]:my-2 [&_td]:whitespace-nowrap [&_ul]:mb-2"
          >
            {/* El mensaje de la tool viene en markdown (títulos en negrita, listas, tablas de coste). */}
            <Markdown text={message} />
          </div>
        )}

        {state.warnings && state.warnings.length > 0 && (
          <ul className="mt-4 space-y-1.5 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5">
            {state.warnings.map((w, i) => (
              <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="flex shrink-0 flex-col gap-2 px-5 pb-5 pt-5">
        {primary && (
          <OptionButton option={primary} primary onClick={() => resolve(primary.id)} />
        )}
        {rest.map((o) => (
          <OptionButton key={o.id} option={o} onClick={() => resolve(o.id)} />
        ))}
        <Button variant="ghost" className="h-9 w-full text-muted-foreground" onClick={() => resolve(null)}>
          Cancelar
        </Button>
      </footer>
    </ModalShell>
  );
}

function OptionButton({
  option,
  primary,
  onClick,
}: {
  option: { id: string; label: string; description?: string };
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      data-autofocus={primary ? true : undefined}
      variant={primary ? "default" : "outline"}
      onClick={onClick}
      className={cn("h-auto min-h-9 w-full flex-col items-start gap-0.5 whitespace-normal px-4 py-2 text-left", option.description && "py-2.5")}
    >
      <span className="text-sm font-semibold">{option.label}</span>
      {option.description && (
        <span className={cn("text-xs font-normal", primary ? "text-primary-foreground/75" : "text-muted-foreground")}>{option.description}</span>
      )}
    </Button>
  );
}
