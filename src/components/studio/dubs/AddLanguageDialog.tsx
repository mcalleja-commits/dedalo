"use client";
/**
 * «Añadir idioma»: elige el idioma del doblaje (los que sabe hablar la voz de los personajes, sin el
 * original de la serie ni los ya creados). Al confirmar, el panel llama a `create_dub`, que traduce todas
 * las frases (su coste se confirma en el diálogo de la herramienta).
 */
import { useId, useState } from "react";
import { Check, Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ModalShell } from "../ModalShell";
import { languageName, languageShort } from "./dub-utils";

export function AddLanguageDialog({
  options,
  original,
  lineCount,
  onPick,
  onClose,
}: {
  options: { code: string; name: string }[];
  original: string;
  lineCount: number;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const [code, setCode] = useState<string | null>(null);
  const picked = options.find((o) => o.code === code);

  return (
    <ModalShell onClose={onClose} size="md" labelledBy={titleId} describedBy={descId}>
      <header className="flex shrink-0 items-center gap-3 px-5 pb-3 pt-5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary [&_svg]:size-4">
          <Languages />
        </div>
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          Añadir idioma
        </h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        <p id={descId} className="text-sm leading-relaxed text-muted-foreground">
          Traducimos {lineCount === 1 ? "la frase" : `las ${lineCount} frases`} de la serie, del {languageName(original).toLowerCase()} al idioma que elijas, con el
          contexto de cada escena y de quién habla. Antes de generar las voces podrás revisar y corregir el texto.
        </p>

        {options.length === 0 ? (
          <p className="mt-4 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm text-muted-foreground">Ya has añadido todos los idiomas disponibles.</p>
        ) : (
          <div role="radiogroup" aria-label="Idioma del doblaje" className="mt-4 grid grid-cols-3 gap-2">
            {options.map((o) => {
              const on = o.code === code;
              return (
                <button
                  key={o.code}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setCode(o.code)}
                  onDoubleClick={() => onPick(o.code)}
                  className={cn(
                    "flex h-10 min-w-0 items-center gap-2 rounded-lg border px-2.5 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary/50 bg-primary/10 text-foreground" : "border-border bg-card/60 text-foreground/90 hover:border-primary/30 hover:bg-card",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-5 w-7 shrink-0 items-center justify-center rounded text-[11px] font-semibold tabular-nums leading-none",
                      on ? "bg-primary text-primary-foreground" : "bg-surface-2 text-muted-foreground",
                    )}
                  >
                    {languageShort(o.code)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {on && <Check className="size-4 shrink-0 text-primary" />}
                </button>
              );
            })}
          </div>
        )}

        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Los clips no se vuelven a rodar: cambian las voces, los subtítulos y los rótulos. El vídeo, los efectos y la música son los mismos.
        </p>
      </div>

      <footer className="flex shrink-0 flex-col gap-2 px-5 pb-5 pt-5">
        <Button className="h-9 w-full" disabled={!picked} onClick={() => picked && onPick(picked.code)}>
          <Languages />
          {picked ? `Traducir al ${picked.name.toLowerCase()}` : "Elige un idioma"}
        </Button>
        <Button variant="ghost" className="h-9 w-full text-muted-foreground" onClick={onClose}>
          Cancelar
        </Button>
      </footer>
    </ModalShell>
  );
}
