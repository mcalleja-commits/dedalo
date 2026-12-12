"use client";
import { useStudio } from "@/lib/store";
import { EditableArea } from "./fields";

/**
 * Pestaña «Guion»: el guion LEGIBLE de la serie — la historia contada de corrido para que
 * quien lo lea sepa de qué va. No lista las escenas (eso ya lo muestra el grafo); aquí vive
 * el relato a nivel de serie (sinopsis). El desglose por escena/plano está en el grafo y en
 * el editor de cada nodo.
 */
export function ScriptView() {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);

  const { title, logline, genre, tone, synopsis } = graph.series;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <h1 className="text-gradient-gold text-2xl font-bold">{title}</h1>
        {logline && <p className="mt-1 text-muted-foreground">{logline}</p>}
        {(genre || tone) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {genre && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-primary">{genre}</span>}
            {tone && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{tone}</span>}
          </div>
        )}
      </header>

      <section className="rounded-xl border border-border bg-card/40 p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Guion de la serie
        </div>
        <EditableArea
          value={synopsis ?? ""}
          onSave={(v) => mutate("series", "update", { data: { synopsis: v } })}
          rows={14}
          className="text-sm leading-relaxed"
          placeholder="Cuenta aquí la historia de corrido: de qué va, quién es quién, el conflicto y hacia dónde va. Puedes escribirlo tú o pedírselo al Director. El desglose por escenas y planos está en el grafo."
        />
      </section>
    </div>
  );
}
