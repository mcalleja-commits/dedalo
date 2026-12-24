"use client";
import { useEffect, useState } from "react";
import { Sparkles, Loader2, X, AlertTriangle } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/primitives";
import { completeElement, type CompleteEntity } from "@/lib/elements-client";

const FIELD_LABELS: Record<string, string> = {
  name: "Nombre", age: "Edad", role: "Papel en la historia", personality: "Personalidad y deseo", face: "Rostro", hair: "Pelo",
  build: "Complexión", wardrobe: "Vestuario principal", distinctive_trait: "Rasgo distintivo",
  voice_description: "Cómo habla", locked_prompt: "Descripción fija para las imágenes", description: "Notas",
  wardrobe_variants: "Otros vestuarios", kind: "Tipo", era_state: "Época y estado",
  default_light: "Luz", atmosphere: "Atmósfera", fixed_elements: "Elementos fijos",
  plot_role: "Función en la trama", shape_size: "Forma y tamaño", materials: "Materiales", state: "Estado",
  alias: "Alias (@mención)", gender: "Sexo",
};

/** Campos que en Sencillo no se enseñan (van en inglés o son técnicos), según el tipo de ficha. */
const TECHNICAL: Record<CompleteEntity, Set<string>> = {
  character: new Set(["locked_prompt", "alias", "image_prompt", "face", "hair", "build", "wardrobe", "distinctive_trait"]),
  location: new Set(["locked_prompt", "alias", "image_prompt"]),
  prop: new Set(["locked_prompt", "alias", "image_prompt"]),
};

const KIND_LABEL: Record<string, string> = { interior: "Interior", exterior: "Exterior", male: "Hombre", female: "Mujer" };

function fmtValue(k: string, v: unknown, advanced: boolean): string {
  if (v == null) return "—";
  if (Array.isArray(v)) {
    return v
      .map((x) => (x && typeof x === "object" && "name" in x ? (advanced && "wardrobe" in x ? `${String(x.name)}: ${String(x.wardrobe)}` : String(x.name)) : String(x)))
      .join(" · ");
  }
  if (typeof v === "object") return JSON.stringify(v);
  if ((k === "kind" || k === "gender") && KIND_LABEL[String(v)]) return KIND_LABEL[String(v)];
  return String(v);
}

/**
 * Botón «Mejorar con IA» de una ficha ya creada: pide una propuesta de mejora (`element_id`) y la
 * muestra para aplicar (`updateTool`, mismas tools del Director) o descartar. Genérico para
 * personaje/localización/objeto: las tres tools `update_*` aceptan los mismos campos que su `create_*`.
 * En Sencillo la propuesta oculta los campos técnicos (prompts en inglés, alias), pero al aplicar se
 * guarda la propuesta completa.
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
  const advanced = useAdvanced();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Record<string, unknown> | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!proposal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setProposal(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [proposal]);

  const request = async () => {
    setLoading(true);
    setError(null);
    try {
      const { proposal: p, error: err } = await completeElement(
        seriesId, entity, context?.trim() || "Mejora y completa esta ficha a partir de lo que ya tiene.", elementId,
      );
      if (err || !p) setError(err ?? "El Director no ha podido proponer una mejora. Prueba otra vez.");
      else setProposal(p);
    } catch {
      setError("No hemos podido conectar con el Director. Prueba otra vez.");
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

  const entries = proposal ? Object.entries(proposal).filter(([k, v]) => v != null && v !== "" && (advanced || !TECHNICAL[entity].has(k))) : [];
  const hidden = proposal ? Object.keys(proposal).filter((k) => !advanced && TECHNICAL[entity].has(k) && proposal[k] != null && proposal[k] !== "").length : 0;

  return (
    <>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" className="h-9 px-3 text-sm" onClick={() => void request()} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {loading ? "Pensando…" : "Mejorar con IA"}
        </Button>
        {error && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-danger">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="truncate">{error}</span>
          </span>
        )}
      </div>

      {proposal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setProposal(null)}>
          <div
            role="dialog"
            aria-modal="true"
            className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-start gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <Sparkles className="size-4 text-primary" /> Propuesta de mejora
                </h3>
                <p className="mt-0.5 text-sm text-muted-foreground">Revisa los cambios. Solo se guardan si pulsas «Aplicar».</p>
              </div>
              <IconButton label="Cerrar" onClick={() => setProposal(null)}>
                <X />
              </IconButton>
            </header>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {entries.map(([k, v]) => (
                <div key={k}>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{FIELD_LABELS[k] ?? k}</div>
                  <div className="whitespace-pre-wrap rounded-lg border border-border bg-card/60 px-3 py-2 text-sm leading-relaxed text-foreground/90">{fmtValue(k, v, advanced)}</div>
                </div>
              ))}
              {hidden > 0 && (
                <p className="text-xs text-muted-foreground">También se actualiza la descripción para las imágenes (la ves en modo Avanzado).</p>
              )}
            </div>
            <footer className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <Button variant="ghost" onClick={() => setProposal(null)} className="h-9">
                Descartar
              </Button>
              <Button onClick={() => void apply()} disabled={applying} className="h-9">
                {applying && <Loader2 className="animate-spin" />}
                {applying ? "Aplicando…" : "Aplicar"}
              </Button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
