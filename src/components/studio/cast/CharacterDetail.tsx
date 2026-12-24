"use client";
import { Mic, Shirt, Trash2, User } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Drawer, MediaThumb } from "@/components/ui/primitives";
import type { Character } from "@/lib/types";
import { ElementImageSlot } from "../elements/ElementImageSlot";
import { ImproveWithAiButton } from "../elements/ImproveWithAiButton";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "../elements/WardrobeVariantsEditor";
import { elementSlotState } from "../elements/elementJobs";
import { CharacterVoice } from "./CharacterVoice";
import { REF_KIND_LABEL, lookCount, splitRole } from "./characterInfo";
import { AskDirectorButton, DetailSection, Field, Label, InlineArea, InlineInput, ReadOnlyValue, SelectInput, Thumb, guardedClose } from "./shared";

/**
 * Panel de detalle de un personaje (se abre al pulsar su tarjeta en «Reparto»). Todo pasa por las
 * MISMAS tools que el Director (`update_character`/`delete_character`/`generate_character_portrait`/
 * `generate_character_sheet`, vía `useStudio().runTool`, que pide confirmación del coste).
 * Orden: imágenes → vestuarios → ficha → voz → (Avanzado) detalles para la generación.
 */
export function CharacterDetail({ c, onClose }: { c: Character; onClose: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);
  const refs = useStudio((s) => s.graph?.character_refs?.[c.id]) ?? [];
  const advanced = useAdvanced();

  const update = (data: Record<string, unknown>) => runTool("update_character", { character_id: c.id, ...data });
  const updateChecked = async (data: Record<string, unknown>) => {
    const outcome = await update(data);
    if (outcome.status === "error") alert(outcome.message);
  };

  const isNarrator = c.kind === "narrator";
  const variants = c.wardrobe_variants ?? [];
  const variantInputs: WardrobeVariantInput[] = variants.map((v) => ({ name: v.name, wardrobe: v.wardrobe }));
  const { label: roleLabel } = splitRole(c.role);

  // Imagen base solo si no es la hoja (al guardar la hoja se copia también a `base_image_url`).
  const extraBase = c.base_image_url && c.base_image_url !== c.sheet_url && c.base_image_url !== c.portrait_url ? c.base_image_url : null;
  const others = [
    ...(extraBase ? [{ key: "base", url: extraBase, label: "Imagen de referencia", note: null as string | null }] : []),
    ...refs.map((r) => ({ key: r.id, url: r.url, label: REF_KIND_LABEL[r.kind] ?? r.kind, note: r.note ?? null })),
  ];

  // Galería navegable en el Lightbox: todas las imágenes del personaje, en el orden en que se ven.
  const gallery = [
    c.portrait_url && { src: c.portrait_url, caption: `${c.name} · retrato` },
    c.sheet_url && { src: c.sheet_url, caption: `${c.name} · hoja del personaje` },
    ...variants.filter((v) => v.sheet_url).map((v) => ({ src: v.sheet_url!, caption: `${c.name} · vestuario «${v.name}»` })),
    extraBase && { src: extraBase, caption: `${c.name} · imagen de referencia` },
    ...refs.map((r) => ({ src: r.url, caption: `${c.name} · referencia (${REF_KIND_LABEL[r.kind] ?? r.kind})` })),
  ].filter((x): x is { src: string; caption: string } => !!x);
  const open = (src: string) => {
    const index = Math.max(0, gallery.findIndex((g) => g.src === src));
    const item = gallery[index] ?? { src, caption: c.name };
    setLightbox({ src: item.src, caption: item.caption, items: gallery, index });
  };

  const portrait = elementSlotState(jobs, "character", c.id, "portrait_url");
  const sheet = elementSlotState(jobs, "character", c.id, "sheet_url");

  const remove = async () => {
    const ok = await askConfirm({
      title: "Borrar personaje",
      message: `¿Seguro que quieres borrar a ${c.name}? Se perderán su ficha, sus imágenes y su voz. No se puede deshacer.`,
      confirmLabel: "Borrar",
    });
    if (!ok) return;
    const outcome = await runTool("delete_character", { character_id: c.id });
    if (outcome.status !== "error") onClose();
  };

  const removeVariant = async (name: string) => {
    if (!name.trim()) return true;
    const ok = await askConfirm({ title: "Quitar vestuario", message: `¿Quitar el vestuario «${name}» de ${c.name}, con su hoja?`, confirmLabel: "Quitar" });
    if (!ok) return false;
    await update({ remove_wardrobe_variants: [name] });
    return true;
  };

  const subtitle = [isNarrator ? "Narrador · voz en off" : roleLabel, !isNarrator && c.age != null ? `${c.age} años` : null].filter(Boolean).join(" · ");

  return (
    <Drawer
      open
      onClose={guardedClose(onClose)}
      width={760}
      title={c.name}
      subtitle={subtitle || undefined}
      footer={
        <div className="flex items-center gap-2">
          <ImproveWithAiButton entity="character" elementId={c.id} updateTool="update_character" idField="character_id" context={c.description} />
          <Button variant="ghost" className="ml-auto h-9 text-danger hover:bg-danger/10 hover:text-danger" onClick={() => void remove()}>
            <Trash2 /> Borrar personaje
          </Button>
        </div>
      }
    >
      <div className="space-y-6 pb-2">
        {!isNarrator && (
          <DetailSection title="Imágenes" description="Pulsa una imagen para verla en grande.">
            {/* Mismo alto: retrato 3:4 y hoja 16:9 → anchos 27:64. */}
            <div className="grid grid-cols-[27fr_64fr] items-start gap-4">
              <ElementImageSlot
                title="Retrato"
                hint="Su imagen principal"
                layout="stack"
                ratio="3/4"
                icon={<User />}
                imageUrl={c.portrait_url}
                state={portrait}
                onGenerate={() => void runTool("generate_character_portrait", { character_id: c.id })}
                onOpen={c.portrait_url ? () => open(c.portrait_url!) : undefined}
              />
              <ElementImageSlot
                title="Hoja del personaje"
                hint="Todas sus vistas, con el vestuario principal"
                layout="stack"
                ratio="16/9"
                imageUrl={c.sheet_url}
                state={sheet}
                disabled={!c.portrait_url}
                disabledReason="Primero hace falta el retrato"
                onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id })}
                onOpen={c.sheet_url ? () => open(c.sheet_url!) : undefined}
              />
            </div>
            {others.length > 0 && (
              <div className="mt-5">
                <Label>Otras imágenes de referencia</Label>
                <div className="grid grid-cols-4 gap-3">
                  {others.map((o) => (
                    <figure key={o.key} className="min-w-0">
                      <Thumb src={o.url} alt={o.label} onClick={() => open(o.url)} />
                      <figcaption className="mt-1 truncate text-xs text-muted-foreground" title={o.note ?? undefined}>
                        {o.label}
                        {advanced && o.note ? ` · ${o.note}` : ""}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </DetailSection>
        )}

        {!isNarrator && (
          <DetailSection
            title="Vestuarios"
            description={
              variants.length
                ? `${lookCount(c)} vestuarios: el principal (en la hoja de arriba) y ${variants.length} más. El Director elige cuál lleva en cada clip.`
                : "Solo tiene el vestuario principal."
            }
            action={
              !advanced ? <AskDirectorButton compact text={`Añade a ${c.name} un vestuario nuevo: `}>Pedir otro vestuario</AskDirectorButton> : undefined
            }
          >
            {variants.length > 0 && (
              <div className="grid grid-cols-2 gap-4">
                {variants.map((v) => (
                  <ElementImageSlot
                    key={v.name}
                    title={v.name}
                    ratio="16/9"
                    icon={<Shirt />}
                    imageUrl={v.sheet_url}
                    state={elementSlotState(jobs, "character", c.id, "sheet_url", v.name)}
                    disabled={!c.portrait_url}
                    disabledReason="Primero hace falta el retrato"
                    generateLabel="Generar hoja"
                    onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id, wardrobe_variant_name: v.name })}
                    onOpen={v.sheet_url ? () => open(v.sheet_url!) : undefined}
                  />
                ))}
              </div>
            )}
            {advanced && (
              <div className="mt-4 space-y-4">
                <Field label="Vestuario principal (inglés)">
                  <InlineArea value={c.wardrobe ?? ""} onSave={(v) => update({ wardrobe: v })} mono />
                </Field>
                <WardrobeVariantsEditor
                  key={JSON.stringify(variantInputs)}
                  label="Otros vestuarios (descripción en inglés)"
                  value={variantInputs}
                  onChange={(v) => update({ wardrobe_variants: v })}
                  onRemove={removeVariant}
                />
              </div>
            )}
          </DetailSection>
        )}

        <DetailSection title="Ficha">
          <div className="space-y-4">
            <div className={isNarrator ? "" : "grid grid-cols-[minmax(0,1fr)_96px_144px] gap-3"}>
              <Field label="Nombre">
                <InlineInput value={c.name} onSave={(v) => v.trim() && update({ name: v.trim() })} />
              </Field>
              {!isNarrator && (
                <>
                  <Field label="Edad">
                    <InlineInput
                      value={c.age != null ? String(c.age) : ""}
                      inputMode="numeric"
                      placeholder="—"
                      onSave={(v) => {
                        const n = v.trim() ? Number(v) : null;
                        if (n == null || Number.isFinite(n)) void update({ age: n });
                      }}
                      className="tabular-nums"
                    />
                  </Field>
                  <Field label="Sexo">
                    <SelectInput
                      value={c.gender ?? ""}
                      onChange={(v) => void update({ gender: v || null })}
                      options={[
                        { value: "", label: "Sin indicar" },
                        { value: "female", label: "Mujer" },
                        { value: "male", label: "Hombre" },
                      ]}
                    />
                  </Field>
                </>
              )}
            </div>
            {!isNarrator && (
              <Field label="Papel en la historia">
                <InlineArea value={c.role ?? ""} onSave={(v) => update({ role: v })} placeholder="Protagonista, antagonista, secundario… y qué hace en la trama" />
              </Field>
            )}
            <Field label={isNarrator ? "Personalidad (opcional)" : "Personalidad y deseo"}>
              <InlineArea value={c.personality ?? ""} onSave={(v) => update({ personality: v })} placeholder="Cómo es y qué quiere conseguir" />
            </Field>
            {!isNarrator && (!!c.description || advanced) && (
              <Field label="Notas">
                <InlineArea value={c.description ?? ""} onSave={(v) => update({ description: v })} />
              </Field>
            )}
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-card/40 px-3 py-2.5 transition hover:border-primary/40">
              <input
                type="checkbox"
                checked={isNarrator}
                onChange={(e) => void updateChecked({ kind: e.target.checked ? "narrator" : "character" })}
                className="mt-0.5 size-4 accent-[var(--primary)]"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <Mic className="size-3.5 text-muted-foreground" /> Es el narrador
                </span>
                <span className="block text-xs text-muted-foreground">Voz en off que cuenta la historia: no sale en imagen.</span>
              </span>
            </label>
          </div>
        </DetailSection>

        <CharacterVoice c={c} />

        {advanced && (
          <DetailSection title="Detalles para la generación" description="Solo en modo Avanzado. Van en inglés: es lo que recibe el modelo de imagen.">
            <div className="space-y-4">
              <Field label="Alias (@mención en el guion)" hint="Minúsculas, sin espacios. Se genera solo si lo dejas vacío.">
                <InlineInput value={c.alias ?? ""} onSave={(v) => updateChecked({ alias: v })} placeholder="se genera solo" mono />
              </Field>
              {!isNarrator && (
                <>
                  <Field label="Rostro">
                    <InlineArea value={c.face ?? ""} onSave={(v) => update({ face: v })} mono />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Pelo">
                      <InlineArea value={c.hair ?? ""} onSave={(v) => update({ hair: v })} mono />
                    </Field>
                    <Field label="Complexión">
                      <InlineArea value={c.build ?? ""} onSave={(v) => update({ build: v })} mono />
                    </Field>
                  </div>
                  <Field label="Rasgo distintivo">
                    <InlineArea value={c.distinctive_trait ?? ""} onSave={(v) => update({ distinctive_trait: v })} mono />
                  </Field>
                  <Field label="Prompt bloqueado">
                    <InlineArea value={c.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} mono />
                  </Field>
                </>
              )}
              {c.image_prompt && (
                <Field label="Prompt de la imagen base">
                  <ReadOnlyValue mono={false}>{c.image_prompt}</ReadOnlyValue>
                </Field>
              )}
              {c.avatar_clip_url && (
                <Field label="Clip de avatar">
                  <div className="w-40">
                    <MediaThumb video={c.avatar_clip_url} ratio="9/16" />
                  </div>
                </Field>
              )}
              <Field label="Id">
                <ReadOnlyValue>{c.id}</ReadOnlyValue>
              </Field>
            </div>
          </DetailSection>
        )}
      </div>
    </Drawer>
  );
}
