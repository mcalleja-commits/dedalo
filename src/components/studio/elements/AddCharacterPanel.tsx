"use client";
import { useState } from "react";
import { Sparkles, Loader2, X, ChevronDown } from "lucide-react";
import { useStudio } from "@/lib/store";
import { completeElement } from "@/lib/elements-client";
import { FieldLabel } from "../fields";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "./WardrobeVariantsEditor";

interface CharacterForm {
  name: string;
  age: string;
  role: string;
  personality: string;
  face: string;
  hair: string;
  build: string;
  wardrobe: string;
  distinctive_trait: string;
  voice_description: string;
  locked_prompt: string;
  wardrobe_variants: WardrobeVariantInput[];
}

const EMPTY_FORM: CharacterForm = {
  name: "", age: "", role: "", personality: "", face: "", hair: "", build: "", wardrobe: "",
  distinctive_trait: "", voice_description: "", locked_prompt: "", wardrobe_variants: [],
};

/** Deriva un nombre razonable del texto libre, para "Guardar tal cual" sin pasar por el formulario. */
function deriveName(freeText: string): string {
  const firstChunk = freeText.split(/[,.;\n]/)[0]?.trim();
  return firstChunk && firstChunk.length <= 40 ? firstChunk : "Nuevo personaje";
}

/**
 * Panel de alta de un personaje: texto libre → "Completar con IA" (rellena el formulario para
 * revisar) o "Guardar tal cual" (crea directo, con el texto como notas). Mismas tools que el
 * Director (`create_character` vía `useStudio().runTool`).
 */
export function AddCharacterPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<CharacterForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Alias y "es el narrador" son comunes a los dos caminos (guardar tal cual / revisar con IA): se
  // piden una sola vez, no forman parte del formulario de revisión.
  const [alias, setAlias] = useState("");
  const [isNarrator, setIsNarrator] = useState(false);

  const set = <K extends keyof CharacterForm>(key: K, v: CharacterForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const completeWithAi = async () => {
    if (!freeText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { proposal, error: err } = await completeElement(seriesId, "character", freeText);
      if (err || !proposal) {
        setError(err ?? "El Director no pudo completar la ficha.");
        return;
      }
      setForm({
        name: String(proposal.name ?? deriveName(freeText)),
        age: proposal.age != null ? String(proposal.age) : "",
        role: String(proposal.role ?? ""),
        personality: String(proposal.personality ?? ""),
        face: String(proposal.face ?? ""),
        hair: String(proposal.hair ?? ""),
        build: String(proposal.build ?? ""),
        wardrobe: String(proposal.wardrobe ?? ""),
        distinctive_trait: String(proposal.distinctive_trait ?? ""),
        voice_description: String(proposal.voice_description ?? ""),
        locked_prompt: String(proposal.locked_prompt ?? ""),
        wardrobe_variants: Array.isArray(proposal.wardrobe_variants)
          ? (proposal.wardrobe_variants as WardrobeVariantInput[])
          : [],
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
      const outcome = await runTool("create_character", {
        name: deriveName(freeText),
        description: freeText.trim() || undefined,
        alias: alias.trim() || undefined,
        kind: isNarrator ? "narrator" : undefined,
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
      const outcome = await runTool("create_character", {
        name: form.name.trim() || "Nuevo personaje",
        alias: alias.trim() || undefined,
        kind: isNarrator ? "narrator" : undefined,
        age: form.age ? Number(form.age) : undefined,
        role: form.role || undefined,
        personality: form.personality || undefined,
        face: form.face || undefined,
        hair: form.hair || undefined,
        build: form.build || undefined,
        wardrobe: form.wardrobe || undefined,
        distinctive_trait: form.distinctive_trait || undefined,
        voice_description: form.voice_description || undefined,
        locked_prompt: form.locked_prompt || undefined,
        wardrobe_variants: form.wardrobe_variants.filter((v) => v.name.trim()),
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
        <h3 className="text-sm font-semibold">Nuevo personaje</h3>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>
      </div>

      <div className="flex items-end gap-2">
        <Labeled label="Alias (@mención, opcional)">
          <input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="se genera solo si lo dejas en blanco"
            className={inputCls}
          />
        </Labeled>
        <label className="mb-1.5 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
          <input type="checkbox" checked={isNarrator} onChange={(e) => setIsNarrator(e.target.checked)} />
          Es el narrador (voz en off, sin imagen)
        </label>
      </div>

      {step === "intro" ? (
        <>
          <textarea
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            rows={3}
            placeholder="Max, 30 años, bombero; por las noches superhéroe con armadura…"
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
            <Labeled label="Edad"><input value={form.age} onChange={(e) => set("age", e.target.value)} className={inputCls} /></Labeled>
          </div>
          <Labeled label="Rol"><input value={form.role} onChange={(e) => set("role", e.target.value)} className={inputCls} /></Labeled>
          <Labeled label="Personalidad y deseo"><textarea value={form.personality} onChange={(e) => set("personality", e.target.value)} rows={2} className={areaCls} /></Labeled>
          <Labeled label="Rostro"><textarea value={form.face} onChange={(e) => set("face", e.target.value)} rows={2} className={areaCls} /></Labeled>
          <div className="grid grid-cols-2 gap-2">
            <Labeled label="Pelo"><textarea value={form.hair} onChange={(e) => set("hair", e.target.value)} rows={2} className={areaCls} /></Labeled>
            <Labeled label="Complexión"><textarea value={form.build} onChange={(e) => set("build", e.target.value)} rows={2} className={areaCls} /></Labeled>
          </div>
          <Labeled label="Vestuario por defecto"><textarea value={form.wardrobe} onChange={(e) => set("wardrobe", e.target.value)} rows={2} className={areaCls} /></Labeled>
          <WardrobeVariantsEditor value={form.wardrobe_variants} onChange={(v) => set("wardrobe_variants", v)} />
          <Labeled label="Rasgo distintivo"><input value={form.distinctive_trait} onChange={(e) => set("distinctive_trait", e.target.value)} className={inputCls} /></Labeled>
          <Labeled label="Voz"><input value={form.voice_description} onChange={(e) => set("voice_description", e.target.value)} className={inputCls} /></Labeled>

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
