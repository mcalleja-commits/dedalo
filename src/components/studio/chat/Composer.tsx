"use client";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudio } from "@/lib/store";

const MAX_LINES = 8;

/**
 * El usuario puede escribir mientras el Director trabaja (solo se deshabilita ENVIAR, no el
 * textarea). Mientras hay streaming, el botón de enviar se convierte en "Detener" (cancela el
 * run en servidor y corta el stream del cliente). Enter envía, Shift+Enter salto de línea, Esc
 * detiene si está en marcha. Autocrece hasta ~8 líneas.
 */
export function Composer({ placeholder }: { placeholder: string }) {
  const streaming = useStudio((s) => s.streaming);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight || "20") || 20;
    const max = lineHeight * MAX_LINES;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    // Solo mostramos scroll cuando de verdad se supera el máximo (evita la barra fantasma).
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
    // El placeholder cambia al terminar el streaming y puede ocupar otra altura.
  }, [text, placeholder]);

  const submit = () => {
    const v = text.trim();
    if (!v || useStudio.getState().streaming) return;
    setText("");
    void useStudio.getState().send(v);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && useStudio.getState().streaming) {
      e.preventDefault();
      void useStudio.getState().stop();
    }
  };

  return (
    <div className="border-t border-border p-3">
      <div className="flex items-end gap-2 rounded-xl border border-border bg-card/60 p-2">
        <textarea
          ref={ref}
          id="chat-composer"
          name="chat-composer"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={placeholder}
          aria-label="Mensaje para el Director"
          className="flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        {streaming ? (
          <Button size="icon" variant="outline" onClick={() => void useStudio.getState().stop()} aria-label="Detener">
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button size="icon" onClick={submit} disabled={!text.trim()} aria-label="Enviar">
            <Send className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
