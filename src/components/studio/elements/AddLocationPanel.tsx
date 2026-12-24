"use client";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/primitives";
import { completeElement } from "@/lib/elements-client";
import { areaCls, Field, inputCls, guardedClose } from "../cast/shared";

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
 * Panel lateral de alta de una localización: texto libre → «Completar con IA» (rellena la ficha para
 * revisarla) o «Guardar tal cual». Mismas tools que el Director (`create_location`). Alias y prompt
 * bloqueado, solo en Avanzado.
 */
export function AddLocationPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);
  const advanced = useAdvanced();

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<LocationForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alias, setAlias] = useState("");

  const set = <K extends keyof LocationForm>(key: K, v: LocationForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const completeWithAi = async () => {
    if (!freeText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { proposal, error: err } = await completeElement(seriesId, "location", freeText);
      if (err || !proposal) {
        setError(err ?? "El Director no ha podido completar la ficha. Prueba otra vez o guárdala tal cual.");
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
    } catch {
      setError("No hemos podido conectar con el Director. Prueba otra vez.");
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
      if (outcome.status === "error") setError(outcome.message);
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
          {saving ? "Guardando…" : "Guardar localización"}
        </Button>
      </div>
    );

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={560}
      title="Nueva localización"
      subtitle={step === "intro" ? "Descríbela con tus palabras; la IA completa la ficha y tú la revisas." : "Revisa la ficha antes de guardarla."}
      footer={footer}
    >
      <div className="space-y-4">
        {step === "intro" ? (
          <Field label="¿Cómo es este sitio?" hint="Qué es, cómo se ve, qué hay, de qué época es y cómo es la luz.">
            <textarea
              autoFocus
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              rows={5}
              placeholder="El taller del relojero: sótano abarrotado, estanterías de madera oscura, luz de flexo…"
              className={areaCls}
            />
          </Field>
        ) : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_160px] gap-3">
              <Field label="Nombre"><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Field>
              <Field label="Tipo">
                <select value={form.kind} onChange={(e) => set("kind", e.target.value as LocationForm["kind"])} className={`${inputCls} cursor-pointer`}>
                  <option value="">Sin indicar</option>
                  <option value="interior">Interior</option>
                  <option value="exterior">Exterior</option>
                </select>
              </Field>
            </div>
            <Field label="Descripción"><textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={3} className={areaCls} /></Field>
            <Field label="Época y estado"><textarea value={form.era_state} onChange={(e) => set("era_state", e.target.value)} rows={2} className={areaCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Luz"><textarea value={form.default_light} onChange={(e) => set("default_light", e.target.value)} rows={2} className={areaCls} /></Field>
              <Field label="Atmósfera"><textarea value={form.atmosphere} onChange={(e) => set("atmosphere", e.target.value)} rows={2} className={areaCls} /></Field>
            </div>
            <Field label="Elementos fijos"><textarea value={form.fixed_elements} onChange={(e) => set("fixed_elements", e.target.value)} rows={2} className={areaCls} /></Field>
            {advanced && (
              <Field label="Prompt bloqueado (inglés)"><textarea value={form.locked_prompt} onChange={(e) => set("locked_prompt", e.target.value)} rows={4} className={`${areaCls} font-mono text-xs`} /></Field>
            )}
          </>
        )}

        {advanced && (
          <Field label="Alias (@mención en el guion, opcional)" hint="Se genera solo si lo dejas en blanco.">
            <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="taller" className={`${inputCls} font-mono text-xs`} />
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
