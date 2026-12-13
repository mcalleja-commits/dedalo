"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { Trash2 } from "lucide-react";
import { ElementImageSlot } from "./elements/ElementImageSlot";
import { ImproveWithAiButton } from "./elements/ImproveWithAiButton";
import { elementJobBusySince, elementJobLastSecs } from "./elements/elementJobs";
import type { SeriesLocation } from "@/lib/types";

/**
 * Ficha de una localización ya creada: campos editables (`update_location`), imagen maestra
 * (`generate_location_image`), hoja (`generate_location_sheet`) y ángulos extra ya generados
 * (`ref_image_urls`, si los hay) y "Mejorar con IA".
 */
export function LocationCard({ l }: { l: SeriesLocation }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  const update = (data: Record<string, unknown>) => runTool("update_location", { location_id: l.id, ...data });
  const openImage = (url: string, caption: string) => setLightbox({ src: url, caption: `${l.name} · ${caption}` });

  const imageSince = elementJobBusySince(jobs, "location", l.id, "image_url");
  const imageSecs = elementJobLastSecs(jobs, "location", l.id, "image_url");
  const sheetSince = elementJobBusySince(jobs, "location", l.id, "sheet_url");
  const sheetSecs = elementJobLastSecs(jobs, "location", l.id, "sheet_url");

  return (
    <div className="rounded-xl border border-border bg-card/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <EditableText value={l.name} onSave={(v) => update({ name: v })} className="font-semibold" />
        <div className="flex shrink-0 items-center gap-1.5">
          <ImproveWithAiButton entity="location" elementId={l.id} updateTool="update_location" idField="location_id" context={l.description} />
          <button
            onClick={async () => (await askConfirm({ title: "Borrar localización", message: `¿Borrar ${l.name}?`, confirmLabel: "Borrar" })) && runTool("delete_location", { location_id: l.id })}
            className="text-muted-foreground hover:text-red-400"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-[8rem_1fr] gap-3">
        <div className="space-y-2">
          <ElementImageSlot
            label="Generar imagen" aspect="aspect-video" imageUrl={l.image_url}
            busy={imageSince != null} since={imageSince} genSecs={imageSecs}
            onGenerate={() => void runTool("generate_location_image", { location_id: l.id })}
            onOpen={l.image_url ? () => openImage(l.image_url!, "imagen maestra") : undefined}
          />
          <ElementImageSlot
            label="Generar hoja" aspect="aspect-video" imageUrl={l.sheet_url}
            busy={sheetSince != null} since={sheetSince} genSecs={sheetSecs}
            disabled={!l.image_url} disabledReason="Necesita la imagen maestra primero"
            onGenerate={() => void runTool("generate_location_sheet", { location_id: l.id })}
            onOpen={l.sheet_url ? () => openImage(l.sheet_url!, "hoja") : undefined}
          />
          {(l.ref_image_urls ?? []).length > 0 && (
            <div className="grid grid-cols-2 gap-1">
              {l.ref_image_urls!.map((url, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={url} alt={`${l.name} · ángulo ${i + 1}`} onClick={() => openImage(url, `ángulo ${i + 1}`)} className="aspect-video w-full cursor-zoom-in rounded border border-border object-cover hover:opacity-80" />
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2">
          <div>
            <FieldLabel>Alias (@mención en el guion)</FieldLabel>
            <EditableText
              value={l.alias ?? ""}
              onSave={async (v) => {
                const outcome = await update({ alias: v });
                if (outcome.status === "error") alert(outcome.message);
              }}
              placeholder="se genera solo"
              className="text-xs"
            />
          </div>
          <div><FieldLabel>Tipo</FieldLabel>
            <select value={l.kind ?? ""} onChange={(e) => update({ kind: e.target.value || undefined })} className="w-full rounded-md border border-border bg-card px-2 py-1 text-xs outline-none">
              <option value="">— sin definir —</option>
              <option value="interior">Interior</option>
              <option value="exterior">Exterior</option>
            </select>
          </div>
          <div><FieldLabel>Descripción</FieldLabel><EditableArea value={l.description ?? ""} onSave={(v) => update({ description: v })} rows={3} placeholder="Arquitectura, materiales, mobiliario y atrezo fijo…" /></div>
          <div><FieldLabel>Época y estado</FieldLabel><EditableArea value={l.era_state ?? ""} onSave={(v) => update({ era_state: v })} rows={2} /></div>
          <div className="flex gap-2">
            <div className="flex-1"><FieldLabel>Luz por defecto</FieldLabel><EditableArea value={l.default_light ?? ""} onSave={(v) => update({ default_light: v })} rows={2} /></div>
            <div className="flex-1"><FieldLabel>Atmósfera</FieldLabel><EditableArea value={l.atmosphere ?? ""} onSave={(v) => update({ atmosphere: v })} rows={2} /></div>
          </div>
          <div><FieldLabel>Elementos fijos</FieldLabel><EditableArea value={l.fixed_elements ?? ""} onSave={(v) => update({ fixed_elements: v })} rows={2} /></div>
          <details>
            <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-muted-foreground">Avanzado: prompt bloqueado</summary>
            <EditableArea value={l.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} className="mt-1 font-mono text-[11px]" />
          </details>
        </div>
      </div>
    </div>
  );
}
