"use client";
import { Package, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/primitives";
import type { Prop } from "@/lib/types";
import { ElementImageSlot } from "../elements/ElementImageSlot";
import { ImproveWithAiButton } from "../elements/ImproveWithAiButton";
import { elementSlotState } from "../elements/elementJobs";
import { DetailSection, Field, InlineArea, InlineInput, ReadOnlyValue, guardedClose } from "../cast/shared";

/**
 * Panel de detalle de un objeto: imagen principal (`generate_prop_image`), hoja
 * (`generate_prop_sheet`), ficha en castellano (`update_prop`) y, en Avanzado, alias y prompt bloqueado.
 */
export function PropDetail({ p, onClose }: { p: Prop; onClose: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);
  const advanced = useAdvanced();

  const update = (data: Record<string, unknown>) => runTool("update_prop", { prop_id: p.id, ...data });
  const gallery = [
    p.image_url && { src: p.image_url, caption: `${p.name} · imagen principal` },
    p.sheet_url && { src: p.sheet_url, caption: `${p.name} · hoja del objeto` },
  ].filter((x): x is { src: string; caption: string } => !!x);
  const open = (src: string) => {
    const index = Math.max(0, gallery.findIndex((g) => g.src === src));
    setLightbox({ src: gallery[index]?.src ?? src, caption: gallery[index]?.caption, items: gallery, index });
  };

  const image = elementSlotState(jobs, "prop", p.id, "image_url");
  const sheet = elementSlotState(jobs, "prop", p.id, "sheet_url");

  const remove = async () => {
    const ok = await askConfirm({ title: "Borrar objeto", message: `¿Seguro que quieres borrar «${p.name}»? Se perderán su ficha y sus imágenes. No se puede deshacer.`, confirmLabel: "Borrar" });
    if (!ok) return;
    const outcome = await runTool("delete_prop", { prop_id: p.id });
    if (outcome.status !== "error") onClose();
  };

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={760}
      title={p.name}
      subtitle="Objeto"
      footer={
        <div className="flex items-center gap-2">
          <ImproveWithAiButton entity="prop" elementId={p.id} updateTool="update_prop" idField="prop_id" context={p.description} />
          <Button variant="ghost" className="ml-auto h-9 text-danger hover:bg-danger/10 hover:text-danger" onClick={() => void remove()}>
            <Trash2 /> Borrar objeto
          </Button>
        </div>
      }
    >
      <div className="space-y-6 pb-2">
        <DetailSection title="Imágenes" description="Pulsa una imagen para verla en grande.">
          {/* Mismo alto: imagen 1:1 y hoja 4:3 → anchos 3:4. */}
          <div className="grid grid-cols-[3fr_4fr] items-start gap-4">
            <ElementImageSlot
              title="Imagen principal"
              hint="Su vista principal"
              ratio="1/1"
              icon={<Package />}
              imageUrl={p.image_url}
              state={image}
              onGenerate={() => void runTool("generate_prop_image", { prop_id: p.id })}
              onOpen={p.image_url ? () => open(p.image_url!) : undefined}
            />
            <ElementImageSlot
              title="Hoja del objeto"
              hint="Varias vistas del mismo objeto"
              ratio="4/3"
              imageUrl={p.sheet_url}
              state={sheet}
              disabled={!p.image_url}
              disabledReason="Primero hace falta la imagen principal"
              onGenerate={() => void runTool("generate_prop_sheet", { prop_id: p.id })}
              onOpen={p.sheet_url ? () => open(p.sheet_url!) : undefined}
            />
          </div>
        </DetailSection>

        <DetailSection title="Ficha">
          <div className="space-y-4">
            <Field label="Nombre">
              <InlineInput value={p.name} onSave={(v) => v.trim() && update({ name: v.trim() })} />
            </Field>
            <Field label="Función en la trama">
              <InlineArea value={p.plot_role ?? ""} onSave={(v) => update({ plot_role: v })} placeholder="Por qué importa (es la pista 2, es el arma, es el regalo)…" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Forma y tamaño">
                <InlineArea value={p.shape_size ?? ""} onSave={(v) => update({ shape_size: v })} />
              </Field>
              <Field label="Materiales">
                <InlineArea value={p.materials ?? ""} onSave={(v) => update({ materials: v })} />
              </Field>
            </div>
            <Field label="Rasgo distintivo">
              <InlineArea value={p.distinctive_trait ?? ""} onSave={(v) => update({ distinctive_trait: v })} placeholder="Lo que lo hace reconocible" />
            </Field>
            <Field label="Estado">
              <InlineArea value={p.state ?? ""} onSave={(v) => update({ state: v })} placeholder="Nuevo, gastado, roto…" />
            </Field>
            {!!p.description && (
              <Field label="Notas">
                <InlineArea value={p.description ?? ""} onSave={(v) => update({ description: v })} />
              </Field>
            )}
          </div>
        </DetailSection>

        {advanced && (
          <DetailSection title="Detalles para la generación" description="Solo en modo Avanzado.">
            <div className="space-y-4">
              <Field label="Alias (@mención en el guion)" hint="Minúsculas, sin espacios. Se genera solo si lo dejas vacío.">
                <InlineInput
                  value={p.alias ?? ""}
                  mono
                  placeholder="se genera solo"
                  onSave={async (v) => {
                    const outcome = await update({ alias: v });
                    if (outcome.status === "error") alert(outcome.message);
                  }}
                />
              </Field>
              <Field label="Prompt bloqueado (inglés)">
                <InlineArea value={p.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} mono />
              </Field>
              {p.image_prompt && (
                <Field label="Prompt de la imagen">
                  <ReadOnlyValue mono={false}>{p.image_prompt}</ReadOnlyValue>
                </Field>
              )}
              <Field label="Id">
                <ReadOnlyValue>{p.id}</ReadOnlyValue>
              </Field>
            </div>
          </DetailSection>
        )}
      </div>
    </Drawer>
  );
}
