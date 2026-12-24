"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import type { ChatLine } from "@/lib/store";
import { AssistantTurn } from "./AssistantTurn";
import { UserBubble } from "./UserBubble";
import { ErrorRow } from "./ErrorRow";
import { EmptyState } from "./EmptyState";

const NEAR_BOTTOM_PX = 96;

/**
 * Lista de mensajes con autoscroll "stick to bottom": solo sigue pegada al final si el usuario
 * ya estaba cerca de él (si ha subido a leer algo antiguo, no le robamos el scroll). El salto es
 * instantáneo (sin "smooth"), porque en streaming se dispara muchas veces por segundo.
 */
export function MessageList({
  chat,
  onSuggestion,
  suggestions,
}: {
  chat: ChatLine[];
  onSuggestion: (text: string) => void;
  /** Ideas de arranque de la skill activa, para el estado vacío (ver `EmptyState`). */
  suggestions: string[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);

  // Respuesta del usuario a cada turno del asistente (el siguiente mensaje suyo): sirve para marcar
  // en las tarjetas de opciones antiguas qué eligió.
  const answers = useMemo(() => {
    const map = new Map<string, string>();
    let next: string | undefined;
    for (let i = chat.length - 1; i >= 0; i--) {
      const l = chat[i];
      if (l.role === "user") next = l.text;
      else if (l.role === "assistant" && next) map.set(l.id, next);
    }
    return map;
  }, [chat]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStick(dist < NEAR_BOTTOM_PX);
  };

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || !stick) return;
    el.scrollTop = el.scrollHeight;
  });

  const jump = () => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setStick(true);
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={containerRef} onScroll={handleScroll} className="h-full overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-4 py-5">
          {chat.length === 0 && <EmptyState onPick={onSuggestion} pool={suggestions} />}
          {chat.map((l, i) => {
            if (l.role === "user") return <UserBubble key={l.id} text={l.text ?? ""} />;
            if (l.role === "system") return <ErrorRow key={l.id} line={l} />;
            return <AssistantTurn key={l.id} line={l} isLast={i === chat.length - 1} answer={answers.get(l.id)} />;
          })}
        </div>
      </div>
      {!stick && (
        <button
          onClick={jump}
          aria-label="Ir al final de la conversación"
          className="absolute bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-popover px-3 text-xs text-muted-foreground shadow-lg shadow-black/30 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowDown className="size-3.5" /> Ir al final
        </button>
      )}
    </div>
  );
}
