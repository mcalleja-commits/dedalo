"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { ArrowUp, CircleAlert, FileText, Loader2, Paperclip, Square, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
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
 *
 * Texto sugerido (`useStudio().composerDraft`, p. ej. «Siguiente paso» o una idea del estado vacío):
 * se copia en la caja, se enfoca con el cursor al final y se limpia del store. NUNCA se envía solo.
 */
export function Composer({ placeholder }: { placeholder: string }) {
  const streaming = useStudio((s) => s.streaming);
  const [text, setText] = useState("");
  const [script, setScript] = useState<AttachedScript | null>(null);
  const [reading, setReading] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const caretToEnd = useRef(false);

  useEffect(() => {
    const open = () => fileRef.current?.click();
    window.addEventListener(ATTACH_SCRIPT_EVENT, open);
    return () => window.removeEventListener(ATTACH_SCRIPT_EVENT, open);
  }, []);

  // Borrador que llega del resto del estudio: a la caja de texto (sin enviar) y se limpia del store.
  // Se escucha el store (y se mira una vez al montar, por si llegó con el chat plegado).
  useEffect(() => {
    const consume = (d: string | null) => {
      if (typeof d !== "string") return;
      caretToEnd.current = true;
      setText(d);
      useStudio.getState().setComposerDraft(null);
    };
    const raf = requestAnimationFrame(() => consume(useStudio.getState().composerDraft));
    const unsub = useStudio.subscribe((s, prev) => {
      if (s.composerDraft !== prev.composerDraft) consume(s.composerDraft);
    });
    return () => {
      cancelAnimationFrame(raf);
      unsub();
    };
  }, []);

  useLayoutEffect(() => {
    if (!caretToEnd.current) return;
    caretToEnd.current = false;
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
    el.scrollTop = el.scrollHeight;
  }, [text]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setAttachError(null);
    setReading(true);
    try {
      setScript(await readScriptFile(file));
      ref.current?.focus();
    } catch {
      setAttachError(`No he podido leer «${file.name}». Prueba con un .docx, .txt, .md, .fountain o .fdx.`);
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

  const canSend = (!!text.trim() || !!script) && !streaming;

  const submit = () => {
    const v = text.trim();
    if ((!v && !script) || useStudio.getState().streaming) return;
    setText("");
    setScript(null);
    setAttachError(null);
    void useStudio.getState().send(script ? wrapAttachedScript(script, v) : v);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && useStudio.getState().streaming) {
      e.preventDefault();
      void useStudio.getState().stop();
    }
  };

  return (
    <div className="shrink-0 px-3 pb-3 pt-2">
      <div className="@container mx-auto w-full max-w-[760px]">
        {attachError && (
          <div role="alert" className="mb-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-2 text-xs text-foreground">
            <CircleAlert className="mt-px size-3.5 shrink-0 text-danger" />
            <span className="min-w-0 flex-1">{attachError}</span>
            <button onClick={() => setAttachError(null)} aria-label="Cerrar el aviso" className="shrink-0 text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          </div>
        )}
        <div
          className={cn(
            "rounded-xl border border-input bg-card shadow-sm shadow-black/20 transition-colors",
            "focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30",
          )}
        >
          {script && (
            <div className="mx-2 mt-2 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs">
              <FileText className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 truncate font-medium">{script.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{script.text.length.toLocaleString("es-ES")} caracteres</span>
              <button
                onClick={() => setScript(null)}
                className="ml-auto inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Quitar el guion adjunto"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}
          <textarea
            ref={ref}
            id="chat-composer"
            name="chat-composer"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={script ? "Añade una nota (opcional): «adáptalo a 8 episodios»…" : placeholder}
            aria-label="Mensaje para el Director"
            className="block w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-6 outline-none placeholder:text-muted-foreground"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <input ref={fileRef} type="file" accept={SCRIPT_ACCEPT} className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={reading}
              aria-label="Adjuntar guion"
              title="Adjuntar guion (.docx, .txt, .md, .fountain, .fdx)"
              className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {reading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
            </button>
            <span className="ml-1 hidden min-w-0 truncate text-[11px] text-muted-foreground/80 @[300px]:inline">
              {streaming ? "Esc para detener" : "Mayús + Intro para otra línea"}
            </span>
            {streaming ? (
              <button
                type="button"
                onClick={() => void useStudio.getState().stop()}
                aria-label="Detener al Director"
                title="Detener (Esc)"
                className="ml-auto inline-flex size-8 items-center justify-center rounded-lg border border-border bg-surface-2 text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Square className="size-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                aria-label="Enviar"
                title="Enviar (Intro)"
                className="ml-auto inline-flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm shadow-primary/20 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
              >
                <ArrowUp className="size-4" strokeWidth={2.5} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
