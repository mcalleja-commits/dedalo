"use client";
import { useEffect } from "react";
import { useStudio } from "@/lib/store";
import { NodeEditor } from "./NodeEditor";
import { X } from "lucide-react";
import { episodeLabel, seasonLabel } from "@/lib/seasons";

/**
 * Vista ampliada (modal) de un nodo: el mismo NodeEditor pero a pantalla casi completa,
 * con los planos en rejilla. Se abre desde el botón "Expandir" del inspector.
 * Se cierra con la X, la tecla Esc o pulsando el fondo.
 */
export function NodeModal() {
  const graph = useStudio((s) => s.graph);
  const selectedNodeId = useStudio((s) => s.selectedNodeId);
  const open = useStudio((s) => s.nodeModalOpen);
  const setNodeModal = useStudio((s) => s.setNodeModal);

  const node = graph?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNodeModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setNodeModal]);

  if (!open || !node) return null;
  const seasons = graph?.seasons ?? [];
  const season = node.season_id ? seasons.find((x) => x.id === node.season_id) : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 backdrop-blur-sm sm:p-8"
      onClick={() => setNodeModal(false)}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wider text-primary">
            {episodeLabel(node, seasons)}{node.is_start ? " · inicio" : node.is_ending ? " · final" : ""}
          </span>
          {season && <span className="shrink-0 text-xs text-muted-foreground">{seasonLabel(season)}</span>}
          <h2 className="truncate font-semibold">{node.title || node.ending_label || "Escena"}</h2>
          <button
            onClick={() => setNodeModal(false)}
            className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-card hover:text-foreground"
            title="Cerrar (Esc)"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NodeEditor node={node} wide />
        </div>
      </div>
    </div>
  );
}
