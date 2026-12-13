"use client";
import { useEffect, useState } from "react";
import { Shuffle, Sparkles } from "lucide-react";

/** Elige `n` ideas al azar del banco, sin repetir. */
function pickSuggestions(pool: string[], n: number): string[] {
  return [...pool].sort(() => Math.random() - 0.5).slice(0, n);
}

/** `pool`: ideas de arranque de la skill activa (`skills/micro-series/manifest.json` → `ui.suggestions`). Se muestran 3 al azar; el botón "Otras ideas" las reemplaza. */
export function EmptyState({ onPick, pool }: { onPick: (text: string) => void; pool: string[] }) {
  // Orden determinista en el primer render (SSR y cliente deben coincidir); el azar solo entra
  // tras montar, para no provocar un hydration mismatch con Math.random().
  const [suggestions, setSuggestions] = useState<string[]>(() => pool.slice(0, 3));
  useEffect(() => setSuggestions(pickSuggestions(pool, 3)), [pool]);

  return (
    <div className="mt-6 text-center">
      <Sparkles className="mx-auto mb-3 size-7 text-primary" />
      <p className="text-sm text-muted-foreground">
        Cuéntame qué historia quieres crear. Yo escribo el guion, los personajes y ramifico la trama.
      </p>
      <div className="mt-5 flex flex-col gap-2">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="rounded-lg border border-border bg-card/50 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            {s}
          </button>
        ))}
        {pool.length > 3 && (
          <button
            onClick={() => setSuggestions(pickSuggestions(pool, 3))}
            className="mt-1 flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            <Shuffle className="size-3.5" /> Otras ideas
          </button>
        )}
      </div>
    </div>
  );
}
