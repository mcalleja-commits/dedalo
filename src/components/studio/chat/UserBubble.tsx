"use client";
import { memo, useState } from "react";
import { ChevronDown, ChevronRight, FileText } from "lucide-react";
import { parseAttachedScript } from "@/lib/script-import";

/** Mensaje del usuario. Si trae un guion adjunto, se ve como una ficha plegable y no como un muro de texto. */
export const UserBubble = memo(function UserBubble({ text }: { text: string }) {
  const attached = parseAttachedScript(text);
  const [open, setOpen] = useState(false);
  if (!attached) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-primary px-3.5 py-2 text-[13.5px] text-primary-foreground">
          {text}
        </div>
      </div>
    );
  }
  const { note, script } = attached;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="w-full max-w-[85%] rounded-xl border border-primary/30 bg-primary/5 text-[12px]">
        <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
          <FileText className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{script.name}</span>
            <span className="text-[10.5px] text-muted-foreground">
              Guion adjunto · {script.text.length.toLocaleString("es-ES")} caracteres
            </span>
          </span>
          {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        </button>
        {open && (
          <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap border-t border-primary/20 px-3 py-2 font-sans text-[11.5px] text-foreground/80">
            {script.text}
          </pre>
        )}
      </div>
      {note && (
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-primary px-3.5 py-2 text-[13.5px] text-primary-foreground">
          {note}
        </div>
      )}
    </div>
  );
});
