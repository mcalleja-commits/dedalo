"use client";
import { useEffect, useState } from "react";
import { Clapperboard, Film } from "lucide-react";
import { useStudio } from "@/lib/store";
import type { SkillUi } from "@/lib/skills/loader";
import { MessageList } from "./chat/MessageList";
import { Composer } from "./chat/Composer";

/** Si por lo que sea la página no pudo leer el manifest de la skill, no se queda sin chip ni placeholder. */
const DEFAULT_SKILL_UI: SkillUi = {
  label: "Micro-serie",
  placeholder: "Cuéntame la idea de tu serie o pega un guion, aunque esté a medias…",
  suggestions: [],
};

export function ChatPanel({ skillUi }: { skillUi?: SkillUi }) {
  const chat = useStudio((s) => s.chat);
  const streaming = useStudio((s) => s.streaming);
  const send = useStudio((s) => s.send);
  const [modelLabel, setModelLabel] = useState("Claude");
  const ui = skillUi ?? DEFAULT_SKILL_UI;

  // Etiqueta del modelo REAL del Director (no un texto fijo): la da /api/director/model.
  useEffect(() => {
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
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Clapperboard className="size-4 text-primary" />
        <span className="text-sm font-semibold">Director</span>

        {/* Chip de skill */}
        <div className="ml-2 flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          <Film className="size-3" />
          <span>{ui.label}</span>
        </div>

        <span className="ml-auto text-[11px] text-muted-foreground" title="Modelo configurado en DEDALO_LLM_MODEL">
          {modelLabel}
        </span>
      </div>

      <MessageList chat={chat} onSuggestion={(s) => void send(s)} suggestions={ui.suggestions} />

      <Composer placeholder={streaming ? "El Director está trabajando…" : ui.placeholder} />
    </div>
  );
}
