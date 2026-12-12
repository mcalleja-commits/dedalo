"use client";
import { useEffect, useMemo, useState } from "react";
import { useStudio } from "@/lib/store";
import { Section } from "./fields";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { Clapperboard, Plus, Sparkles, Loader2, RotateCcw, X } from "lucide-react";
import {
  collectSceneReferences, buildTechnicalPrompt, sceneDurationSecs, suggestedMode, MODE_LABELS,
  type SceneRef,
} from "@/lib/production";
import type { StoryNode, GenerationMode } from "@/lib/types";
import type { ProviderCapabilities, ModelCapabilities } from "@/lib/providers/types";

interface AllCapabilities {
  video: (ProviderCapabilities | null)[];
  image: (ProviderCapabilities | null)[];
  audio: (ProviderCapabilities | null)[];
}

// Modos que ofrecemos SIEMPRE en el selector (el usuario decide; el nº de referencias solo fija el default).
const MODE_ORDER: GenerationMode[] = ["r2v", "first_last", "i2v", "t2v"];

export function ProductionPanel({ node, wide }: { node: StoryNode; wide?: boolean }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);

  const shots = useMemo(
    () => graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index),
    [graph.shots, node.id],
  );

  // Referencias subidas a mano en esta sesión (URL). La subida de ficheros llegará en una fase 2.
  const [uploads, setUploads] = useState<SceneRef[]>([]);
  const [newRef, setNewRef] = useState("");

  const refs = useMemo(() => collectSceneReferences(graph, node, uploads), [graph, node, uploads]);

  // Settings (estado local; su persistencia en el nodo llegará en una fase 2).
  const [provider, setProvider] = useState("grok");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<GenerationMode>(suggestedMode(refs.length));
  const [resolution, setResolution] = useState("720p");
  const [duration, setDuration] = useState(sceneDurationSecs(shots));
  const [caps, setCaps] = useState<AllCapabilities | null>(null);

  // Override manual del prompt compilado (null = sincronizado con la estructura y el modo).
  const [promptOverride, setPromptOverride] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/providers/capabilities").then((r) => r.json()).then(setCaps).catch(() => {});
  }, []);

  // Job de vídeo a nivel escena en curso (sin shot_id): cronometra la espera.
  const activeJob = jobs.find((j) => (j.status === "pending" || j.status === "running") && j.node_id === node.id && !j.shot_id && j.kind === "video");
  const busy = !!activeJob;
  const since = activeJob ? new Date(activeJob.created_at).getTime() : undefined;

  // Proveedores de vídeo disponibles, con XAI Grok primero.
  const videoProviders = useMemo(() => {
    const list = (caps?.video.filter((p) => p !== null) ?? []) as ProviderCapabilities[];
    return [...list].sort((a, b) => (a.provider === "grok" ? -1 : b.provider === "grok" ? 1 : 0));
  }, [caps]);

  const providerCaps = useMemo(() => {
    if (!caps) return null;
    return videoProviders.find((p) => p.provider === provider) ?? videoProviders[0] ?? null;
  }, [caps, provider, videoProviders]);

  const modelCaps: ModelCapabilities | null = useMemo(() => {
    if (!providerCaps) return null;
    return providerCaps.models.find((m) => m.model === model) ?? providerCaps.models[0] ?? null;
  }, [providerCaps, model]);

  // Modos realmente soportados por el modelo elegido (orden estable). Fallback: todos.
  const availableModes = useMemo(() => {
    const set = modelCaps?.generation_modes?.length ? modelCaps.generation_modes : MODE_ORDER;
    return MODE_ORDER.filter((m) => set.includes(m));
  }, [modelCaps]);

  // Si el modo actual no lo soporta el modelo, cae al sugerido (o al primero disponible).
  useEffect(() => {
    if (availableModes.includes(mode)) return;
    const pref = suggestedMode(refs.length);
    const fallback =
      availableModes.includes(pref) ? pref
      : refs.length >= 1 && availableModes.includes("i2v") ? "i2v"
      : availableModes[0] ?? "t2v";
    setMode(fallback);
  }, [availableModes, mode, refs.length]);

  // Acota la duración al rango del modelo cuando cambie.
  useEffect(() => {
    if (!modelCaps) return;
    setDuration((d) => Math.min(modelCaps.durations.max, Math.max(modelCaps.durations.min, d)));
  }, [modelCaps]);

  // Tope de referencias (Omni): máx. que admite el modelo; las que sobren no se envían.
  const maxRefs = modelCaps?.max_reference_images && modelCaps.max_reference_images > 0 ? modelCaps.max_reference_images : Infinity;
  const effectiveRefs = refs.length > maxRefs ? refs.slice(0, maxRefs) : refs;
  const refsTruncated = refs.length > maxRefs;

  // Prompt compilado (lo que se manda al provider), reflejando el modo y SOLO las referencias que van.
  const compiled = useMemo(() => buildTechnicalPrompt(graph, node, effectiveRefs, mode), [graph, node, effectiveRefs, mode]);
  const promptValue = promptOverride ?? compiled;

  // Coste: solo Grok expone $/s fiable (0.08, plano). Los routers dan precio de catálogo
  // (orientativo, unidad variable); el coste real lo devuelve el proveedor al ejecutar.
  const perSec = modelCaps?.cost_per_second; // $/s fiable o undefined
  const estimated = perSec != null ? perSec * duration : undefined;
  const catalogCost = modelCaps?.catalog_cost; // precio de catálogo del router (USD)
  const isBuzzy = provider === "buzzy" || providerCaps?.provider === "buzzy";
  // Etiqueta de coste reutilizada en el footer y en la confirmación.
  const costLabel =
    estimated != null ? `Coste estimado: $${estimated.toFixed(3)} (${perSec!.toFixed(3)} $/s)`
    : catalogCost != null ? `≈ $${catalogCost.toFixed(3)} (precio de catálogo${modelCaps?.pricing_unit ? ` · por ${modelCaps.pricing_unit === "video" ? "clip" : modelCaps.pricing_unit}` : ""}; el coste real lo fija el proveedor)`
    : isBuzzy ? "Coste en créditos de Buzzy (no expuesto por API)"
    : "Coste no expuesto; se confirma al generar";

  const refUrls = effectiveRefs.map((r) => r.url);

  const addUpload = () => {
    const url = newRef.trim();
    if (!/^https:\/\//.test(url)) { alert("Pega una URL https de la imagen de referencia."); return; }
    setUploads((u) => [...u, { label: "referencia subida", url, kind: "upload", note: "Use it as reference." }]);
    setNewRef("");
  };

  const generate = async () => {
    const ok = await askConfirm({
      title: "Generar vídeo de la escena",
      message: `Se encolará un clip de ${duration}s en modo "${MODE_LABELS[mode]}" con ${effectiveRefs.length} referencia(s). ${costLabel}.`,
      confirmLabel: "Generar",
    });
    if (!ok) return;
    // Enrutado Vulcano: config.model = alias/base; en routers el id real va en router_model.
    const vulcanoModel = modelCaps?.vulcano_model ?? model ?? null;
    await mutate("job", "create", {
      data: {
        kind: "video",
        node_id: node.id,
        provider: provider === "auto" ? null : provider,
        model: vulcanoModel,
        payload: {
          prompt: promptValue,
          generation_mode: mode,
          reference_image_urls: refUrls,
          frame_image_url: mode === "first_last" || mode === "i2v" ? refUrls[0] ?? null : null,
          last_frame_url: mode === "first_last" ? refUrls[1] ?? null : null,
          duration_seconds: duration,
          resolution,
          model: vulcanoModel,
          vulcano_provider: modelCaps?.vulcano_provider ?? null,
          router_model: modelCaps?.router_model ?? null,
          catalog_cost: modelCaps?.catalog_cost ?? null,
        },
      },
    });
  };

  return (
    <Section
      icon={Clapperboard}
      title="Producción (vídeo de la escena)"
      accent="border-l-cyan-500"
      iconClass="text-cyan-400"
    >
      {/* Clip ya generado + overlay de progreso */}
      <div className="relative mb-3 flex aspect-[9/16] max-h-48 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-background/60">
        {node.clip_video_url ? (
          <video src={node.clip_video_url} controls className="h-full w-full object-cover" />
        ) : (
          <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin clip de escena todavía</div>
        )}
        {busy && <ProcessingOverlay since={since} />}
      </div>

      {/* Tira de referencias */}
      <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        Referencias del episodio ({refs.length}{Number.isFinite(maxRefs) ? ` · máx ${maxRefs}` : ""})
      </div>
      {refsTruncated && (
        <div className="mb-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-[10px] text-amber-300">
          El modelo admite hasta {maxRefs} referencias; solo se enviarán las {maxRefs} primeras.
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {refs.map((r, i) => (
          <div key={r.url} className={`relative ${i >= maxRefs ? "opacity-40" : ""}`} title={i >= maxRefs ? "No se enviará (supera el máximo del modelo)" : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={r.url}
              alt={r.label}
              title={`Image ${i + 1} = ${r.label}`}
              onClick={() => setLightbox({ src: r.url, caption: `Image ${i + 1} = ${r.label}` })}
              className="size-14 cursor-zoom-in rounded-md border border-border object-cover"
            />
            <span className="absolute left-0 top-0 rounded-br bg-background/80 px-1 text-[9px] text-muted-foreground">{i + 1}</span>
            {r.kind === "upload" && (
              <button onClick={() => setUploads((u) => u.filter((x) => x.url !== r.url))} className="absolute right-0 top-0 rounded-bl bg-background/80 p-0.5 text-muted-foreground hover:text-red-400" title="Quitar referencia">
                <X className="size-3" />
              </button>
            )}
          </div>
        ))}
        {/* Añadir referencia por URL (subida de fichero en fase 2) */}
        <div className="flex size-14 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed border-border text-[9px] text-muted-foreground">
          <Plus className="size-3.5" /> Ref
        </div>
      </div>
      <div className="mt-1.5 flex gap-1.5">
        <input
          value={newRef}
          onChange={(e) => setNewRef(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addUpload()}
          placeholder="https://… imagen de referencia extra"
          className="flex-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none"
        />
        <button onClick={addUpload} className="rounded-md border border-border px-2 text-[11px] hover:border-primary hover:text-primary">Añadir</button>
      </div>

      {/* Guion técnico compilado (lo que se envía al provider) */}
      <div className="mt-3 flex items-center justify-between">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Guion técnico (se envía al provider)</div>
        {promptOverride != null && (
          <button onClick={() => setPromptOverride(null)} className="flex items-center gap-1 text-[10px] text-primary hover:underline">
            <RotateCcw className="size-3" /> regenerar desde la estructura
          </button>
        )}
      </div>
      <textarea
        value={promptValue}
        onChange={(e) => setPromptOverride(e.target.value)}
        rows={wide ? 10 : 7}
        className="mt-1 w-full resize-none rounded-lg border border-border bg-background/50 px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground/90 outline-none focus:border-primary"
      />

      {/* Footer de settings */}
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] md:grid-cols-3">
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Proveedor</span>
          <select value={provider} onChange={(e) => { setProvider(e.target.value); setModel(""); }} className="rounded-md border border-border bg-card px-2 py-1 outline-none" disabled={!caps}>
            {videoProviders.map((p) => <option key={p.provider} value={p.provider}>{p.display_name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Modelo{providerCaps?.models.length ? ` (${providerCaps.models.length})` : ""}</span>
          <select value={model || providerCaps?.models[0]?.model || ""} onChange={(e) => setModel(e.target.value)} className="rounded-md border border-border bg-card px-2 py-1 outline-none" disabled={!providerCaps}>
            {providerCaps?.models.map((m) => <option key={m.model} value={m.model}>{m.display_name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Modo</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as GenerationMode)} className="rounded-md border border-border bg-card px-2 py-1 outline-none">
            {availableModes.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Resolución</span>
          <select value={resolution} onChange={(e) => setResolution(e.target.value)} className="rounded-md border border-border bg-card px-2 py-1 outline-none">
            {(modelCaps?.resolutions ?? ["480p", "720p"]).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Segundos</span>
          <input
            type="number"
            min={modelCaps?.durations.min ?? 1}
            max={modelCaps?.durations.max ?? 30}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            className="rounded-md border border-border bg-card px-2 py-1 outline-none"
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-muted-foreground">Ratio</span>
          <input value={graph.series.aspect_ratio || "9:16"} readOnly className="rounded-md border border-border bg-card/60 px-2 py-1 text-muted-foreground outline-none" />
        </label>
      </div>

      {/* Aviso de modo vs referencias (orientativo, no bloquea) */}
      {mode === "first_last" && refs.length < 2 && (
        <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-[10px] text-amber-300">
          Start &amp; end frame necesita 2 imágenes (Image 1 = inicio, Image 2 = fin). Añade referencias.
        </div>
      )}

      {/* Estimación + generar */}
      <div className="mt-3 flex items-center gap-2">
        <div className="flex-1 rounded bg-primary/10 px-2 py-1.5 text-[11px] font-semibold text-primary">
          {costLabel} <span className="font-normal text-muted-foreground">· {duration}s · {MODE_LABELS[mode]}</span>
        </div>
        <button
          onClick={() => void generate()}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-md border border-primary bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {busy ? "Procesando…" : "Generar escena"}
        </button>
      </div>
    </Section>
  );
}
