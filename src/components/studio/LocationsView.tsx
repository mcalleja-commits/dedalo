"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { Plus, Trash2, Sparkles, MapPin, Loader2 } from "lucide-react";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs } from "@/lib/jobTime";
import type { SeriesLocation } from "@/lib/types";

export function LocationsView() {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  const isImageJob = (j: (typeof jobs)[number], locationId: string) =>
    j.kind === "image" && (j.payload as { location_id?: string })?.location_id === locationId;

  const busySince = (locationId: string): number | null => {
    const j = jobs.find((j) => (j.status === "pending" || j.status === "running") && isImageJob(j, locationId));
    return j ? new Date(j.created_at).getTime() : null;
  };

  // Tiempo real que tardó la última imagen generada de esta localización (job done).
  const lastImageSecs = (locationId: string): number | null => {
    const done = jobs
      .filter((j) => j.status === "done" && isImageJob(j, locationId))
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
    return done ? jobDurationSecs(done) : null;
  };

  const generate = async (l: SeriesLocation) => {
    const ok = await askConfirm({
      title: `Generar imagen de ${l.name}`,
      message: `Se encolará la imagen de la localización (~$0.075). ¿Continuar?`,
      confirmLabel: "Generar",
    });
    if (!ok) return;
    await mutate("job", "create", {
      data: {
        kind: "image",
        model: null,
        payload: {
          // Las localizaciones no tienen por qué ser verticales: encuadre libre según el prompt.
          prompt: l.image_prompt || `Cinematic photorealistic establishing shot of ${l.name}: ${l.description ?? ""}`,
          generation_mode: "t2v",
          aspect_ratio: "16:9",
          location_id: l.id,
        },
      },
    });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-bold"><MapPin className="size-5 text-primary" /> Localizaciones ({graph.locations.length})</h1>
        <button onClick={() => mutate("location", "create", { data: { name: "Nueva localización" } })} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary hover:text-primary"><Plus className="size-4" /> Añadir</button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {graph.locations.map((l) => {
          const since = busySince(l.id);
          const busy = since != null;
          const genSecs = lastImageSecs(l.id);
          return (
            <div key={l.id} className="flex gap-3 rounded-xl border border-border bg-card/40 p-3">
              <div className="w-32 shrink-0">
                <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-background/60">
                  {l.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={l.image_url}
                      alt={l.name}
                      onClick={() => setLightbox({ src: l.image_url!, caption: l.name })}
                      className="h-full w-full cursor-zoom-in object-cover transition hover:opacity-90"
                    />
                  ) : (
                    <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin imagen</div>
                  )}
                  {busy && <ProcessingOverlay since={since ?? undefined} />}
                </div>
                <button
                  onClick={() => void generate(l)}
                  disabled={busy}
                  title="Encola la generación de la imagen (tiene coste)"
                  className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-primary/60 px-1.5 py-1 text-[10px] text-primary hover:bg-primary/10 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                  {busy ? "Procesando…" : "Generar imagen"}
                </button>
                {!busy && genSecs != null && l.image_url && (
                  <div className="mt-1 text-center text-[9px] text-muted-foreground/70">⚡ generada en {genSecs}s</div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <EditableText value={l.name} onSave={(v) => mutate("location", "update", { id: l.id, data: { name: v } })} className="font-semibold" />
                  <button onClick={async () => (await askConfirm({ title: "Borrar localización", message: `¿Borrar ${l.name}?`, confirmLabel: "Borrar" })) && mutate("location", "delete", { id: l.id })} className="shrink-0 text-muted-foreground hover:text-red-400"><Trash2 className="size-3.5" /></button>
                </div>
                <div className="mt-2"><FieldLabel>Descripción</FieldLabel><EditableArea value={l.description ?? ""} onSave={(v) => mutate("location", "update", { id: l.id, data: { description: v } })} rows={3} placeholder="Atmósfera, luz, detalles…" /></div>
                <div className="mt-2"><FieldLabel>Prompt de imagen</FieldLabel><EditableArea value={l.image_prompt ?? ""} onSave={(v) => mutate("location", "update", { id: l.id, data: { image_prompt: v } })} rows={3} placeholder="Prompt literal (EN, cinematográfico) para generar la imagen." /></div>
              </div>
            </div>
          );
        })}
        {graph.locations.length === 0 && <div className="text-sm text-muted-foreground">Sin localizaciones. Añádelas o pídeselas al Director.</div>}
      </div>
    </div>
  );
}
