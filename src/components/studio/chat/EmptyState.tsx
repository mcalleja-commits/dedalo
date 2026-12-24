"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Clapperboard, FileUp, Shuffle } from "lucide-react";
import { ATTACH_SCRIPT_EVENT } from "./Composer";

/** Elige `n` ideas al azar del banco, sin repetir. */
function pickSuggestions(pool: string[], n: number): string[] {
  return [...pool].sort(() => Math.random() - 0.5).slice(0, n);
}

/**
 * Bienvenida del chat vacío. `pool`: ideas de arranque de la skill activa
 * (`skills/micro-series/manifest.json` → `ui.suggestions`); se muestran 3 al azar y «Otras ideas» las
 * cambia. Al pulsar una, se copia en el cuadro de texto para que la ajustes (no se envía sola).
 */
export function EmptyState({ onPick, pool }: { onPick: (text: string) => void; pool: string[] }) {
  // Orden determinista en el primer render (SSR y cliente deben coincidir); el azar solo entra
  // tras montar, para no provocar un hydration mismatch con Math.random().
  const [suggestions, setSuggestions] = useState<string[]>(() => pool.slice(0, 3));
  useEffect(() => {
    const raf = requestAnimationFrame(() => setSuggestions(pickSuggestions(pool, 3)));
    return () => cancelAnimationFrame(raf);
  }, [pool]);

  return (
    <div className="flex flex-col items-center px-1 pt-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Clapperboard className="size-5" />
      </span>
      <h2 className="mt-4 text-base font-semibold">¿Qué historia quieres contar?</h2>
      <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">
        Cuéntame tu idea con tus palabras. Yo escribo el guion, creo a los personajes y te voy preguntando lo importante.
      </p>

      <button
        onClick={() => window.dispatchEvent(new Event(ATTACH_SCRIPT_EVENT))}
        className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FileUp className="size-3.5" /> Ya tengo un guion
      </button>

      {suggestions.length > 0 && (
        <div className="mt-8 w-full text-left">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">O empieza con una idea</span>
            {pool.length > 3 && (
              <button
                onClick={() => setSuggestions(pickSuggestions(pool, 3))}
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Shuffle className="size-3.5" /> Otras ideas
              </button>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                onClick={() => onPick(s)}
                className="group flex items-start gap-2 rounded-lg border border-border bg-card/60 px-3 py-2.5 text-left text-sm leading-snug text-muted-foreground transition-colors hover:border-primary/40 hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">{s}</span>
                <ArrowUpRight className="mt-0.5 size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
