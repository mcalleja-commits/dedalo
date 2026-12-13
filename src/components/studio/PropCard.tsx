"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { Trash2 } from "lucide-react";
import { ElementImageSlot } from "./elements/ElementImageSlot";
import { ImproveWithAiButton } from "./elements/ImproveWithAiButton";
import { elementJobBusySince, elementJobLastSecs } from "./elements/elementJobs";
import type { Prop } from "@/lib/types";

/**
 * Ficha de un objeto ya creado: campos editables (`update_prop`), imagen maestra
 * (`generate_prop_image`), hoja (`generate_prop_sheet`) y "Mejorar con IA".
 */
export function PropCard({ p }: { p: Prop }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  const update = (data: Record<string, unknown>) => runTool("update_prop", { prop_id: p.id, ...data });
  const openImage = (url: string, caption: string) => setLightbox({ src: url, caption: `${p.name} · ${caption}` });

  const imageSince = elementJobBusySince(jobs, "prop", p.id, "image_url");
  const imageSecs = elementJobLastSecs(jobs, "prop", p.id, "image_url");
  const sheetSince = elementJobBusySince(jobs, "prop", p.id, "sheet_url");
  const sheetSecs = elementJobLastSecs(jobs, "prop", p.id, "sheet_url");

  return (
    <div className="rounded-xl border border-border bg-card/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <EditableText value={p.name} onSave={(v) => update({ name: v })} className="font-semibold" />
        <div className="flex shrink-0 items-center gap-1.5">
          <ImproveWithAiButton entity="prop" elementId={p.id} updateTool="update_prop" idField="prop_id" context={p.description} />
          <button
            onClick={async () => (await askConfirm({ title: "Borrar objeto", message: `¿Borrar ${p.name}?`, confirmLabel: "Borrar" })) && runTool("delete_prop", { prop_id: p.id })}
            className="text-muted-foreground hover:text-red-400"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-[7rem_1fr] gap-3">
        <div className="space-y-2">
          <ElementImageSlot
            label="Generar imagen" aspect="aspect-square" imageUrl={p.image_url}
            busy={imageSince != null} since={imageSince} genSecs={imageSecs}
            onGenerate={() => void runTool("generate_prop_image", { prop_id: p.id })}
            onOpen={p.image_url ? () => openImage(p.image_url!, "imagen maestra") : undefined}
          />
          <ElementImageSlot
            label="Generar hoja" aspect="aspect-[4/3]" imageUrl={p.sheet_url}
            busy={sheetSince != null} since={sheetSince} genSecs={sheetSecs}
            disabled={!p.image_url} disabledReason="Necesita la imagen maestra primero"
            onGenerate={() => void runTool("generate_prop_sheet", { prop_id: p.id })}
            onOpen={p.sheet_url ? () => openImage(p.sheet_url!, "hoja") : undefined}
          />
        </div>

        <div className="min-w-0 space-y-2">
          <div>
            <FieldLabel>Alias (@mención en el guion)</FieldLabel>
            <EditableText
              value={p.alias ?? ""}
              onSave={async (v) => {
                const outcome = await update({ alias: v });
                if (outcome.status === "error") alert(outcome.message);
              }}
              placeholder="se genera solo"
              className="text-xs"
            />
          </div>
          <div><FieldLabel>Función en la trama</FieldLabel><EditableArea value={p.plot_role ?? ""} onSave={(v) => update({ plot_role: v })} rows={2} placeholder="Por qué importa (es la pista 2, es el arma, es el regalo)…" /></div>
          <div className="flex gap-2">
            <div className="flex-1"><FieldLabel>Forma y tamaño</FieldLabel><EditableArea value={p.shape_size ?? ""} onSave={(v) => update({ shape_size: v })} rows={2} /></div>
            <div className="flex-1"><FieldLabel>Materiales</FieldLabel><EditableArea value={p.materials ?? ""} onSave={(v) => update({ materials: v })} rows={2} /></div>
          </div>
          <div><FieldLabel>Rasgo distintivo</FieldLabel><EditableText value={p.distinctive_trait ?? ""} onSave={(v) => update({ distinctive_trait: v })} className="text-xs" /></div>
          <div><FieldLabel>Estado</FieldLabel><EditableText value={p.state ?? ""} onSave={(v) => update({ state: v })} className="text-xs" /></div>
          {!!p.description && (
            <div><FieldLabel>Notas</FieldLabel><EditableArea value={p.description ?? ""} onSave={(v) => update({ description: v })} rows={2} /></div>
          )}
          <details>
            <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-muted-foreground">Avanzado: prompt bloqueado</summary>
            <EditableArea value={p.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} className="mt-1 font-mono text-[11px]" />
          </details>
        </div>
      </div>
    </div>
  );
}
