"use client";
import { useState } from "react";
import { useStudio } from "@/lib/store";
import { Plus, MapPin } from "lucide-react";
import { LocationCard } from "./LocationCard";
import { AddLocationPanel } from "./elements/AddLocationPanel";

/**
 * Pestaña "Localizaciones": lista de fichas (`LocationCard`) + alta (`AddLocationPanel`). Todo pasa
 * por las MISMAS tools que el Director (`create_location`/`update_location`/`delete_location`/
 * `generate_location_image`/`generate_location_sheet`, vía `useStudio().runTool`).
 */
export function LocationsView() {
  const graph = useStudio((s) => s.graph)!;
  const [adding, setAdding] = useState(false);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-bold"><MapPin className="size-5 text-primary" /> Localizaciones ({graph.locations.length})</h1>
        {!adding && (
          <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary hover:text-primary">
            <Plus className="size-4" /> Añadir localización
          </button>
        )}
      </div>

      {adding && <AddLocationPanel onClose={() => setAdding(false)} />}

      <div className="space-y-4">
        {graph.locations.map((l) => <LocationCard key={l.id} l={l} />)}
        {graph.locations.length === 0 && !adding && (
          <div className="text-sm text-muted-foreground">Sin localizaciones. Añádelas aquí o pídeselas al Director.</div>
        )}
      </div>
    </div>
  );
}
