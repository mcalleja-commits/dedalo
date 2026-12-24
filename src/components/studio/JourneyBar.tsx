"use client";
import { useMemo } from "react";
import { ArrowRight, Check, ChevronRight, Play, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { computeJourney, EMPTY_JOURNEY, type JourneyState, type JourneyStep, type NextStep } from "@/lib/journey";
import { StatusDot } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * Barra de etapas del estudio (52 px): Historia · Reparto · Mundo · Música · Episodios · Ver, cada una
 * con su estado (hecho / en curso / pendiente, ver `computeJourney` en `src/lib/journey.ts`), y a la
 * derecha el chip «Siguiente paso»: al pulsarlo abre la sección y deja escrito en el chat del Director
 * el mensaje sugerido (no lo envía: el usuario lo revisa y pulsa Enviar).
 */
export function JourneyBar() {
  const graph = useStudio((s) => s.graph);
  const view = useStudio((s) => s.view);
  const setView = useStudio((s) => s.setView);
  const setChatCollapsed = useStudio((s) => s.setChatCollapsed);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);

  const journey = useMemo(() => (graph ? computeJourney(graph) : EMPTY_JOURNEY), [graph]);
  const disabled = !graph;

  const goNext = (next: NextStep) => {
    if (graph) setView(next.view);
    if (next.message) {
      setComposerDraft(next.message);
      setChatCollapsed(false);
    }
  };

  return (
    <div className="@container flex h-[52px] shrink-0 items-center gap-3 border-b border-border px-3">
      <nav aria-label="Etapas de la serie" className="min-w-0 max-w-full grow shrink-0 basis-auto overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ol className="flex w-max items-center gap-1 @[62rem]:gap-0.5">
          {journey.steps.map((step, i) => (
            <li key={step.id} className="flex items-center gap-0.5">
              {i > 0 && <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground/40 @[62rem]:block" aria-hidden />}
              <StepButton step={step} index={i} active={!disabled && view === step.id} disabled={disabled} onClick={() => setView(step.id)} />
            </li>
          ))}
        </ol>
      </nav>

      <NextStepChip next={journey.next} onClick={() => goNext(journey.next)} />
    </div>
  );
}

const STATE_LABEL: Record<JourneyState, string> = { done: "Hecho", in_progress: "En curso", pending: "Pendiente" };

function StepIcon({ state, index }: { state: JourneyState; index: number }) {
  if (state === "done") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
        <Check className="size-3" strokeWidth={3} />
      </span>
    );
  }
  if (state === "in_progress") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-primary">
        <span className="size-2 rounded-full bg-primary" />
      </span>
    );
  }
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-[11px] font-medium tabular-nums leading-none text-muted-foreground">
      {index + 1}
    </span>
  );
}

function StepButton({ step, index, active, disabled, onClick }: { step: JourneyStep; index: number; active: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={active ? "step" : undefined}
      title={`${step.label} · ${STATE_LABEL[step.state]} — ${step.hint}`}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2 text-sm @[62rem]:px-2.5 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
        active
          ? "bg-surface-2 text-foreground ring-1 ring-border"
          : disabled
            ? "text-muted-foreground/70"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <StepIcon state={step.state} index={index} />
      <span>{step.label}</span>
      {step.detail && <span className="text-xs font-normal tabular-nums text-muted-foreground">{step.detail}</span>}
    </button>
  );
}

function NextStepChip({ next, onClick }: { next: NextStep; onClick: () => void }) {
  const watch = !next.busy && !next.message && next.view === "watch";
  return (
    <button
      type="button"
      onClick={onClick}
      title={next.message ? `${next.label}. Te dejo el mensaje escrito en el chat del Director.` : next.label}
      className={cn(
        "group ml-auto inline-flex h-10 min-w-0 max-w-[340px] shrink items-center gap-2.5 rounded-lg border pl-3 pr-3 @[56rem]:pl-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        next.busy ? "border-border bg-card/60 hover:bg-card" : "border-primary/30 bg-primary/10 hover:border-primary/50 hover:bg-primary/15",
      )}
    >
      <span
        className={cn(
          "hidden size-6 shrink-0 items-center justify-center rounded-md @[56rem]:flex [&_svg]:size-3.5",
          next.busy ? "bg-surface-2" : "bg-primary/15 text-primary",
        )}
      >
        {next.busy ? <StatusDot tone="primary" pulse /> : watch ? <Play /> : <Sparkles />}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("text-[11px] font-medium uppercase leading-none tracking-[0.14em]", next.busy ? "text-muted-foreground" : "text-primary")}>
          {next.busy ? "En marcha" : "Siguiente paso"}
        </span>
        <span className="truncate text-sm font-medium leading-tight text-foreground">{next.label}</span>
      </span>
      {!next.busy && <ArrowRight className="hidden size-4 shrink-0 text-primary transition-transform group-hover:translate-x-0.5 @[62rem]:block" />}
    </button>
  );
}
