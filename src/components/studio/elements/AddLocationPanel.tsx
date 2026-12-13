"use client";
import { useState } from "react";
import { Sparkles, Loader2, X, ChevronDown } from "lucide-react";
import { useStudio } from "@/lib/store";
import { completeElement } from "@/lib/elements-client";
import { FieldLabel } from "../fields";

interface LocationForm {
  name: string;
  description: string;
  kind: "interior" | "exterior" | "";
  era_state: string;
  default_light: string;
  atmosphere: string;
  fixed_elements: string;
  locked_prompt: string;
}

const EMPTY_FORM: LocationForm = { name: "", description: "", kind: "", era_state: "", default_light: "", atmosphere: "", fixed_elements: "", locked_prompt: "" };

function deriveName(freeText: string): string {
  const firstChunk = freeText.split(/[,.;\n]/)[0]?.trim();
  return firstChunk && firstChunk.length <= 40 ? firstChunk : "Nueva localización";
}

/**
 * Panel de alta de una localización: texto libre → "Completar con IA" (rellena el formulario para
 * revisar) o "Guardar tal cual". Mismas tools que el Director (`create_location`).
 */
export function AddLocationPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<LocationForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Alias: común a los dos caminos (guardar tal cual / revisar con IA), no forma parte del formulario.
  const [alias, setAlias] = useState("");

  const set = <K extends keyof LocationForm>(key: K, v: LocationForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const completeWithAi = async () => {
    if (!freeText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { proposal, error: err } = await completeElement(seriesId, "location", freeText);
      if (err || !proposal) {
        setError(err ?? "El Director no pudo completar la ficha.");
        return;
      }
      setForm({
        name: String(proposal.name ?? deriveName(freeText)),
        description: String(proposal.description ?? ""),
        kind: proposal.kind === "interior" || proposal.kind === "exterior" ? proposal.kind : "",
        era_state: String(proposal.era_state ?? ""),
        default_light: String(proposal.default_light ?? ""),
        atmosphere: String(proposal.atmosphere ?? ""),
        fixed_elements: String(proposal.fixed_elements ?? ""),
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
      const outcome = await runTool("create_location", {
        name: deriveName(freeText),
        description: freeText.trim() || undefined,
        alias: alias.trim() || undefined,
      });
      if (outcome.status === "error") alert(outcome.message);
      else onClose();
    } finally {
      setSaving(false);
    }
  };

  const saveReview = async () => {
    setSaving(true);
    try {
      const outcome = await runTool("create_location", {
        name: form.name.trim() || "Nueva localización",
        alias: alias.trim() || undefined,
        description: form.description || undefined,
        kind: form.kind || undefined,
        era_state: form.era_state || undefined,
        default_light: form.default_light || undefined,
        atmosphere: form.atmosphere || undefined,
        fixed_elements: form.fixed_elements || undefined,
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
        <h3 className="text-sm font-semibold">Nueva localización</h3>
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
            placeholder="El taller del relojero: sótano abarrotado, estanterías de madera oscura, luz de flexo…"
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
          <div className="grid grid-cols-2 gap-2">
            <Labeled label="Nombre"><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Labeled>
            <div>
              <FieldLabel>Tipo</FieldLabel>
              <select value={form.kind} onChange={(e) => set("kind", e.target.value as LocationForm["kind"])} className={inputCls}>
                <option value="">— sin definir —</option>
                <option value="interior">Interior</option>
                <option value="exterior">Exterior</option>
              </select>
            </div>
          </div>
          <Labeled label="Descripción"><textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={3} className={areaCls} /></Labeled>
          <Labeled label="Época y estado"><textarea value={form.era_state} onChange={(e) => set("era_state", e.target.value)} rows={2} className={areaCls} /></Labeled>
          <div className="grid grid-cols-2 gap-2">
            <Labeled label="Luz por defecto"><textarea value={form.default_light} onChange={(e) => set("default_light", e.target.value)} rows={2} className={areaCls} /></Labeled>
            <Labeled label="Atmósfera"><textarea value={form.atmosphere} onChange={(e) => set("atmosphere", e.target.value)} rows={2} className={areaCls} /></Labeled>
          </div>
          <Labeled label="Elementos fijos"><textarea value={form.fixed_elements} onChange={(e) => set("fixed_elements", e.target.value)} rows={2} className={areaCls} /></Labeled>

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
