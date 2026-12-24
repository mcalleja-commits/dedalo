"use client";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, Mic, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/primitives";
import { completeElement } from "@/lib/elements-client";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "./WardrobeVariantsEditor";
import { areaCls, Field, inputCls, guardedClose } from "../cast/shared";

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
 * Panel lateral de alta de un personaje: texto libre → «Completar con IA» (rellena la ficha para
 * revisarla) o «Guardar tal cual» (crea directo, con el texto como notas). Mismas tools que el
 * Director (`create_character` vía `useStudio().runTool`). En Sencillo, la descripción física para
 * las imágenes (en inglés) y el alias no se enseñan, pero se guardan igual.
 */
export function AddCharacterPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);
  const advanced = useAdvanced();

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<CharacterForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Alias y "es el narrador" son comunes a los dos caminos (guardar tal cual / revisar con IA).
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
        setError(err ?? "El Director no ha podido completar la ficha. Prueba otra vez o guárdala tal cual.");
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
    } catch {
      setError("No hemos podido conectar con el Director. Prueba otra vez.");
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
      if (outcome.status === "error") setError(outcome.message);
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
      if (outcome.status === "error") setError(outcome.message);
      else onClose();
    } finally {
      setSaving(false);
    }
  };

  const footer =
    step === "intro" ? (
      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" className="h-9" onClick={() => void saveAsIs()} disabled={saving || loading || !freeText.trim()}>
          {saving && <Loader2 className="animate-spin" />} Guardar tal cual
        </Button>
        <Button className="h-9" onClick={() => void completeWithAi()} disabled={loading || saving || !freeText.trim()}>
          {loading ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {loading ? "Completando…" : "Completar con IA"}
        </Button>
      </div>
    ) : (
      <div className="flex items-center gap-2">
        <Button variant="ghost" className="h-9" onClick={() => setStep("intro")}>
          <ArrowLeft /> Atrás
        </Button>
        <Button className="ml-auto h-9" onClick={() => void saveReview()} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />}
          {saving ? "Guardando…" : "Guardar personaje"}
        </Button>
      </div>
    );

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={560}
      title="Nuevo personaje"
      subtitle={step === "intro" ? "Descríbelo con tus palabras; la IA completa la ficha y tú la revisas." : "Revisa la ficha antes de guardarla."}
      footer={footer}
    >
      <div className="space-y-4">
        {step === "intro" ? (
          <>
            <Field label="¿Quién es?" hint="Nombre, edad, a qué se dedica, cómo es y qué quiere.">
              <textarea
                autoFocus
                value={freeText}
                onChange={(e) => setFreeText(e.target.value)}
                rows={5}
                placeholder="Max, 30 años, bombero; por las noches superhéroe con armadura…"
                className={areaCls}
              />
            </Field>
          </>
        ) : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
              <Field label="Nombre"><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Field>
              <Field label="Edad"><input value={form.age} inputMode="numeric" onChange={(e) => set("age", e.target.value)} className={`${inputCls} tabular-nums`} /></Field>
            </div>
            <Field label="Papel en la historia"><textarea value={form.role} onChange={(e) => set("role", e.target.value)} rows={2} className={areaCls} /></Field>
            <Field label="Personalidad y deseo"><textarea value={form.personality} onChange={(e) => set("personality", e.target.value)} rows={2} className={areaCls} /></Field>
            <Field label="Cómo habla"><input value={form.voice_description} onChange={(e) => set("voice_description", e.target.value)} className={inputCls} /></Field>
            {advanced ? (
              <>
                <Field label="Rostro (inglés)"><textarea value={form.face} onChange={(e) => set("face", e.target.value)} rows={2} className={`${areaCls} font-mono text-xs`} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Pelo"><textarea value={form.hair} onChange={(e) => set("hair", e.target.value)} rows={2} className={`${areaCls} font-mono text-xs`} /></Field>
                  <Field label="Complexión"><textarea value={form.build} onChange={(e) => set("build", e.target.value)} rows={2} className={`${areaCls} font-mono text-xs`} /></Field>
                </div>
                <Field label="Vestuario principal"><textarea value={form.wardrobe} onChange={(e) => set("wardrobe", e.target.value)} rows={2} className={`${areaCls} font-mono text-xs`} /></Field>
                <WardrobeVariantsEditor value={form.wardrobe_variants} onChange={(v) => set("wardrobe_variants", v)} />
                <Field label="Rasgo distintivo"><input value={form.distinctive_trait} onChange={(e) => set("distinctive_trait", e.target.value)} className={`${inputCls} font-mono text-xs`} /></Field>
                <Field label="Prompt bloqueado (inglés)"><textarea value={form.locked_prompt} onChange={(e) => set("locked_prompt", e.target.value)} rows={4} className={`${areaCls} font-mono text-xs`} /></Field>
              </>
            ) : (
              <p className="rounded-lg border border-border bg-card/40 px-3 py-2.5 text-xs text-muted-foreground">
                La descripción física para las imágenes ya está preparada
                {form.wardrobe_variants.length ? `, con ${form.wardrobe_variants.length + 1} vestuarios` : ""}. Puedes verla y cambiarla en modo Avanzado.
              </p>
            )}
          </>
        )}

        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-card/40 px-3 py-2.5 transition hover:border-primary/40">
          <input type="checkbox" checked={isNarrator} onChange={(e) => setIsNarrator(e.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)]" />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-medium text-foreground"><Mic className="size-3.5 text-muted-foreground" /> Es el narrador</span>
            <span className="block text-xs text-muted-foreground">Voz en off que cuenta la historia: no sale en imagen.</span>
          </span>
        </label>

        {advanced && (
          <Field label="Alias (@mención en el guion, opcional)" hint="Se genera solo si lo dejas en blanco.">
            <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="max" className={`${inputCls} font-mono text-xs`} />
          </Field>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
          </div>
        )}
      </div>
    </Drawer>
  );
}
