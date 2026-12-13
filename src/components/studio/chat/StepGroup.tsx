"use client";
import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StepPart } from "@/lib/store";

/** Igual que la mayoría de tools (BD/colas): casi siempre <1s, por eso ms en vez de "0.0s". */
function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepIcon({ status }: { status: StepPart["status"] }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />;
  if (status === "error") return <TriangleAlert className="size-3.5 text-destructive" />;
  return <Check className="size-3.5 text-primary" />;
}

function StepRow({ step }: { step: StepPart }) {
  return (
    <div className="flex items-start gap-2 py-1 text-[12.5px]" title={step.status === "ok" ? step.detail : undefined}>
      <span className="mt-0.5 shrink-0">
        <StepIcon status={step.status} />
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn("text-muted-foreground", step.status === "error" && "text-destructive")}>{step.label}</span>
        {step.status === "error" && step.detail && <div className="mt-0.5 text-[11px] text-destructive/80">{step.detail}</div>}
      </div>
      {step.durationMs != null && step.status !== "running" && (
        <span className="shrink-0 text-[10.5px] text-muted-foreground/70">{fmtDuration(step.durationMs)}</span>
      )}
    </div>
  );
}

/**
 * Grupo de pasos consecutivos (herramientas) de un turno. Cuando hay más de ~3 pasos ya
 * terminados, se colapsan en una línea "N pasos" que se expande al pulsarla; un paso en curso
 * siempre se ve, aunque el resto esté colapsado.
 */
export function StepGroup({ steps }: { steps: StepPart[] }) {
  const [expanded, setExpanded] = useState(false);
  const finished = steps.filter((s) => s.status !== "running");
  const running = steps.filter((s) => s.status === "running");

  if (finished.length <= 3) {
    return (
      <div className="my-1 rounded-lg border border-border/50 bg-muted/20 px-2.5">
        {steps.map((s) => (
          <StepRow key={s.id} step={s} />
        ))}
      </div>
    );
  }

  const hasError = finished.some((s) => s.status === "error");

  return (
    <div className="my-1 rounded-lg border border-border/50 bg-muted/20 px-2.5">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-1.5 py-1.5 text-left text-[12px] text-muted-foreground hover:text-foreground"
        aria-expanded={expanded}
      >
        {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {hasError ? <TriangleAlert className="size-3.5 text-destructive" /> : <Check className="size-3.5 text-primary" />}
        <span>
          {finished.length} pasos{hasError ? " (con avisos)" : ""}
        </span>
      </button>
      {expanded && <div className="pb-1">{finished.map((s) => <StepRow key={s.id} step={s} />)}</div>}
      {running.map((s) => (
        <StepRow key={s.id} step={s} />
      ))}
    </div>
  );
}
