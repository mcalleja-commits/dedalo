"use client";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/primitives";
import { completeElement } from "@/lib/elements-client";
import { areaCls, Field, inputCls, guardedClose } from "../cast/shared";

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
 * Panel lateral de alta de un objeto clave de la trama: texto libre → «Completar con IA» (rellena la
 * ficha para revisarla) o «Guardar tal cual». Mismas tools que el Director (`create_prop`). Alias y
 * prompt bloqueado, solo en Avanzado.
 */
export function AddPropPanel({ onClose }: { onClose: () => void }) {
  const seriesId = useStudio((s) => s.seriesId)!;
  const runTool = useStudio((s) => s.runTool);
  const advanced = useAdvanced();

  const [step, setStep] = useState<"intro" | "review">("intro");
  const [freeText, setFreeText] = useState("");
  const [form, setForm] = useState<PropForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alias, setAlias] = useState("");

  const set = <K extends keyof PropForm>(key: K, v: PropForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const completeWithAi = async () => {
    if (!freeText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { proposal, error: err } = await completeElement(seriesId, "prop", freeText);
      if (err || !proposal) {
        setError(err ?? "El Director no ha podido completar la ficha. Prueba otra vez o guárdala tal cual.");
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
    } catch {
      setError("No hemos podido conectar con el Director. Prueba otra vez.");
    } finally {
      setLoading(false);
    }
  };

  const saveAsIs = async () => {
    setSaving(true);
    try {
      // `create_prop` no tiene notas libres: el texto escrito se guarda como su función en la trama.
      const outcome = await runTool("create_prop", { name: deriveName(freeText), plot_role: freeText.trim() || undefined, alias: alias.trim() || undefined });
      if (outcome.status === "error") setError(outcome.message);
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
          {saving ? "Guardando…" : "Guardar objeto"}
        </Button>
      </div>
    );

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={560}
      title="Nuevo objeto"
      subtitle={step === "intro" ? "Descríbelo con tus palabras; la IA completa la ficha y tú la revisas." : "Revisa la ficha antes de guardarla."}
      footer={footer}
    >
      <div className="space-y-4">
        {step === "intro" ? (
          <Field label="¿Qué objeto es?" hint="Cómo es, de qué está hecho y por qué importa en la historia.">
            <textarea
              autoFocus
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              rows={5}
              placeholder="Un reloj de bolsillo de latón, parado a las 3:17, con una inscripción borrosa en la tapa…"
              className={areaCls}
            />
          </Field>
        ) : (
          <>
            <Field label="Nombre"><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Field>
            <Field label="Función en la trama"><textarea value={form.plot_role} onChange={(e) => set("plot_role", e.target.value)} rows={2} className={areaCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Forma y tamaño"><textarea value={form.shape_size} onChange={(e) => set("shape_size", e.target.value)} rows={2} className={areaCls} /></Field>
              <Field label="Materiales"><textarea value={form.materials} onChange={(e) => set("materials", e.target.value)} rows={2} className={areaCls} /></Field>
            </div>
            <Field label="Rasgo distintivo"><input value={form.distinctive_trait} onChange={(e) => set("distinctive_trait", e.target.value)} className={inputCls} /></Field>
            <Field label="Estado"><input value={form.state} onChange={(e) => set("state", e.target.value)} className={inputCls} /></Field>
            {advanced && (
              <Field label="Prompt bloqueado (inglés)"><textarea value={form.locked_prompt} onChange={(e) => set("locked_prompt", e.target.value)} rows={4} className={`${areaCls} font-mono text-xs`} /></Field>
            )}
          </>
        )}

        {advanced && (
          <Field label="Alias (@mención en el guion, opcional)" hint="Se genera solo si lo dejas en blanco.">
            <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="reloj" className={`${inputCls} font-mono text-xs`} />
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
