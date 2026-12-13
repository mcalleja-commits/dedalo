"use client";
import { useState } from "react";
import { Sparkles, Loader2, X, ChevronDown } from "lucide-react";
import { useStudio } from "@/lib/store";
import { completeElement } from "@/lib/elements-client";
import { FieldLabel } from "../fields";

interface PropForm {
  name: string;
  plot_role: string;
  shape_size: string;
  materials: string;
  distinctive_trait: string;
  state: string;
  locked_prompt: string;
}

const EMPTY_FORM: PropForm = { name: "", plot_role: "", shape_size: "", materials: "", distinctive_trait: "", state: "", locked_prompt: "" };

function deriveName(freeText: string): string {
  const firstChunk = freeText.split(/[,.;\n]/)[0]?.trim();
  return firstChunk && firstChunk.length <= 40 ? firstChunk : "Nuevo objeto";
}

/**
 * Panel de alta de un objeto clave de la trama: texto libre → "Completar con IA" (rellena el
 * formulario para revisar) o "Guardar tal cual". Mismas tools que el Director (`create_prop`).
 */
export function AddPropPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<PropForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Alias: común a los dos caminos (guardar tal cual / revisar con IA), no forma parte del formulario.
  const [alias, setAlias] = useState("");

  const set = <K extends keyof PropForm>(key: K, v: PropForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const completeWithAi = async () => {
    if (!freeText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { proposal, error: err } = await completeElement(seriesId, "prop", freeText);
      if (err || !proposal) {
        setError(err ?? "El Director no pudo completar la ficha.");
        return;
      }
      setForm({
        name: String(proposal.name ?? deriveName(freeText)),
        plot_role: String(proposal.plot_role ?? ""),
        shape_size: String(proposal.shape_size ?? ""),
        materials: String(proposal.materials ?? ""),
        distinctive_trait: String(proposal.distinctive_trait ?? ""),
        state: String(proposal.state ?? ""),
        locked_prompt: String(proposal.locked_prompt ?? ""),
      });
      setStep("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const saveAsIs = async () => {
    setSaving(true);
    try {
      const outcome = await runTool("create_prop", { name: deriveName(freeText), alias: alias.trim() || undefined });
      if (outcome.status === "error") alert(outcome.message);
      else onClose();
    } finally {
      setSaving(false);
    }
  };

  const saveReview = async () => {
    setSaving(true);
    try {
      const outcome = await runTool("create_prop", {
        name: form.name.trim() || "Nuevo objeto",
        alias: alias.trim() || undefined,
        plot_role: form.plot_role || undefined,
        shape_size: form.shape_size || undefined,
        materials: form.materials || undefined,
        distinctive_trait: form.distinctive_trait || undefined,
        state: form.state || undefined,
        locked_prompt: form.locked_prompt || undefined,
      });
      if (outcome.status === "error") alert(outcome.message);
      else onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-primary/40 bg-card/60 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Nuevo objeto</h3>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
      </div>

      <Labeled label="Alias (@mención, opcional)">
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="se genera solo si lo dejas en blanco"
          className={inputCls}
        />
      </Labeled>

      {step === "intro" ? (
        <>
          <textarea
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            rows={3}
            placeholder="Un reloj de bolsillo de latón, parado a las 3:17, con una inscripción borrosa en la tapa…"
            className="w-full resize-none rounded-lg border border-border bg-background/50 px-3 py-2 text-sm outline-none focus:border-primary"
          />
          {error && <div className="text-xs text-red-400">⚠️ {error}</div>}
          <div className="flex gap-2">
            <button
              onClick={() => void completeWithAi()}
              disabled={loading || !freeText.trim()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-primary bg-primary/15 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/25 disabled:opacity-50"
            >
              {loading ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Completar con IA
            </button>
            <button
              onClick={() => void saveAsIs()}
              disabled={saving || !freeText.trim()}
              className="flex-1 rounded-lg border border-border px-3 py-2 text-sm hover:border-primary hover:text-primary disabled:opacity-50"
            >
              Guardar tal cual
            </button>
          </div>
        </>
      ) : (
        <>
          <Labeled label="Nombre"><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Labeled>
          <Labeled label="Función en la trama"><textarea value={form.plot_role} onChange={(e) => set("plot_role", e.target.value)} rows={2} className={areaCls} /></Labeled>
          <div className="grid grid-cols-2 gap-2">
            <Labeled label="Forma y tamaño"><textarea value={form.shape_size} onChange={(e) => set("shape_size", e.target.value)} rows={2} className={areaCls} /></Labeled>
            <Labeled label="Materiales"><textarea value={form.materials} onChange={(e) => set("materials", e.target.value)} rows={2} className={areaCls} /></Labeled>
          </div>
          <Labeled label="Rasgo distintivo"><input value={form.distinctive_trait} onChange={(e) => set("distinctive_trait", e.target.value)} className={inputCls} /></Labeled>
          <Labeled label="Estado"><input value={form.state} onChange={(e) => set("state", e.target.value)} className={inputCls} /></Labeled>

          <button onClick={() => setShowAdvanced((s) => !s)} className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
            <ChevronDown className={`size-3 transition-transform ${showAdvanced ? "" : "-rotate-90"}`} /> Avanzado: prompt bloqueado
          </button>
          {showAdvanced && (
            <Labeled label="Prompt bloqueado (inglés)"><textarea value={form.locked_prompt} onChange={(e) => set("locked_prompt", e.target.value)} rows={4} className={`${areaCls} font-mono`} /></Labeled>
          )}

          {error && <div className="text-xs text-red-400">⚠️ {error}</div>}
          <div className="flex gap-2">
            <button onClick={() => void saveReview()} disabled={saving} className="flex-1 rounded-lg border border-primary bg-primary/15 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/25 disabled:opacity-50">
              {saving ? "Guardando…" : "Guardar"}
            </button>
            <button onClick={() => setStep("intro")} className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:bg-card">Atrás</button>
          </div>
        </>
      )}
    </div>
  );
}

const inputCls = "w-full rounded-md border border-border bg-background/50 px-2 py-1.5 text-sm outline-none focus:border-primary";
const areaCls = "w-full resize-none rounded-md border border-border bg-background/50 px-2 py-1.5 text-sm outline-none focus:border-primary";

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </div>
  );
}
