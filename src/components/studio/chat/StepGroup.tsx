"use client";
import { useState } from "react";
import { Check, ChevronDown, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAdvanced } from "@/lib/ui-mode";
import type { StepPart } from "@/lib/store";
import { humanizeLabel } from "./labels";

/** Igual que la mayoría de tools (BD/colas): casi siempre <1s, por eso ms en vez de "0.0s". */
function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}

function StepIcon({ status }: { status: StepPart["status"] }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin text-primary" />;
  if (status === "error") return <TriangleAlert className="size-3.5 text-warning" />;
  return <Check className="size-3.5 text-success" />;
}

function StepRow({ step, advanced }: { step: StepPart; advanced: boolean }) {
  const label = advanced ? step.label : humanizeLabel(step.label);
  return (
    <li className="flex items-start gap-2 py-1 text-xs leading-5" title={advanced && step.status === "ok" ? step.detail : undefined}>
      <span className="mt-[3px] shrink-0">
        <StepIcon status={step.status} />
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn("break-words", step.status === "running" ? "text-foreground" : "text-muted-foreground")}>{label}</span>
        {step.status === "error" &&
          (advanced ? (
            step.detail && <div className="mt-0.5 break-words text-[11px] leading-snug text-warning/90">{step.detail}</div>
          ) : (
            <div className="text-[11px] leading-snug text-muted-foreground">No se pudo completar; el Director lo tiene en cuenta.</div>
          ))}
      </div>
      {advanced && step.durationMs != null && step.status !== "running" && (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">{fmtDuration(step.durationMs)}</span>
      )}
    </li>
  );
}

/**
 * Pasos consecutivos (herramientas) de un turno. Terminados se pliegan en una línea «Hecho · N pasos»
 * (se despliega al pulsarla); los que están en curso siempre se ven. Con 1–2 pasos se listan tal cual.
 */
export function StepGroup({ steps }: { steps: StepPart[] }) {
  const advanced = useAdvanced();
  const [expanded, setExpanded] = useState(false);
  const finished = steps.filter((s) => s.status !== "running");
  const running = steps.filter((s) => s.status === "running");
  const errors = finished.filter((s) => s.status === "error").length;

  if (finished.length <= 2) {
    return (
      <ul className="rounded-lg border border-border/70 bg-card/40 px-2.5 py-1">
        {steps.map((s) => (
          <StepRow key={s.id} step={s} advanced={advanced} />
        ))}
      </ul>
    );
  }

  return (
    <div className="rounded-lg border border-border/70 bg-card/40">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={expanded}
      >
        {errors ? <TriangleAlert className="size-3.5 shrink-0 text-warning" /> : <Check className="size-3.5 shrink-0 text-success" />}
        <span className="min-w-0 flex-1 truncate">
          {running.length ? "Trabajando" : "Hecho"} · <span className="tabular-nums">{finished.length}</span> pasos
          {errors ? ` · ${errors === 1 ? "1 con aviso" : `${errors} con aviso`}` : ""}
        </span>
        <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")} />
      </button>
      {(expanded || running.length > 0) && (
        <ul className={cn("px-2.5 pb-1", expanded && "border-t border-border/60 pt-1")}>
          {expanded && finished.map((s) => <StepRow key={s.id} step={s} advanced={advanced} />)}
          {running.map((s) => (
            <StepRow key={s.id} step={s} advanced={advanced} />
          ))}
        </ul>
      )}
    </div>
  );
}
