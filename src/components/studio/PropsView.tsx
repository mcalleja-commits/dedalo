"use client";
import { useState } from "react";
import { useStudio } from "@/lib/store";
import { Plus, Package } from "lucide-react";
import { PropCard } from "./PropCard";
import { AddPropPanel } from "./elements/AddPropPanel";

/**
 * Pestaña "Objetos" (nueva): lista de fichas (`PropCard`) + alta (`AddPropPanel`). Mismas tools que el
 * Director (`create_prop`/`update_prop`/`delete_prop`/`generate_prop_image`/`generate_prop_sheet`).
 */
export function PropsView() {
  const graph = useStudio((s) => s.graph)!;
  const [adding, setAdding] = useState(false);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-bold"><Package className="size-5 text-primary" /> Objetos ({graph.props.length})</h1>
        {!adding && (
          <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary hover:text-primary">
            <Plus className="size-4" /> Añadir objeto
          </button>
        )}
      </div>

      {adding && <AddPropPanel onClose={() => setAdding(false)} />}

      <div className="space-y-4">
        {graph.props.map((p) => <PropCard key={p.id} p={p} />)}
        {graph.props.length === 0 && !adding && (
          <div className="text-sm text-muted-foreground">Sin objetos. Son opcionales: solo los que son pista, salen en varios episodios o en primer plano.</div>
        )}
      </div>
    </div>
  );
}
