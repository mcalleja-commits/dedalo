"use client";
import { memo, useState } from "react";
import { ChevronDown, FileText } from "lucide-react";
import { parseAttachedScript } from "@/lib/script-import";
import { cn } from "@/lib/utils";

const BUBBLE = "max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-border bg-surface-2 px-3.5 py-2 text-sm leading-relaxed text-foreground";

/** Mensaje del usuario. Si trae un guion adjunto, se ve como una ficha plegable y no como un muro de texto. */
export const UserBubble = memo(function UserBubble({ text }: { text: string }) {
  const attached = parseAttachedScript(text);
  const [open, setOpen] = useState(false);
  if (!attached) {
    return (
      <div className="flex justify-end">
        <div className={BUBBLE}>{text}</div>
      </div>
    );
  }
  const { note, script } = attached;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="w-full max-w-[88%] overflow-hidden rounded-xl border border-border bg-card">
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FileText className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{script.name}</span>
            <span className="block text-xs tabular-nums text-muted-foreground">
              Guion adjunto · {script.text.length.toLocaleString("es-ES")} caracteres
            </span>
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        {open && (
          <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap border-t border-border px-3 py-2.5 font-sans text-xs leading-relaxed text-foreground/80">
            {script.text}
          </pre>
        )}
      </div>
      {note && <div className={BUBBLE}>{note}</div>}
    </div>
  );
});
