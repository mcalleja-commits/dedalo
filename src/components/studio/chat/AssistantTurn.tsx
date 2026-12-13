"use client";
import { memo } from "react";
import { Markdown } from "./Markdown";
import { StepGroup } from "./StepGroup";
import { OptionsCard } from "./OptionsCard";
import { JobsCard } from "./JobsCard";
import type { ChatLine, ChatLivePart, JobsPart, OptionsPart, StepPart } from "@/lib/store";

type Block =
  | { kind: "text"; text: string }
  | { kind: "stepgroup"; steps: StepPart[] }
  | { kind: "options"; part: OptionsPart }
  | { kind: "jobs"; part: JobsPart };

/** Agrupa pasos consecutivos (para el colapso "N pasos"); texto y opciones van cada uno aparte. */
function groupParts(parts: ChatLivePart[]): Block[] {
  const blocks: Block[] = [];
  for (const p of parts) {
    if (p.kind === "step") {
      const last = blocks[blocks.length - 1];
      if (last && last.kind === "stepgroup") last.steps.push(p);
      else blocks.push({ kind: "stepgroup", steps: [p] });
    } else if (p.kind === "options") {
      blocks.push({ kind: "options", part: p });
    } else if (p.kind === "jobs") {
      blocks.push({ kind: "jobs", part: p });
    } else {
      blocks.push({ kind: "text", text: p.text });
    }
  }
  return blocks;
}

/**
 * Turno del asistente: columna de ancho completo (sin burbuja), partes en el mismo orden en que
 * llegaron (texto → paso → texto → opciones…). Memoizado: una línea que no cambia de referencia
 * no se vuelve a renderizar aunque el resto del chat sí lo haga.
 */
function AssistantTurnImpl({ line, isLast }: { line: ChatLine; isLast: boolean }) {
  const parts = line.parts ?? [];
  const blocks = groupParts(parts);
  const showThinking = !!line.active && line.status === "thinking";
  const lastBlock = blocks[blocks.length - 1];
  const showCaret = !!line.active && !line.cancelled && line.status === "writing" && lastBlock?.kind === "text";

  if (blocks.length === 0 && !showThinking && !line.cancelled) return null;

  return (
    <div className="space-y-1" aria-live={line.active ? "polite" : "off"}>
      {blocks.map((b, i) => {
        if (b.kind === "text") {
          return (
            <span key={i} className="block">
              <Markdown text={b.text} />
              {showCaret && i === blocks.length - 1 && <span className="caret" aria-hidden="true" />}
            </span>
          );
        }
        if (b.kind === "stepgroup") return <StepGroup key={i} steps={b.steps} />;
        if (b.kind === "jobs") return <JobsCard key={i} part={b.part} />;
        return <OptionsCard key={i} part={b.part} disabled={!isLast} />;
      })}
      {showThinking && (
        <div className="py-1 text-[12.5px]">
          <span className="shimmer-text">Pensando…</span>
        </div>
      )}
      {line.cancelled && <div className="text-[11px] text-muted-foreground/70">Detenido por el usuario.</div>}
    </div>
  );
}

export const AssistantTurn = memo(AssistantTurnImpl);
