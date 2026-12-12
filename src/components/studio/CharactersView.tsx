"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { VOICES } from "@/lib/voices";
import { Plus, Trash2, Sparkles, Users, Loader2 } from "lucide-react";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs } from "@/lib/jobTime";
import type { Character } from "@/lib/types";

export function CharactersView() {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  // Abre el Lightbox con el conjunto de imágenes del personaje, posicionado en la que se clicó.
  const openGallery = (name: string, images: { url: string; caption: string }[], start: number) => {
    const items = images.map((im) => ({ src: im.url, caption: `${name} · ${im.caption}` }));
    setLightbox({ src: items[start].src, caption: items[start].caption, items, index: start });
  };

  const isImageJob = (j: (typeof jobs)[number], characterId: string) =>
    j.kind === "image" && (j.payload as { character_id?: string })?.character_id === characterId;

  // Devuelve el created_at (ms) del job de imagen activo de este personaje, o null si no hay.
  // Se calcula contra created_at (persistido en BD), así el cronómetro sobrevive a recargas:
  // el polling repuebla `jobs` al montar y el overlay recalcula el tiempo transcurrido.
  const busySince = (characterId: string): number | null => {
    const j = jobs.find((j) => (j.status === "pending" || j.status === "running") && isImageJob(j, characterId));
    return j ? new Date(j.created_at).getTime() : null;
  };

  // Tiempo REAL que tardó la última imagen generada de este personaje (job done): created_at → updated_at.
  const lastImageSecs = (characterId: string): number | null => {
    const done = jobs
      .filter((j) => j.status === "done" && isImageJob(j, characterId))
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
    return done ? jobDurationSecs(done) : null;
  };

  const generate = async (c: Character) => {
    const ok = await askConfirm({
      title: `Generar imagen de ${c.name}`,
      message: `Se encolará la imagen base (~$0.075). Para la hoja completa de referencias (cara, perfil, cuerpo), pídeselo al Director. ¿Continuar?`,
      confirmLabel: "Generar",
    });
    if (!ok) return;
    await mutate("job", "create", {
      data: {
        kind: "image",
        model: null,
        payload: {
          // Hoja de personaje: apaisada, varios ángulos (frontal, 3/4, perfil) y cuerpo entero en un fotograma.
          // No tiene por qué ser vertical; el encuadre lo manda el image_prompt si existe.
          prompt: c.image_prompt || `Character reference sheet, photorealistic film still of ${c.name}: ${c.description ?? ""}. Several angles (front, 3/4, profile) and a full-body shot in one frame, consistent face and wardrobe, neutral studio background.`,
          generation_mode: "t2v",
          aspect_ratio: "16:9",
          character_id: c.id,
        },
      },
    });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-bold"><Users className="size-5 text-primary" /> Personajes ({graph.characters.length})</h1>
        <button onClick={() => mutate("character", "create", { data: { name: "Nuevo personaje" } })} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary hover:text-primary"><Plus className="size-4" /> Añadir</button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {graph.characters.map((c) => {
          const since = busySince(c.id);
          const busy = since != null;
          const genSecs = lastImageSecs(c.id);
          const images: { url: string; caption: string }[] = [
            ...(c.base_image_url ? [{ url: c.base_image_url, caption: "base" }] : []),
            ...(graph.character_refs?.[c.id] ?? []).map((r) => ({ url: r.url, caption: r.note ?? r.kind })),
          ];
          return (
            <div key={c.id} className="flex gap-3 rounded-xl border border-border bg-card/40 p-3">
              {/* Imagen base + rejilla de referencias. Al clicar se abre el modal con todo el conjunto navegable. */}
              <div className="w-28 shrink-0 space-y-1.5">
                <div className="relative flex aspect-[9/16] items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-background/60">
                  {images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={images[0].url}
                      alt={`${c.name} · ${images[0].caption}`}
                      onClick={() => openGallery(c.name, images, 0)}
                      className="h-full w-full cursor-zoom-in object-cover transition hover:opacity-90"
                    />
                  ) : (
                    <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin imagen</div>
                  )}
                  {busy && <ProcessingOverlay since={since ?? undefined} />}
                </div>

                {images.length > 1 && (
                  <div className="grid grid-cols-3 gap-1">
                    {images.slice(1).map((img, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={i}
                        src={img.url}
                        alt={`${c.name} · ${img.caption}`}
                        title={img.caption}
                        onClick={() => openGallery(c.name, images, i + 1)}
                        className="aspect-square w-full cursor-zoom-in rounded border border-border object-cover transition hover:opacity-80"
                      />
                    ))}
                  </div>
                )}

                {!busy && genSecs != null && images.length > 0 && (
                  <div className="text-center text-[9px] text-muted-foreground/70">⚡ generada en {genSecs}s</div>
                )}

                <button
                  onClick={() => void generate(c)}
                  disabled={busy}
                  title="Encola la generación de la imagen base (tiene coste)"
                  className="flex w-full items-center justify-center gap-1 rounded-md border border-primary/60 px-1.5 py-1 text-[10px] text-primary hover:bg-primary/10 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                  {busy ? "Procesando…" : "Generar imagen"}
                </button>
              </div>
              {/* Ficha */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <EditableText value={c.name} onSave={(v) => mutate("character", "update", { id: c.id, data: { name: v } })} className="font-semibold" />
                  <button onClick={async () => (await askConfirm({ title: "Borrar personaje", message: `¿Borrar a ${c.name}?`, confirmLabel: "Borrar" })) && mutate("character", "delete", { id: c.id })} className="shrink-0 text-muted-foreground hover:text-red-400"><Trash2 className="size-3.5" /></button>
                </div>
                <div className="mt-1 flex gap-2">
                  <div className="w-16"><FieldLabel>Edad</FieldLabel><EditableText value={c.age != null ? String(c.age) : ""} onSave={(v) => mutate("character", "update", { id: c.id, data: { age: v ? Number(v) : null } })} className="text-xs" /></div>
                  <div className="flex-1"><FieldLabel>Rol</FieldLabel><EditableText value={c.role ?? ""} onSave={(v) => mutate("character", "update", { id: c.id, data: { role: v } })} placeholder="protagonista…" className="text-xs" /></div>
                </div>
                <div className="mt-2">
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
                <div className="mt-2"><FieldLabel>Biblia física / personalidad</FieldLabel><EditableArea value={c.description ?? ""} onSave={(v) => mutate("character", "update", { id: c.id, data: { description: v } })} rows={4} placeholder="Descripción consistente para generar la imagen siempre igual…" /></div>
                <div className="mt-2"><FieldLabel>Prompt de imagen</FieldLabel><EditableArea value={c.image_prompt ?? ""} onSave={(v) => mutate("character", "update", { id: c.id, data: { image_prompt: v } })} rows={3} placeholder="Prompt literal (EN, cinematográfico 9:16) para generar la imagen base." /></div>
              </div>
            </div>
          );
        })}
        {graph.characters.length === 0 && <div className="text-sm text-muted-foreground">Sin personajes. Añádelos o pídeselos al Director.</div>}
      </div>
    </div>
  );
}
