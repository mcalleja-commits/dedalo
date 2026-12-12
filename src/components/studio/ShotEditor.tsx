"use client";
import { useState, useMemo, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { EditableArea } from "./fields";
import { Trash2, Sparkles, RotateCcw, Plus, ChevronDown, ChevronRight, Loader2, AlertTriangle } from "lucide-react";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs } from "@/lib/jobTime";
import { collectShotReferences, buildShotJobData, MODE_LABELS, type SceneRef } from "@/lib/production";
import type { Shot, GenerationMode } from "@/lib/types";
import type { ModelCapabilities, ProviderCapabilities } from "@/lib/providers/types";

interface ShotEditorProps {
  shot: Shot;
}

interface AllCapabilities {
  video: (ProviderCapabilities | null)[];
  image: (ProviderCapabilities | null)[];
  audio: (ProviderCapabilities | null)[];
}

export function ShotEditor({ shot }: ShotEditorProps) {
  const mutate = useStudio((s) => s.mutate);
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);

  // Job de imagen/vídeo en cola o en curso para este plano (si lo hay): su created_at cronometra la espera.
  const activeJob = jobs.find(
    (j) => (j.status === "pending" || j.status === "running") && j.shot_id === shot.id,
  );
  const busy = !!activeJob;
  const since = activeJob ? new Date(activeJob.created_at).getTime() : undefined;

  // Tiempo real que tardó la última generación de este plano (imagen o vídeo, job done).
  const lastGenJob = jobs
    .filter((j) => j.status === "done" && j.shot_id === shot.id)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
  const genSecs = lastGenJob ? jobDurationSecs(lastGenJob) : null;

  // Último job (por estado más reciente) de este plano: si el último intento falló y no hay
  // nada en curso, lo marcamos para que el fallo NO pase en silencio (p. ej. el fotograma salió
  // pero el vídeo falló). Un intento posterior con éxito lo limpia solo (pasa a ser el más reciente).
  const lastJob = jobs
    .filter((j) => j.shot_id === shot.id)
    .sort((a, b) => new Date(b.updated_at ?? b.created_at).getTime() - new Date(a.updated_at ?? a.created_at).getTime())[0];
  const failedJob = !busy && lastJob?.status === "failed" ? lastJob : null;
  const failedKindLabel = failedJob?.kind === "image" ? "fotograma" : "vídeo";
  const failedReason = ((failedJob?.error ?? "") as string)
    .replace(/^Error:\s*/, "")
    .replace(/Vulcano no pudo:\s*/, "")
    .slice(0, 160);

  // Estado local para los selects (inicializado desde el shot)
  const [provider, setProvider] = useState(shot.provider ?? "grok");
  const [model, setModel] = useState(shot.model ?? "");
  const [resolution, setResolution] = useState(shot.resolution ?? "720p");
  const [generationMode, setGenerationMode] = useState<GenerationMode>(shot.generation_mode ?? "i2v");
  const [durationSeconds, setDurationSeconds] = useState(shot.duration_seconds || 5);
  const [playbackSpeed, setPlaybackSpeed] = useState(shot.playback_speed || 1);
  const [transition, setTransition] = useState<"continue" | "cut">(shot.transition ?? "continue");
  const [aspectRatio, setAspectRatio] = useState(shot.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16");
  const [allCapabilities, setAllCapabilities] = useState<AllCapabilities | null>(null);
  const [open, setOpen] = useState(false); // plano colapsado por defecto (hay muchos)
  const [uploads, setUploads] = useState<SceneRef[]>([]); // referencias de identidad añadidas a mano

  // Carga las capacidades de todos los proveedores disponibles (desde la API)
  useEffect(() => {
    fetch("/api/providers/capabilities")
      .then((res) => res.json())
      .then(setAllCapabilities)
      .catch((err) => console.error("Error loading provider capabilities:", err));
  }, []);

  // Proveedores de vídeo disponibles, con XAI Grok primero.
  const videoProviders = useMemo(() => {
    const list = (allCapabilities?.video.filter((p) => p !== null) ?? []) as ProviderCapabilities[];
    return [...list].sort((a, b) => (a.provider === "grok" ? -1 : b.provider === "grok" ? 1 : 0));
  }, [allCapabilities]);

  // Proveedor actual seleccionado (si el elegido no existe, cae al primero: Grok).
  const selectedProviderCaps = useMemo(() => {
    if (!allCapabilities) return null;
    return videoProviders.find((p) => p.provider === provider) ?? videoProviders[0] ?? null;
  }, [provider, allCapabilities]);

  // Modelo actual seleccionado
  const selectedModelCaps: ModelCapabilities | null = useMemo(() => {
    if (!selectedProviderCaps) return null;
    if (!model) return selectedProviderCaps.models[0] ?? null;
    return selectedProviderCaps.models.find((m) => m.model === model) ?? selectedProviderCaps.models[0] ?? null;
  }, [selectedProviderCaps, model]);

  // Nodo (escena) al que pertenece el plano: necesario para resolver personajes/localización.
  const node = useMemo(() => graph.nodes.find((n) => n.id === shot.node_id) ?? null, [graph.nodes, shot.node_id]);

  // Número de clip dentro de la escena (headline no editable: "#N clip").
  const clipNumber = useMemo(() => {
    const sib = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
    const idx = sib.findIndex((s) => s.id === shot.id);
    return idx >= 0 ? idx + 1 : shot.order_index + 1;
  }, [graph.shots, shot.node_id, shot.id, shot.order_index]);

  // Referencias de identidad del plano (personajes + localización + objetos + subidas manuales).
  const refs = useMemo(
    () => (node ? collectShotReferences(graph, node, shot, uploads) : []),
    [graph, node, shot, uploads],
  );

  // Coste estimado: routers con precio de catálogo lo usan; el resto, coste/segundo (0.08 por defecto).
  const estimatedCost = useMemo(() => {
    if (!selectedModelCaps) return 0;
    const needsFrame = generationMode === "i2v" || generationMode === "first_last";
    const frameCost = shot.frame_image_url || !needsFrame ? 0 : 0.034; // nano-banana i2i; 0 si ya lo tiene o no hace falta
    const catalogCost = selectedModelCaps.catalog_cost ?? null;
    const videoCost =
      catalogCost != null ? catalogCost : (selectedModelCaps.cost_per_second ?? 0.08) * durationSeconds;
    return frameCost + videoCost;
  }, [selectedModelCaps, durationSeconds, generationMode, shot.frame_image_url]);

  // Guarda cambios en el shot
  const saveChanges = async () => {
    await mutate("shot", "update", {
      id: shot.id,
      data: {
        provider: provider === "auto" ? null : provider,
        model: model || null,
        resolution,
        generation_mode: generationMode,
        duration_seconds: durationSeconds,
        playback_speed: playbackSpeed,
        transition,
        aspect_ratio: aspectRatio,
      },
    });
  };

  // Construye el payload de un job de generación para este plano usando el helper compartido
  // (mismo mapeo que la generación en lote del episodio), con el estado local del editor como ajustes.
  const buildJobData = (kind: "image" | "video") =>
    buildShotJobData(kind, {
      shot,
      graph,
      caps: allCapabilities,
      uploads,
      settings: {
        provider,
        model,
        resolution,
        generation_mode: generationMode,
        duration_seconds: durationSeconds,
        aspect_ratio: aspectRatio,
      },
    });

  // Encola la generación del plano: fotograma (si el modo lo requiere) + clip de vídeo.
  // El coste visible actúa como aprobación explícita antes de gastar.
  const enqueue = async (regenerateFrame: boolean) => {
    await saveChanges();
    const ok = await askConfirm({
      title: "Generar plano",
      message: `Se encolará la generación de este plano. Coste estimado: $${estimatedCost.toFixed(3)}.`,
      confirmLabel: "Generar",
    });
    if (!ok) return;
    const needsFrame = generationMode === "i2v" || generationMode === "first_last";
    if (needsFrame && (regenerateFrame || !shot.frame_image_url)) {
      await mutate("job", "create", { data: buildJobData("image") });
    }
    await mutate("job", "create", { data: buildJobData("video") });
  };

  const handleGenerate = () => enqueue(false);
  const handleRegenerate = () => enqueue(true);

  const handleDelete = async () => {
    const ok = await askConfirm({ title: "Borrar plano", message: "¿Borrar este plano?", confirmLabel: "Borrar" });
    if (ok) await mutate("shot", "delete", { id: shot.id });
  };

  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      {/* Cabecera: colapso + tipo + estado + borrar */}
      <div className="flex items-center gap-1.5 text-[11px]">
        <button onClick={() => setOpen((o) => !o)} className="shrink-0 text-muted-foreground hover:text-foreground" title={open ? "Colapsar" : "Expandir"}>
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        <span className="shrink-0 font-semibold text-primary">#{clipNumber} clip</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{shot.duration_seconds}s</span>
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
            shot.clip_video_url ? "bg-emerald-500/20 text-emerald-300" : "bg-muted text-muted-foreground"
          }`}
        >
          {shot.status}
        </span>
        {shot.clip_stale && (
          <span
            className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300"
            title="La frontera con un plano vecino cambió: regenera este clip para recuperar la continuidad."
          >
            a regenerar
          </span>
        )}
        {failedJob && (
          <span
            className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/20 px-1.5 py-0.5 text-[10px] text-red-300"
            title={`Falló la generación del ${failedKindLabel}: ${failedReason || "error del proveedor"}`}
          >
            <AlertTriangle className="size-3" /> falló {failedKindLabel}
          </span>
        )}
        <button onClick={handleDelete} className="ml-auto shrink-0 text-muted-foreground hover:text-red-400">
          <Trash2 className="size-3.5" />
        </button>
      </div>

      {/* Descripción (siempre visible, como resumen del plano) */}
      <button onClick={() => setOpen((o) => !o)} className="mt-1 block w-full text-left">
        <p className={`text-[11px] text-foreground/80 ${open ? "" : "line-clamp-2"}`}>
          {shot.description || <span className="text-muted-foreground/60">Sin descripción — abre para editar</span>}
        </p>
      </button>

      {!open ? null : (
      <>
      {/* Referencias del plano (identidad: personajes, localización, objetos) — ANTES del guión */}
      <div className="mt-3 space-y-1.5 rounded-md border border-border/60 bg-background/40 p-2">
        <div className="flex items-center gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Referencias del plano</div>
          <button
            onClick={() => {
              const url = window.prompt("URL de la imagen de referencia (https://…)")?.trim();
              if (url) setUploads((u) => [...u, { label: "referencia", url, kind: "upload" }]);
            }}
            className="ml-auto flex items-center gap-1 text-[10px] text-primary hover:underline"
            title="Añadir una referencia por URL"
          >
            <Plus className="size-3" /> ref
          </button>
        </div>
        {refs.length === 0 ? (
          <div className="text-[10px] text-muted-foreground/70">Sin referencias. Se toman de los personajes y la localización de la escena (asigna la localización al nodo/plano para que aparezca aquí).</div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {refs.map((r, i) => {
              // Color de borde + etiqueta por tipo: personaje (cara), localización (lugar), objeto, subida manual.
              const kindStyle: Record<SceneRef["kind"], { ring: string; chip: string; label: string }> = {
                character: { ring: "border-sky-500/60", chip: "bg-sky-500/80", label: "personaje" },
                location: { ring: "border-emerald-500/60", chip: "bg-emerald-500/80", label: "lugar" },
                object: { ring: "border-amber-500/60", chip: "bg-amber-500/80", label: "objeto" },
                upload: { ring: "border-violet-500/60", chip: "bg-violet-500/80", label: "manual" },
              };
              const ks = kindStyle[r.kind];
              return (
              <div key={r.url} className="group relative w-16">
                <div className={`relative aspect-square overflow-hidden rounded-md border-2 ${ks.ring} bg-background/60`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.url} alt={r.label} className="h-full w-full object-cover" />
                  <span className="absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[8px] font-mono text-white/90">{i + 1}</span>
                  <span className={`absolute bottom-0.5 left-0.5 rounded px-1 text-[7px] font-semibold uppercase tracking-wide text-white ${ks.chip}`}>{ks.label}</span>
                  {r.kind === "upload" && (
                    <button
                      onClick={() => setUploads((u) => u.filter((x) => x.url !== r.url))}
                      className="absolute right-0.5 top-0.5 rounded bg-black/60 p-0.5 text-white/80 opacity-0 transition group-hover:opacity-100 hover:text-red-400"
                      title="Quitar referencia"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
                <div className="mt-0.5 truncate text-center text-[9px] text-muted-foreground" title={`${r.label} · ${r.kind}`}>{r.label}</div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Guión del clip: la descripción de la escena en lenguaje natural (acción + diálogo inline
          + estilo). Es el texto único que se envía al proveedor. */}
      <div className="mt-2 rounded-md border border-primary/30 bg-primary/5 p-2">
        <div className="mb-1 flex items-center gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">Guión</div>
          <span className="text-[9px] text-muted-foreground">se envía al proveedor</span>
        </div>
        <EditableArea
          value={shot.description ?? ""}
          onSave={(v) => mutate("shot", "update", { id: shot.id, data: { description: v } })}
          rows={10}
          placeholder={'Describe la escena: qué se ve, tipo de plano, cámara, luz, acción, color y atmósfera. Anota el diálogo inline, p. ej.: murmura con voz entrecortada: "Doce años apagado… ¿por qué ahora?". Termina con "no background music" si no quieres música.'}
        />
      </div>

      {/* DEBUG · Continuidad por contexto. Campos estructurados que se inyectan en el prompt de
          generación (no forman parte del guion). `context` = ancla de la ESCENA (mismo texto en
          todos los planos de una escena); si está vacío, el plano hereda la `continuity` del nodo. */}
      <div className="mt-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
        <div className="mb-1 flex items-center gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-500">Debug · Continuidad</div>
          <span className="text-[9px] text-muted-foreground">se inyecta en el prompt, no es el guion</span>
        </div>
        <label className="mb-1 block text-[9px] uppercase tracking-wide text-muted-foreground">Context del plano (ancla de la escena)</label>
        <EditableArea
          value={shot.context ?? ""}
          onSave={(v) => mutate("shot", "update", { id: shot.id, data: { context: v || null } })}
          rows={2}
          placeholder={'Vacío = hereda la continuity del nodo. Rellénalo solo si el plano cambia de escena; usa el MISMO texto en todos los planos de esa escena. Ej.: "Noche · salón de la casa rural · chimenea · los cinco con ropa de fiesta".'}
        />
        <div className="mt-1.5 text-[9px] text-muted-foreground">
          <span className="uppercase tracking-wide">Continuity del nodo (heredada):</span>{" "}
          {node?.continuity
            ? <span className="text-foreground/80">{node.continuity}</span>
            : <span className="text-amber-500/80">— (vacía: el nodo no tiene contexto dominante)</span>}
        </div>
        <div className="mt-0.5 text-[9px] text-muted-foreground">
          Contexto efectivo que se usa:{" "}
          <span className="text-foreground/80">{shot.context ?? node?.continuity ?? "— (ninguno)"}</span>
        </div>
        <div className="mt-1.5 text-[9px] text-muted-foreground">
          <span className="uppercase tracking-wide">Localización (referencia del lugar):</span>{" "}
          {(() => {
            const locId = shot.location_id ?? node?.location_id ?? null;
            const loc = locId ? graph.locations.find((l) => l.id === locId) : null;
            if (!loc) return <span className="text-amber-500/80">— (ninguna: el clip no tiene imagen de lugar)</span>;
            return (
              <span className="text-foreground/80">
                {loc.name}{shot.location_id ? " (propia del plano)" : " (heredada del nodo)"}
                {loc.image_url ? "" : <span className="text-amber-500/80"> · sin imagen base</span>}
              </span>
            );
          })()}
        </div>
      </div>

      {/* Controles de generación */}
      <div className="mt-3 space-y-2 text-[11px]">
        {/* Proveedor + Modelo (misma línea, con sus etiquetas) */}
        <div className="flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Proveedor</span>
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value);
                setModel(""); // resetea modelo al cambiar proveedor
              }}
              onBlur={saveChanges}
              className="min-w-0 rounded-md border border-border bg-card px-2 py-1 outline-none"
              disabled={!allCapabilities}
            >
              {videoProviders.map((p) => (
                <option key={p.provider} value={p.provider}>
                  {p.display_name}
                </option>
              ))}
            </select>
          </label>
          {selectedProviderCaps && (
            <label className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Modelo</span>
              <select
                value={model || selectedProviderCaps.models[0]?.model || ""}
                onChange={(e) => setModel(e.target.value)}
                onBlur={saveChanges}
                className="min-w-0 rounded-md border border-border bg-card px-2 py-1 outline-none"
              >
                {selectedProviderCaps.models.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Modo · Resolución · Transición · Duración · Ratio · Velocidad (rejilla compacta) */}
        <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
          {selectedModelCaps && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Modo</span>
              <select
                value={generationMode}
                onChange={(e) => setGenerationMode(e.target.value as GenerationMode)}
                onBlur={saveChanges}
                className="rounded-md border border-border bg-card px-2 py-1 outline-none"
              >
                {selectedModelCaps.generation_modes.map((m) => (
                  <option key={m} value={m}>{MODE_LABELS[m as GenerationMode] ?? m}</option>
                ))}
              </select>
            </label>
          )}

          {selectedModelCaps && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Resolución</span>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                onBlur={saveChanges}
                className="rounded-md border border-border bg-card px-2 py-1 outline-none"
              >
                {selectedModelCaps.resolutions.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          )}

          <label className="flex flex-col gap-0.5">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Transición</span>
            <select
              value={transition}
              onChange={(e) => setTransition(e.target.value as "continue" | "cut")}
              onBlur={saveChanges}
              className="rounded-md border border-border bg-card px-2 py-1 outline-none"
              title="continue = empieza en el último fotograma del plano anterior · cut = corte de cámara"
            >
              <option value="continue">Continúa</option>
              <option value="cut">Corte de cámara</option>
            </select>
          </label>

          {selectedModelCaps && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Duración (s)</span>
              <input
                type="number"
                min={selectedModelCaps.durations.min}
                max={selectedModelCaps.durations.max}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Number(e.target.value))}
                onBlur={saveChanges}
                className="rounded-md border border-border bg-card px-2 py-1 outline-none"
              />
            </label>
          )}

          <label className="flex flex-col gap-0.5">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Ratio</span>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value)}
              onBlur={saveChanges}
              className="rounded-md border border-border bg-card px-2 py-1 outline-none"
            >
              {["9:16", "16:9", "1:1", "4:5", "3:4"].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-0.5">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Velocidad</span>
            <select
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              onBlur={saveChanges}
              className="rounded-md border border-border bg-card px-2 py-1 outline-none"
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => <option key={s} value={s}>{s}x</option>)}
            </select>
          </label>
        </div>

        {/* Referencias: frame final (first_last) */}
        {generationMode === "first_last" && (
          <div className="space-y-1.5 rounded-md border border-dashed border-border bg-background/40 p-2">
            <div className="text-[10px] font-semibold text-muted-foreground">Fotograma final</div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={shot.last_frame_url ?? ""}
                onChange={(e) =>
                  mutate("shot", "update", { id: shot.id, data: { last_frame_url: e.target.value || null } })
                }
                placeholder="URL del fotograma final"
                className="flex-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none"
              />
            </div>
          </div>
        )}

        {/* Referencias: imágenes y audios (r2v) */}
        {generationMode === "r2v" && (
          <div className="space-y-2 rounded-md border border-dashed border-border bg-background/40 p-2">
            {/* Referencias de imagen */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-semibold text-muted-foreground">
                <span>Referencias de imagen</span>
                <button
                  onClick={() => {
                    const newRefs = [...(shot.reference_image_urls ?? []), ""];
                    mutate("shot", "update", { id: shot.id, data: { reference_image_urls: newRefs } });
                  }}
                  className="text-primary hover:text-primary/80"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              {(shot.reference_image_urls ?? []).map((url, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={url}
                    onChange={(e) => {
                      const newRefs = [...(shot.reference_image_urls ?? [])];
                      newRefs[idx] = e.target.value;
                      mutate("shot", "update", { id: shot.id, data: { reference_image_urls: newRefs } });
                    }}
                    placeholder="URL de imagen"
                    className="flex-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none"
                  />
                  <button
                    onClick={() => {
                      const newRefs = (shot.reference_image_urls ?? []).filter((_, i) => i !== idx);
                      mutate("shot", "update", { id: shot.id, data: { reference_image_urls: newRefs } });
                    }}
                    className="text-muted-foreground hover:text-red-400"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              {(shot.reference_image_urls ?? []).length === 0 && (
                <div className="text-center text-[10px] text-muted-foreground/70">Sin referencias de imagen</div>
              )}
            </div>

            {/* Referencias de audio */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-semibold text-muted-foreground">
                <span>Referencias de audio</span>
                <button
                  onClick={() => {
                    const newRefs = [...(shot.reference_audio_urls ?? []), ""];
                    mutate("shot", "update", { id: shot.id, data: { reference_audio_urls: newRefs } });
                  }}
                  className="text-primary hover:text-primary/80"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              {(shot.reference_audio_urls ?? []).map((url, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={url}
                    onChange={(e) => {
                      const newRefs = [...(shot.reference_audio_urls ?? [])];
                      newRefs[idx] = e.target.value;
                      mutate("shot", "update", { id: shot.id, data: { reference_audio_urls: newRefs } });
                    }}
                    placeholder="URL de audio"
                    className="flex-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none"
                  />
                  <button
                    onClick={() => {
                      const newRefs = (shot.reference_audio_urls ?? []).filter((_, i) => i !== idx);
                      mutate("shot", "update", { id: shot.id, data: { reference_audio_urls: newRefs } });
                    }}
                    className="text-muted-foreground hover:text-red-400"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              {(shot.reference_audio_urls ?? []).length === 0 && (
                <div className="text-center text-[10px] text-muted-foreground/70">Sin referencias de audio</div>
              )}
            </div>
          </div>
        )}

        {/* Coste estimado */}
        <div className="flex items-center gap-2 rounded bg-primary/10 px-2 py-1 font-semibold text-primary">
          <span className="flex-1">Coste estimado:</span>
          <span>${estimatedCost.toFixed(3)}</span>
        </div>

        {/* Botones de acción */}
        <div className="flex gap-1.5 pt-1">
          <button
            onClick={handleGenerate}
            disabled={busy || shot.status === "animating"}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border border-primary bg-primary/10 px-2 py-1.5 text-primary hover:bg-primary/20 disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />} {busy ? "Procesando…" : "Generar"}
          </button>
          <button
            onClick={handleRegenerate}
            disabled={busy || shot.status === "animating"}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border border-border px-2 py-1.5 hover:border-primary hover:text-primary disabled:opacity-50"
          >
            <RotateCcw className="size-3" /> Rehacer
          </button>
        </div>
      </div>

      {/* Contenedor del clip (preview) — debajo de las settings */}
      <div className="relative mt-3 flex aspect-[9/16] max-h-56 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-background/60">
        {shot.clip_video_url ? (
          <video src={shot.clip_video_url} controls className="h-full w-full object-cover" />
        ) : shot.frame_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot.frame_image_url} alt="frame" className="h-full w-full object-cover" />
        ) : (
          <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin clip todavía</div>
        )}
        {busy && <ProcessingOverlay since={since} />}
        {!busy && genSecs != null && (shot.clip_video_url || shot.frame_image_url) && (
          <div className="absolute bottom-1 right-1 rounded bg-background/80 px-1.5 py-0.5 text-[9px] text-muted-foreground">⚡ {genSecs}s</div>
        )}
      </div>

      {/* Aviso de FALLO de generación — para que no pase en silencio (p. ej. salió el fotograma pero el vídeo falló). */}
      {failedJob && (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-[10px] text-red-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Falló la generación del {failedKindLabel}</div>
            <div className="mt-0.5 break-words text-red-300/80">{failedReason || "Error del proveedor."}</div>
            <div className="mt-0.5 text-red-300/70">
              {shot.frame_image_url && failedJob.kind === "video"
                ? "El fotograma sí se generó; pulsa «Generar» para reintentar solo el vídeo."
                : "Revisa el proveedor/modelo y vuelve a generar."}
            </div>
          </div>
        </div>
      )}

      {/* DEBUG · fotograma generado (i2i) — quitar cuando ya no haga falta inspeccionarlo */}
      {shot.frame_image_url && (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.frame_image_url} alt="fotograma" className="h-16 w-10 shrink-0 rounded border border-border object-cover" />
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-amber-400">debug · fotograma</div>
            <a
              href={shot.frame_image_url}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 block break-all text-[10px] text-primary underline decoration-dotted hover:text-primary/80"
            >
              {shot.frame_image_url}
            </a>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
