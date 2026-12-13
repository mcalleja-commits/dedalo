"use client";
import { useLayoutEffect, useRef, useState } from "react";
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
    <div className="relative flex-1 overflow-hidden">
      <div ref={containerRef} onScroll={handleScroll} className="h-full space-y-3 overflow-y-auto px-4 py-4">
        {chat.length === 0 && <EmptyState onPick={onSuggestion} pool={suggestions} />}
        {chat.map((l, i) => {
          if (l.role === "user") return <UserBubble key={l.id} text={l.text ?? ""} />;
          if (l.role === "system") return <ErrorRow key={l.id} line={l} />;
          return <AssistantTurn key={l.id} line={l} isLast={i === chat.length - 1} />;
        })}
      </div>
      {!stick && (
        <button
          onClick={jump}
          aria-label="Ir a los mensajes nuevos"
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground shadow-md transition-colors hover:text-foreground"
        >
          <ArrowDown className="size-3" /> Nuevos mensajes
        </button>
      )}
    </div>
  );
}
