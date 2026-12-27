"use client";
import { MapPin, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/primitives";
import type { SeriesLocation } from "@/lib/types";
import { ElementImageSlot } from "../elements/ElementImageSlot";
import { ImproveWithAiButton } from "../elements/ImproveWithAiButton";
import { elementSlotState } from "../elements/elementJobs";
import { DetailSection, Field, InlineArea, InlineInput, ReadOnlyValue, SelectInput, Thumb, guardedClose } from "../cast/shared";
import { LOCATION_KIND_LABEL } from "../LocationCard";

/**
 * Panel de detalle de una localización: imagen principal (`generate_location_image`), hoja
 * (`generate_location_sheet`), ángulos extra (`ref_image_urls`), ficha en castellano
 * (`update_location`) y, en Avanzado, alias y prompt bloqueado.
 */
export function LocationDetail({ l, onClose }: { l: SeriesLocation; onClose: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);
  const advanced = useAdvanced();

  const update = (data: Record<string, unknown>) => runTool("update_location", { location_id: l.id, ...data });
  const angles = l.ref_image_urls ?? [];
  const gallery = [
    l.image_url && { src: l.image_url, caption: `${l.name} · imagen principal` },
    l.sheet_url && { src: l.sheet_url, caption: `${l.name} · hoja de la localización` },
    ...angles.map((src, i) => ({ src, caption: `${l.name} · ángulo ${i + 1}` })),
  ].filter((x): x is { src: string; caption: string } => !!x);
  const open = (src: string) => {
    const index = Math.max(0, gallery.findIndex((g) => g.src === src));
    setLightbox({ src: gallery[index]?.src ?? src, caption: gallery[index]?.caption, items: gallery, index });
  };

  const image = elementSlotState(jobs, "location", l.id, "image_url");
  const sheet = elementSlotState(jobs, "location", l.id, "sheet_url");

  const remove = async () => {
    const ok = await askConfirm({ title: "Borrar localización", message: `¿Seguro que quieres borrar «${l.name}»? Se perderán su ficha y sus imágenes. No se puede deshacer.`, confirmLabel: "Borrar" });
    if (!ok) return;
    const outcome = await runTool("delete_location", { location_id: l.id });
    if (outcome.status !== "error") onClose();
  };

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={760}
      title={l.name}
      subtitle={l.kind ? LOCATION_KIND_LABEL[l.kind] : "Localización"}
      footer={
        <div className="flex items-center gap-2">
          <ImproveWithAiButton entity="location" elementId={l.id} updateTool="update_location" idField="location_id" context={l.description} />
          <Button variant="ghost" className="ml-auto h-9 text-danger hover:bg-danger/10 hover:text-danger" onClick={() => void remove()}>
            <Trash2 /> Borrar localización
          </Button>
        </div>
      }
    >
      <div className="space-y-6 pb-2">
        <DetailSection title="Imágenes" description="Pulsa una imagen para verla en grande.">
          <div className="grid grid-cols-2 items-start gap-4">
            <ElementImageSlot
              title="Imagen principal"
              hint="Su vista principal"
              ratio="16/9"
              icon={<MapPin />}
              imageUrl={l.image_url}
              state={image}
              onGenerate={() => void runTool("generate_location_image", { location_id: l.id })}
              onOpen={l.image_url ? () => open(l.image_url!) : undefined}
            />
            <ElementImageSlot
              title="Hoja de la localización"
              hint="Varios ángulos del mismo sitio"
              ratio="16/9"
              imageUrl={l.sheet_url}
              state={sheet}
              disabled={!l.image_url}
              disabledReason="Primero hace falta la imagen principal"
              onGenerate={() => void runTool("generate_location_sheet", { location_id: l.id })}
              onOpen={l.sheet_url ? () => open(l.sheet_url!) : undefined}
            />
          </div>
          {angles.length > 0 && (
            <div className="mt-4 grid grid-cols-4 gap-3">
              {angles.map((url, i) => (
                <figure key={url} className="min-w-0">
                  <Thumb src={url} ratio="16/9" alt={`${l.name} · ángulo ${i + 1}`} onClick={() => open(url)} />
                  <figcaption className="mt-1 text-xs text-muted-foreground">Ángulo {i + 1}</figcaption>
                </figure>
              ))}
            </div>
          )}
        </DetailSection>

        <DetailSection title="Ficha">
          <div className="space-y-4">
            <div className="grid grid-cols-[minmax(0,1fr)_160px] gap-3">
              <Field label="Nombre">
                <InlineInput value={l.name} onSave={(v) => v.trim() && update({ name: v.trim() })} />
              </Field>
              <Field label="Tipo">
                <SelectInput
                  value={l.kind ?? ""}
                  onChange={(v) => void update({ kind: v || undefined })}
                  options={[
                    { value: "", label: "Sin indicar" },
                    { value: "interior", label: "Interior" },
                    { value: "exterior", label: "Exterior" },
                  ]}
                />
              </Field>
            </div>
            <Field label="Descripción">
              <InlineArea value={l.description ?? ""} onSave={(v) => update({ description: v })} rows={3} placeholder="Arquitectura, materiales, mobiliario y atrezo fijo…" />
            </Field>
            <Field label="Época y estado">
              <InlineArea value={l.era_state ?? ""} onSave={(v) => update({ era_state: v })} placeholder="Año, desgaste, decoración…" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Luz">
                <InlineArea value={l.default_light ?? ""} onSave={(v) => update({ default_light: v })} placeholder="De dónde viene y cómo es" />
              </Field>
              <Field label="Atmósfera">
                <InlineArea value={l.atmosphere ?? ""} onSave={(v) => update({ atmosphere: v })} placeholder="Sonido, sensación, aire…" />
              </Field>
            </div>
            <Field label="Elementos fijos" hint="Lo que tiene que aparecer siempre que se vea este sitio.">
              <InlineArea value={l.fixed_elements ?? ""} onSave={(v) => update({ fixed_elements: v })} />
            </Field>
            <Field
              label="Disposición fija"
              hint="Una frase mirando la hoja: dónde está cada cosa (puerta, ventana, mesa…). Va en cada clip para que no se mueva entre planos."
            >
              <InlineArea
                value={l.layout ?? ""}
                onSave={(v) => update({ layout: v })}
                rows={2}
                placeholder="Puerta metálica en la pared opuesta a la ventana redonda; mesa de cobre delante de la ventana…"
              />
            </Field>
          </div>
        </DetailSection>

        {advanced && (
          <DetailSection title="Detalles para la generación" description="Solo en modo Avanzado.">
            <div className="space-y-4">
              <Field label="Alias (@mención en el guion)" hint="Minúsculas, sin espacios. Se genera solo si lo dejas vacío.">
                <InlineInput
                  value={l.alias ?? ""}
                  mono
                  placeholder="se genera solo"
                  onSave={async (v) => {
                    const outcome = await update({ alias: v });
                    if (outcome.status === "error") alert(outcome.message);
                  }}
                />
              </Field>
              <Field label="Prompt bloqueado (inglés)">
                <InlineArea value={l.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} mono />
              </Field>
              {l.image_prompt && (
                <Field label="Prompt de la imagen">
                  <ReadOnlyValue mono={false}>{l.image_prompt}</ReadOnlyValue>
                </Field>
              )}
              <Field label="Id">
                <ReadOnlyValue>{l.id}</ReadOnlyValue>
              </Field>
            </div>
          </DetailSection>
        )}
      </div>
    </Drawer>
  );
}
