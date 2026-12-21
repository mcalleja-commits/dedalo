"use client";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { FileText, Loader2, Paperclip, Send, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudio } from "@/lib/store";
import { readScriptFile, SCRIPT_ACCEPT, wrapAttachedScript, type AttachedScript } from "@/lib/script-import";

/** Evento con el que el estado vacío del chat abre el selector de guion del Composer. */
export const ATTACH_SCRIPT_EVENT = "dedalo:attach-script";

const MAX_LINES = 8;

/**
 * El usuario puede escribir mientras el Director trabaja (solo se deshabilita ENVIAR, no el
 * textarea). Mientras hay streaming, el botón de enviar se convierte en "Detener" (cancela el
 * run en servidor y corta el stream del cliente). Enter envía, Shift+Enter salto de línea, Esc
 * detiene si está en marcha. Autocrece hasta ~8 líneas. El clip adjunta un guion (se lee en el
 * navegador, ver lib/script-import.ts) que se envía entero con la nota que escriba el usuario.
 */
export function Composer({ placeholder }: { placeholder: string }) {
  const streaming = useStudio((s) => s.streaming);
  const [text, setText] = useState("");
  const [script, setScript] = useState<AttachedScript | null>(null);
  const [reading, setReading] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const open = () => fileRef.current?.click();
    window.addEventListener(ATTACH_SCRIPT_EVENT, open);
    return () => window.removeEventListener(ATTACH_SCRIPT_EVENT, open);
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setAttachError(null);
    setReading(true);
    try {
      setScript(await readScriptFile(file));
      ref.current?.focus();
    } catch (e) {
      setAttachError(`No puedo leer «${file.name}»: ${(e as Error).message}.`);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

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
    if ((!v && !script) || useStudio.getState().streaming) return;
    setText("");
    setScript(null);
    setAttachError(null);
    void useStudio.getState().send(script ? wrapAttachedScript(script, v) : v);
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
      {attachError && <div className="mb-2 rounded-md bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">{attachError}</div>}
      {script && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-[11px]">
          <FileText className="size-3.5 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">{script.name}</span>
          <span className="shrink-0 text-muted-foreground">{script.text.length.toLocaleString("es-ES")} caracteres</span>
          <button onClick={() => setScript(null)} className="ml-auto shrink-0 text-muted-foreground hover:text-foreground" aria-label="Quitar el guion adjunto">
            <X className="size-3.5" />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 rounded-xl border border-border bg-card/60 p-2">
        <input ref={fileRef} type="file" accept={SCRIPT_ACCEPT} className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button
          size="icon"
          variant="ghost"
          onClick={() => fileRef.current?.click()}
          disabled={reading}
          aria-label="Adjuntar guion"
          title="Adjuntar guion (.docx, .txt, .md, .fountain, .fdx)"
        >
          {reading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
        </Button>
        <textarea
          ref={ref}
          id="chat-composer"
          name="chat-composer"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={script ? "Añade una nota (opcional): «adáptalo a 8 episodios», «mantén los diálogos»…" : placeholder}
          aria-label="Mensaje para el Director"
          className="flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        {streaming ? (
          <Button size="icon" variant="outline" onClick={() => void useStudio.getState().stop()} aria-label="Detener">
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button size="icon" onClick={submit} disabled={!text.trim() && !script} aria-label="Enviar">
            <Send className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
