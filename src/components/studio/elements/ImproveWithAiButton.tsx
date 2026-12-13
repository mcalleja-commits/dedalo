"use client";
import { useState } from "react";
import { Sparkles, Loader2, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { completeElement, type CompleteEntity } from "@/lib/elements-client";

const FIELD_LABELS: Record<string, string> = {
  name: "Nombre", age: "Edad", role: "Rol", personality: "Personalidad", face: "Rostro", hair: "Pelo",
  build: "Complexión", wardrobe: "Vestuario por defecto", distinctive_trait: "Rasgo distintivo",
  voice_description: "Voz", locked_prompt: "Prompt bloqueado", description: "Notas",
  wardrobe_variants: "Vestuarios alternativos", kind: "Tipo", era_state: "Época y estado",
  default_light: "Luz", atmosphere: "Atmósfera", fixed_elements: "Elementos fijos",
  plot_role: "Función en la trama", shape_size: "Forma y tamaño", materials: "Materiales", state: "Estado",
};

function fmtValue(v: unknown): string {
  if (v == null) return "—";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" · ");
  return String(v);
}

/**
 * Botón "Mejorar con IA" de una ficha ya creada: pide una propuesta de mejora (`element_id`) y la
 * muestra para aplicar (`updateTool`, mismas tools del Director) o descartar. Genérico para
 * personaje/localización/objeto: las tres tools `update_*` aceptan los mismos campos que su `create_*`.
 */
export function ImproveWithAiButton({
  entity,
  elementId,
  updateTool,
  idField,
  context,
}: {
  entity: CompleteEntity;
  elementId: string;
  updateTool: string;
  idField: string;
  /** Texto de partida para la mejora (p. ej. las notas actuales); si no hay, se usa uno genérico. */
  context?: string | null;
}) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Record<string, unknown> | null>(null);
  const [applying, setApplying] = useState(false);

  const request = async () => {
    setLoading(true);
    setError(null);
    try {
      const { proposal: p, error: err } = await completeElement(
        seriesId, entity, context?.trim() || "Mejora y completa esta ficha a partir de lo que ya tiene.", elementId,
      );
      if (err || !p) setError(err ?? "El Director no pudo proponer una mejora.");
      else setProposal(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (!proposal) return;
    setApplying(true);
    try {
      await runTool(updateTool, { [idField]: elementId, ...proposal });
      setProposal(null);
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <button
        onClick={() => void request()}
        disabled={loading}
        className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-50"
      >
        {loading ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />} Mejorar con IA
      </button>
      {error && <div className="mt-1 text-[10px] text-red-400">⚠️ {error}</div>}

      {proposal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setProposal(null)}>
          <div className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-primary" /> Propuesta de mejora</h3>
              <button onClick={() => setProposal(null)} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
            </div>
            <div className="mt-3 space-y-2">
              {Object.entries(proposal).filter(([, v]) => v != null && v !== "").map(([k, v]) => (
                <div key={k} className="rounded-md border border-border/60 bg-card/30 p-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{FIELD_LABELS[k] ?? k}</div>
                  <div className="text-xs text-foreground/90">{fmtValue(v)}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button onClick={() => void apply()} disabled={applying} className="flex-1 rounded-lg border border-primary bg-primary/15 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/25 disabled:opacity-50">
                {applying ? "Aplicando…" : "Aplicar"}
              </button>
              <button onClick={() => setProposal(null)} className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:bg-card">Descartar</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
