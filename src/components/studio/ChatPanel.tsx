"use client";
import { useEffect, useState } from "react";
import { Clapperboard, Film } from "lucide-react";
import { useStudio } from "@/lib/store";
import type { SkillUi } from "@/lib/skills/loader";
import { useAdvanced } from "@/lib/ui-mode";
import { StatusDot } from "@/components/ui/primitives";
import { MessageList } from "./chat/MessageList";
import { Composer } from "./chat/Composer";

/** Si por lo que sea la página no pudo leer el manifest de la skill, no se queda sin chip ni placeholder. */
const DEFAULT_SKILL_UI: SkillUi = {
  label: "Micro-serie",
  placeholder: "Cuéntame la idea de tu serie o pega un guion, aunque esté a medias…",
  suggestions: [],
};

const STATUS_LABEL = { thinking: "Pensando…", writing: "Escribiendo…", working: "Trabajando…" } as const;

/**
 * Chat del Director. Ocupa todo el ancho que le dé el estudio (la columna la controla la cabecera:
 * 360 px o plegada), así que todo lo de dentro es fluido.
 */
export function ChatPanel({ skillUi }: { skillUi?: SkillUi }) {
  const chat = useStudio((s) => s.chat);
  const streaming = useStudio((s) => s.streaming);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const advanced = useAdvanced();
  const [modelLabel, setModelLabel] = useState<string | null>(null);
  const ui = skillUi ?? DEFAULT_SKILL_UI;

  // Etiqueta del modelo REAL del Director (no un texto fijo): la da /api/director/model. Solo Avanzado.
  useEffect(() => {
    if (!advanced || modelLabel) return;
    let alive = true;
    fetch("/api/director/model")
      .then((r) => r.json())
      .then((d: { label?: string }) => {
        if (alive && d.label) setModelLabel(d.label);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [advanced, modelLabel]);

  // Qué está haciendo ahora mismo: el estado del último turno del asistente que siga vivo.
  const live = streaming ? [...chat].reverse().find((l) => l.role === "assistant" && l.active) : undefined;
  const liveStatus = live?.status ?? (streaming ? "thinking" : undefined);

  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-background/40">
      <header className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-border px-4">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Clapperboard className="size-3.5" />
        </span>
        <div className="flex min-w-0 flex-col justify-center">
          <span className="text-sm font-semibold leading-tight">Director</span>
          <span aria-live="polite" className="leading-tight">
            {liveStatus ? (
              <StatusDot tone="primary" pulse label={STATUS_LABEL[liveStatus]} className="gap-1 text-[11px] [&>span:first-child]:size-1.5" />
            ) : (
              <StatusDot tone="success" label="Listo" className="gap-1 text-[11px] [&>span:first-child]:size-1.5" />
            )}
          </span>
        </div>

        {advanced && (
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <span
              className="inline-flex h-5 min-w-0 items-center gap-1 rounded-full border border-border bg-card px-2 text-[11px] font-medium text-muted-foreground"
              title="Skill activa del Director"
            >
              <Film className="size-3 shrink-0" />
              <span className="truncate">{ui.label}</span>
            </span>
            {modelLabel && (
              <span className="truncate text-[11px] text-muted-foreground" title="Modelo configurado en DEDALO_LLM_MODEL">
                {modelLabel}
              </span>
            )}
          </div>
        )}
      </header>

      <MessageList chat={chat} onSuggestion={(s) => setComposerDraft(s)} suggestions={ui.suggestions} />

      <Composer placeholder={streaming ? "El Director está trabajando…" : chat.length ? "Pídele algo al Director…" : ui.placeholder} />
    </div>
  );
}
