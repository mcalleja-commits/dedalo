"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { VOICES } from "@/lib/voices";
import { Trash2 } from "lucide-react";
import { ElementImageSlot } from "./elements/ElementImageSlot";
import { ImproveWithAiButton } from "./elements/ImproveWithAiButton";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "./elements/WardrobeVariantsEditor";
import { elementJobBusySince, elementJobLastSecs } from "./elements/elementJobs";
import type { Character } from "@/lib/types";

/**
 * Ficha de un personaje ya creado: campos editables (guardan al salir del campo, `update_character`),
 * imágenes (retrato + hoja por defecto + una hoja por vestuario alternativo, con `runTool` y el
 * diálogo de confirmación de coste) y "Mejorar con IA". El selector de voz (`voice_id`, no está en el
 * schema de la tool) sigue por `/api/edit` (`mutate`).
 */
export function CharacterCard({ c }: { c: Character }) {
  const jobs = useStudio((s) => s.jobs);
  const mutate = useStudio((s) => s.mutate);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  const update = (data: Record<string, unknown>) => runTool("update_character", { character_id: c.id, ...data });
  const updateChecked = async (data: Record<string, unknown>) => {
    const outcome = await update(data);
    if (outcome.status === "error") alert(outcome.message);
  };

  const isNarrator = c.kind === "narrator";
  const voice = c.voice ?? null;
  const updateVoice = (patch: Partial<NonNullable<Character["voice"]>>) => update({ voice: { ...(voice ?? {}), ...patch } });
  const VOICE_PROVIDER_IDS = ["xai", "imagerouter", "wiro"] as const;
  const updateVoiceId = (providerId: string, value: string) => {
    const ids: Record<string, string> = { ...(voice?.voice_ids ?? {}) };
    if (value.trim()) ids[providerId] = value.trim();
    else delete ids[providerId];
    return updateVoice({ voice_ids: ids });
  };

  const variants = c.wardrobe_variants ?? [];
  const variantInputs: WardrobeVariantInput[] = variants.map((v) => ({ name: v.name, wardrobe: v.wardrobe }));

  const openImage = (url: string, caption: string) => setLightbox({ src: url, caption: `${c.name} · ${caption}` });

  const portraitSince = elementJobBusySince(jobs, "character", c.id, "portrait_url");
  const portraitSecs = elementJobLastSecs(jobs, "character", c.id, "portrait_url");
  const sheetSince = elementJobBusySince(jobs, "character", c.id, "sheet_url");
  const sheetSecs = elementJobLastSecs(jobs, "character", c.id, "sheet_url");

  return (
    <div className="rounded-xl border border-border bg-card/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <EditableText value={c.name} onSave={(v) => update({ name: v })} className="font-semibold" />
        <div className="flex shrink-0 items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground" title="Voz en off de la serie, sin retrato ni hoja">
            <input
              type="checkbox"
              checked={isNarrator}
              onChange={(e) => void updateChecked({ kind: e.target.checked ? "narrator" : "character" })}
            />
            Narrador
          </label>
          <ImproveWithAiButton entity="character" elementId={c.id} updateTool="update_character" idField="character_id" context={c.description} />
          <button
            onClick={async () => (await askConfirm({ title: "Borrar personaje", message: `¿Borrar a ${c.name}?`, confirmLabel: "Borrar" })) && runTool("delete_character", { character_id: c.id })}
            className="text-muted-foreground hover:text-red-400"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-2">
        <FieldLabel>Alias (@mención en el guion)</FieldLabel>
        <EditableText value={c.alias ?? ""} onSave={(v) => updateChecked({ alias: v })} placeholder="se genera solo" className="text-xs" />
      </div>

      <div className={`mt-3 grid gap-3 ${isNarrator ? "grid-cols-1" : "grid-cols-[7rem_1fr]"}`}>
        {!isNarrator && (
        <div className="space-y-2">
          <ElementImageSlot
            label="Generar retrato" aspect="aspect-[3/4]" imageUrl={c.portrait_url}
            busy={portraitSince != null} since={portraitSince} genSecs={portraitSecs}
            onGenerate={() => void runTool("generate_character_portrait", { character_id: c.id })}
            onOpen={c.portrait_url ? () => openImage(c.portrait_url!, "retrato") : undefined}
          />
          <ElementImageSlot
            label="Generar hoja" aspect="aspect-video" imageUrl={c.sheet_url}
            busy={sheetSince != null} since={sheetSince} genSecs={sheetSecs}
            disabled={!c.portrait_url} disabledReason="Necesita el retrato primero"
            onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id })}
            onOpen={c.sheet_url ? () => openImage(c.sheet_url!, "hoja") : undefined}
          />
          {variants.map((v) => {
            const since = elementJobBusySince(jobs, "character", c.id, "sheet_url", v.name);
            const secs = elementJobLastSecs(jobs, "character", c.id, "sheet_url", v.name);
            return (
              <ElementImageSlot
                key={v.name}
                label={`Generar hoja «${v.name}»`} aspect="aspect-video" imageUrl={v.sheet_url}
                busy={since != null} since={since} genSecs={secs}
                disabled={!c.portrait_url} disabledReason="Necesita el retrato primero"
                onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id, wardrobe_variant_name: v.name })}
                onOpen={v.sheet_url ? () => openImage(v.sheet_url!, `vestuario: ${v.name}`) : undefined}
              />
            );
          })}
        </div>
        )}

        <div className="min-w-0 space-y-2">
          {!isNarrator && (
          <div className="flex gap-2">
            <div className="w-16"><FieldLabel>Edad</FieldLabel><EditableText value={c.age != null ? String(c.age) : ""} onSave={(v) => update({ age: v ? Number(v) : null })} className="text-xs" /></div>
            <div className="flex-1"><FieldLabel>Rol</FieldLabel><EditableText value={c.role ?? ""} onSave={(v) => update({ role: v })} placeholder="protagonista…" className="text-xs" /></div>
          </div>
          )}
          <div><FieldLabel>Personalidad y deseo{isNarrator ? " (opcional)" : ""}</FieldLabel><EditableArea value={c.personality ?? ""} onSave={(v) => update({ personality: v })} rows={2} /></div>
          {!isNarrator && (
          <>
          <div><FieldLabel>Rostro</FieldLabel><EditableArea value={c.face ?? ""} onSave={(v) => update({ face: v })} rows={2} /></div>
          <div className="flex gap-2">
            <div className="flex-1"><FieldLabel>Pelo</FieldLabel><EditableArea value={c.hair ?? ""} onSave={(v) => update({ hair: v })} rows={2} /></div>
            <div className="flex-1"><FieldLabel>Complexión</FieldLabel><EditableArea value={c.build ?? ""} onSave={(v) => update({ build: v })} rows={2} /></div>
          </div>
          <div><FieldLabel>Vestuario por defecto</FieldLabel><EditableArea value={c.wardrobe ?? ""} onSave={(v) => update({ wardrobe: v })} rows={2} /></div>
          <WardrobeVariantsEditor key={JSON.stringify(variantInputs)} value={variantInputs} onChange={(v) => update({ wardrobe_variants: v })} />
          <div><FieldLabel>Rasgo distintivo</FieldLabel><EditableText value={c.distinctive_trait ?? ""} onSave={(v) => update({ distinctive_trait: v })} className="text-xs" /></div>
          </>
          )}
          <div><FieldLabel>Voz (descripción, para el guion)</FieldLabel><EditableText value={c.voice_description ?? ""} onSave={(v) => update({ voice_description: v })} className="text-xs" /></div>
          <div>
            <FieldLabel>Voz (ElevenLabs/TTS en español)</FieldLabel>
            <select
              value={c.voice_id ?? ""}
              onChange={(e) => mutate("character", "update", { id: c.id, data: { voice_id: e.target.value || null } })}
              className="w-full rounded-md border border-border bg-card px-2 py-1 text-xs outline-none"
            >
              <option value="">— sin voz —</option>
              {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label} · {v.note}</option>)}
            </select>
          </div>
          <div><FieldLabel>Voz (descripción estructurada, referencia R2V)</FieldLabel><EditableText value={voice?.description ?? ""} onSave={(v) => updateVoice({ description: v || null })} className="text-xs" /></div>
          <div><FieldLabel>Voz (muestra de audio, URL)</FieldLabel><EditableText value={voice?.sample_url ?? ""} onSave={(v) => updateVoice({ sample_url: v || null })} placeholder="https://…" className="text-xs" /></div>
          <div>
            <FieldLabel>Voz por proveedor (voice_id)</FieldLabel>
            <div className="grid grid-cols-3 gap-1.5">
              {VOICE_PROVIDER_IDS.map((pid) => (
                <div key={pid}>
                  <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{pid}</div>
                  <EditableText value={voice?.voice_ids?.[pid] ?? ""} onSave={(v) => updateVoiceId(pid, v)} className="text-xs" />
                </div>
              ))}
            </div>
          </div>
          {!isNarrator && !!c.description && (
            <div><FieldLabel>Notas</FieldLabel><EditableArea value={c.description ?? ""} onSave={(v) => update({ description: v })} rows={2} /></div>
          )}
          {!isNarrator && (
          <details>
            <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-muted-foreground">Avanzado: prompt bloqueado</summary>
            <EditableArea value={c.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} className="mt-1 font-mono text-[11px]" />
          </details>
          )}
        </div>
      </div>
    </div>
  );
}
