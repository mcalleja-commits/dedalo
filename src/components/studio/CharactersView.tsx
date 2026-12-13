"use client";
import { useState } from "react";
import { useStudio } from "@/lib/store";
import { Plus, Users } from "lucide-react";
import { CharacterCard } from "./CharacterCard";
import { AddCharacterPanel } from "./elements/AddCharacterPanel";

/**
 * Pestaña "Personajes": lista de fichas (`CharacterCard`) + alta (`AddCharacterPanel`). Todo pasa por
 * las MISMAS tools que el Director (`create_character`/`update_character`/`delete_character`/
 * `generate_character_portrait`/`generate_character_sheet`, vía `useStudio().runTool`).
 */
export function CharactersView() {
  const graph = useStudio((s) => s.graph)!;
  const [adding, setAdding] = useState(false);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-bold"><Users className="size-5 text-primary" /> Personajes ({graph.characters.length})</h1>
        {!adding && (
          <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary hover:text-primary">
            <Plus className="size-4" /> Añadir personaje
          </button>
        )}
      </div>

      {adding && <AddCharacterPanel onClose={() => setAdding(false)} />}

      <div className="space-y-4">
        {graph.characters.map((c) => <CharacterCard key={c.id} c={c} />)}
        {graph.characters.length === 0 && !adding && (
          <div className="text-sm text-muted-foreground">Sin personajes. Añádelos aquí o pídeselos al Director.</div>
        )}
      </div>
    </div>
  );
}
