"use client";
import { useState, useMemo, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { isActiveJobStatus } from "@/lib/types";
import { EditableArea } from "./fields";
import { Trash2, Sparkles, RotateCcw, Plus, ChevronDown, ChevronRight, Loader2, AlertTriangle } from "lucide-react";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs } from "@/lib/jobTime";
import {
  collectShotReferences, estimateShotCost, MODE_LABELS, clipModesFor, type ClipMode, type SceneRef,
  DEFAULT_LOOK, isDefaultLook, shotLooksFor, characterLookSheet,
} from "@/lib/production";
import type { Shot } from "@/lib/types";
import type { ModelCapabilities, ProviderCapabilities } from "@/lib/providers/types";
import type { VoicePlanItem } from "@/lib/r2v/compiler";
import { findXaiVoice } from "@/lib/voices-xai";

interface ShotEditorProps {
  shot: Shot;
}

interface AllCapabilities {
  video: (ProviderCapabilities | null)[];
  image: (ProviderCapabilities | null)[];
  audio: (ProviderCapabilities | null)[];
}

/** Respuesta de `POST .../preview-payload` (ver esa ruta): forma compartida por el caso R2V compilado y el fallback "legacy". */
interface PreviewPayloadResult {
  transport: string;
  prompt: string;
  payload: Record<string, unknown> | null;
  endpoint?: string;
  modelId?: string;
  aliasMap?: Record<string, string>;
  refs: { tag: string | null; alias: string | null; kind: string; label: string; look?: string | null; url: string | null }[];
  warnings: string[];
  blockers: string[];
  voiceCheck: {
    ok: boolean;
    modelAcceptsAudioRefs: boolean;
    issues: { character_id: string; character_name: string; reason: string }[];
  } | null;
  voices: VoicePlanItem[];
}

/** Color de borde + etiqueta por tipo de imagen de referencia. */
const REF_KIND_STYLE: Record<SceneRef["kind"], { ring: string; chip: string; label: string }> = {
  character: { ring: "border-sky-500/60", chip: "bg-sky-500/80", label: "personaje" },
  location: { ring: "border-emerald-500/60", chip: "bg-emerald-500/80", label: "lugar" },
  object: { ring: "border-amber-500/60", chip: "bg-amber-500/80", label: "objeto" },
  upload: { ring: "border-violet-500/60", chip: "bg-violet-500/80", label: "manual" },
};

/** Sube la imagen de inicio/final de un clip (Start & end frame) y devuelve su URL pública. */
async function uploadFrame(seriesId: string, shotId: string, which: "start" | "end", file: File): Promise<string> {
  const form = new FormData();
  form.set("which", which);
  form.set("file", file);
  const res = await fetch(`/api/series/${seriesId}/shots/${shotId}/frames`, { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string; warning?: string | null } | null;
  if (!res.ok || !body?.url) throw new Error(body?.error ?? `Error ${res.status} al subir la imagen.`);
  if (body.warning) window.alert(body.warning);
  return body.url;
}

/**
 * Campo de una imagen del modo Start & end frame: miniatura, URL (https) y botón para subir un fichero.
 * Vaciar la URL quita la imagen. El padre lo monta con `key={url}` para que el borrador se reinicie
 * cuando cambia la imagen guardada.
 */
function FramePicker({
  label, url, hint, onChange, upload,
}: {
  label: string;
  url: string | null;
  hint: string;
  onChange: (url: string | null) => void | Promise<unknown>;
  upload: (file: File) => Promise<string>;
}) {
  const [draft, setDraft] = useState(url ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const v = draft.trim();
    if ((v || null) === (url ?? null)) return;
    if (v && !/^https:\/\//.test(v)) {
      setError("Tiene que ser una URL https pública.");
      return;
    }
    setError(null);
    void onChange(v || null);
  };
  return (
    <div className="flex items-start gap-2">
      <div className="flex aspect-[9/16] w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-background/60">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="h-full w-full object-cover" />
        ) : (
          <span className="px-0.5 text-center text-[8px] text-muted-foreground/70">sin imagen</span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-[10px] font-semibold text-muted-foreground">{label}</div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
            placeholder="URL https de la imagen"
            className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none"
          />
          <label className="shrink-0 cursor-pointer rounded-md border border-border px-1.5 py-1 text-[10px] text-primary hover:border-primary">
            {busy ? <Loader2 className="size-3 animate-spin" /> : "Subir"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                setError(null);
                try {
                  await onChange(await upload(file));
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          {url && (
            <button onClick={() => void onChange(null)} className="shrink-0 text-muted-foreground hover:text-red-400" title="Quitar imagen">
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
        <div className={`text-[9px] ${error ? "text-red-400" : "text-muted-foreground/80"}`}>{error ?? hint}</div>
      </div>
    </div>
  );
}

/**
 * Fila de voz de quien habla en el plano: nombre, etiqueta del prompt si se adjunta, y lo que se
 * escucharía (voz de Grok o muestra de ElevenLabs). `wanted` = el plano pide voz por referencia a un
 * modelo que la admite: si entonces falta la voz, se marca en rojo.
 */
function ShotVoiceRow({ voice: v, language, wanted }: { voice: VoicePlanItem; language: string | null | undefined; wanted: boolean }) {
  const xai = v.xai_voice_id ? findXaiVoice(v.xai_voice_id) : null;
  const listenUrl = v.format === "voice_id" ? xai?.previewUrl(language ?? "es-ES").url ?? null : v.sample_url;
  const missing = wanted && !v.attached;
  const status = v.attached
    ? { text: `se adjunta · ${v.format === "voice_id" ? `Grok: ${xai?.name ?? v.value}` : "muestra"}`, cls: "text-emerald-400" }
    : missing
      ? { text: v.format === "voice_id" ? "falta elegir su voz de Grok" : "falta su muestra de voz", cls: "text-red-400" }
      : { text: "no se envía", cls: "text-muted-foreground/70" };
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded px-1 py-0.5 text-[10px] ${missing ? "bg-red-500/10" : ""}`}>
      <span className="w-20 truncate text-foreground/80" title={v.name}>{v.name}</span>
      {v.tag && <span className="rounded bg-black/60 px-1 font-mono text-[9px] text-white/90" title="Etiqueta en el prompt">{v.tag}</span>}
      {listenUrl ? (
        <audio controls preload="none" src={listenUrl} className="h-7 max-w-[220px]" />
      ) : (
        <span className="text-muted-foreground/60">sin audio</span>
      )}
      <span className={status.cls}>{status.text}</span>
    </div>
  );
}

export function ShotEditor({ shot }: ShotEditorProps) {
  const mutate = useStudio((s) => s.mutate);
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);

  // Job de imagen/vídeo en cola o en curso para este plano (si lo hay): su created_at cronometra la espera.
  const activeJob = jobs.find(
    (j) => isActiveJobStatus(j.status) && j.shot_id === shot.id,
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

  // Estado local para los selects. El plano es el ÚNICO dueño de su producción: si no fija algo
  // (planos antiguos), cae a los ajustes de producción de la serie, NUNCA a un valor a fuego.
  const seriesPs = graph.series.production_settings ?? null;
  const [provider, setProvider] = useState(shot.provider ?? seriesPs?.provider ?? "grok");
  const [model, setModel] = useState(shot.model ?? seriesPs?.model ?? "");
  const [resolution, setResolution] = useState(shot.resolution ?? seriesPs?.resolution ?? "720p");
  // Modo del clip: Omni Reference (por defecto) o Start & end frame. Valores antiguos (t2v/i2v/null) → Omni.
  const [generationMode, setGenerationMode] = useState<ClipMode>(shot.generation_mode === "first_last" ? "first_last" : "r2v");
  const [durationSeconds, setDurationSeconds] = useState(shot.duration_seconds || 5);
  const [playbackSpeed, setPlaybackSpeed] = useState(shot.playback_speed || 1);
  const [transition, setTransition] = useState<"continue" | "cut">(shot.transition ?? "continue");
  const [aspectRatio, setAspectRatio] = useState(shot.aspect_ratio ?? seriesPs?.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16");
  const [audioMode, setAudioMode] = useState<"model" | "references">(shot.audio_mode ?? "model");
  const [allCapabilities, setAllCapabilities] = useState<AllCapabilities | null>(null);
  const [open, setOpen] = useState(false); // plano colapsado por defecto (hay muchos)
  const [uploads, setUploads] = useState<SceneRef[]>([]); // referencias de identidad añadidas a mano

  // Preview R2V (panel "Referencias" + sección "Debug · payload"): SOLO LECTURA, nunca cobra ni
  // encola nada. Comparte un único resultado entre los dos sitios que lo muestran.
  const [preview, setPreview] = useState<PreviewPayloadResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const fetchPreview = async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await fetch(`/api/series/${graph.series.id}/shots/${shot.id}/preview-payload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: provider === "auto" ? null : provider,
          model: model || null,
          resolution,
          aspect_ratio: aspectRatio,
          duration_seconds: durationSeconds,
          audio_mode: audioMode,
          generation_mode: effectiveMode,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setPreviewError(body?.error ?? `Error ${res.status} al calcular el preview.`);
        setPreview(null);
        return;
      }
      setPreview((await res.json()) as PreviewPayloadResult);
    } catch (e) {
      setPreviewError((e as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };

  // Último job de este plano con debug de envío real guardado (cualquier estado, no solo "done"):
  // sección "Debug · payload" → "Último envío".
  const lastDebugJob = useMemo(
    () =>
      jobs
        .filter((j) => j.shot_id === shot.id && j.request_debug != null)
        .sort((a, b) => new Date(b.updated_at ?? b.created_at).getTime() - new Date(a.updated_at ?? a.created_at).getTime())[0] ?? null,
    [jobs, shot.id],
  );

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

  // Modos que admite el modelo elegido: Omni Reference siempre; Start & end frame solo si lo admite.
  // Si el modelo no lo admite, el clip se genera en Omni Reference aunque estuviera guardado el otro.
  const availableModes = useMemo(() => clipModesFor(selectedModelCaps), [selectedModelCaps]);
  // (Mientras se cargan las capacidades, se respeta lo guardado.)
  const effectiveMode: ClipMode = !selectedModelCaps || availableModes.includes(generationMode) ? generationMode : "r2v";

  // Nodo (escena) al que pertenece el plano: necesario para resolver personajes/localización.
  const node = useMemo(() => graph.nodes.find((n) => n.id === shot.node_id) ?? null, [graph.nodes, shot.node_id]);

  // Número de clip dentro de la escena (headline no editable: "#N clip").
  const clipNumber = useMemo(() => {
    const sib = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
    const idx = sib.findIndex((s) => s.id === shot.id);
    return idx >= 0 ? idx + 1 : shot.order_index + 1;
  }, [graph.shots, shot.node_id, shot.id, shot.order_index]);

  // Plano anterior de la escena: su «así termina» es el estado inicial de este si encadena.
  const prevShot = useMemo(() => {
    const sib = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
    const idx = sib.findIndex((s) => s.id === shot.id);
    return idx > 0 ? sib[idx - 1] : null;
  }, [graph.shots, shot.node_id, shot.id]);

  // Referencias de identidad del plano (personajes + localización + objetos + subidas manuales).
  const refs = useMemo(
    () => (node ? collectShotReferences(graph, node, shot, uploads) : []),
    [graph, node, shot, uploads],
  );
  // Con un modelo R2V: etiqueta del prompt (<IMAGE_0>, [Image 1]…) de cada imagen ya listada, y las
  // que el compilador adjuntaría por @alias sin estar en la lista de arriba.
  const r2vTagByUrl = useMemo(() => {
    const m = new Map<string, string>();
    if (preview && preview.transport !== "legacy") for (const r of preview.refs) if (r.url && r.tag) m.set(r.url, r.tag);
    return m;
  }, [preview]);
  const extraR2VRefs = useMemo(() => {
    if (!preview || preview.transport === "legacy") return [];
    const listed = new Set(refs.map((r) => r.url));
    return preview.refs.filter((r) => !r.url || !listed.has(r.url));
  }, [preview, refs]);

  // El panel Referencias se calcula solo al abrir el plano y cada vez que cambian el modelo o el modo
  // de voz (con un pequeño retardo para no disparar una petición por tecla). Solo lectura, nunca cobra.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void fetchPreview(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchPreview lee estos mismos valores
  }, [open, provider, model, audioMode, resolution, aspectRatio, durationSeconds, effectiveMode, shot.start_frame_url, shot.end_frame_url, graph.lines, graph.characters]);

  // Personajes del plano con vestuarios alternativos: el planificador elige cuál lleva cada uno (y si se
  // transforma, el de antes y el de después); aquí se puede corregir.
  const wardrobeChars = useMemo(
    () => graph.characters.filter((c) => (shot.character_ids ?? []).includes(c.id) && (c.wardrobe_variants?.length ?? 0) > 0),
    [graph.characters, shot.character_ids],
  );
  const setLooks = async (characterId: string, looks: string[]) => {
    const others = (shot.wardrobe_looks ?? []).filter((w) => w.character_id !== characterId);
    const next = looks.some((l) => !isDefaultLook(l)) ? [...others, { character_id: characterId, looks }] : others;
    await mutate("shot", "update", {
      id: shot.id,
      data: { wardrobe_looks: next.length ? next : null, ...(shot.clip_video_url ? { clip_stale: true } : {}) },
    });
  };

  // Coste estimado: el mismo estimador que usa el servidor (`estimateShotCost`), con los ajustes
  // locales del editor como si ya estuvieran guardados en el plano (para que el número no salte al
  // guardar). Es solo una vista previa: la confirmación real (con el coste exacto) la hace el diálogo
  // de `runTool` al generar.
  const estimatedCost = useMemo(() => {
    const previewShot: Shot = {
      ...shot,
      provider: provider === "auto" ? null : provider,
      model: model || null,
      resolution,
      generation_mode: effectiveMode,
      duration_seconds: durationSeconds,
      aspect_ratio: aspectRatio,
    };
    return estimateShotCost(previewShot, graph, allCapabilities).cost_usd ?? 0;
  }, [shot, graph, allCapabilities, provider, model, resolution, effectiveMode, durationSeconds, aspectRatio]);

  // Guarda cambios en el shot
  const saveChanges = async () => {
    await mutate("shot", "update", {
      id: shot.id,
      data: {
        provider: provider === "auto" ? null : provider,
        model: model || null,
        resolution,
        generation_mode: effectiveMode,
        duration_seconds: durationSeconds,
        playback_speed: playbackSpeed,
        transition,
        aspect_ratio: aspectRatio,
        audio_mode: audioMode,
      },
    });
  };

  // Genera este plano con la MISMA tool que usa el Director (generate_shot): guarda primero los
  // ajustes locales del editor (para que el servidor los lea del plano) y deja que `runTool` muestre
  // el diálogo de confirmación (coste, avisos, u opciones si hace falta elegir, p. ej. una cadena
  // "continue" con el plano anterior sin generar).
  const runGenerate = useStudio((s) => s.runTool);
  const handleGenerate = async () => {
    await saveChanges();
    if (!node) return;
    await runGenerate("generate_shot", { node_code: node.code, shot_order: shot.order_index });
  };
  const handleRegenerate = async () => {
    await saveChanges();
    if (!node) return;
    await runGenerate("generate_shot", { node_code: node.code, shot_order: shot.order_index, regenerate: true });
  };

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
      {/* Referencias (identidad: imágenes de personajes/lugar/objetos + voces de quien habla) — ANTES
          del guión. Un único bloque: lo que se usa de verdad para este plano con los ajustes locales. */}
      <div className="mt-3 space-y-2 rounded-md border border-border/60 bg-background/40 p-2">
        <div className="flex items-center gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Referencias</div>
          {previewLoading && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
          <button
            onClick={() => {
              const url = window.prompt("URL de la imagen de referencia (https://…)")?.trim();
              if (url) setUploads((u) => [...u, { label: "referencia", url, kind: "upload" }]);
            }}
            className="ml-auto flex items-center gap-1 text-[10px] text-primary hover:underline"
            title="Añadir una imagen de referencia por URL"
          >
            <Plus className="size-3" /> ref
          </button>
        </div>

        {/* Fila Imágenes */}
        <div className="space-y-1">
          <div className="text-[10px] text-muted-foreground">Imágenes</div>
          {refs.length === 0 && extraR2VRefs.length === 0 ? (
            <div className="text-[10px] text-muted-foreground/70">Sin imágenes. Se toman de los personajes y la localización de la escena (asigna la localización al nodo/plano para que aparezca aquí).</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {refs.map((r, i) => {
                const ks = REF_KIND_STYLE[r.kind];
                const tag = r2vTagByUrl.get(r.url);
                return (
                  <div key={r.url} className="group relative w-16">
                    <div className={`relative aspect-square overflow-hidden rounded-md border-2 ${ks.ring} bg-background/60`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.url} alt={r.label} className="h-full w-full object-cover" />
                      <span className="absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[8px] font-mono text-white/90" title={tag ? "Etiqueta en el prompt" : undefined}>
                        {tag ?? i + 1}
                      </span>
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
              {/* Referencias que el modelo R2V adjuntaría por @alias y no están arriba (p. ej. hoja pendiente). */}
              {extraR2VRefs.map((r, i) => (
                <div key={`r2v-${r.alias ?? r.label}-${i}`} className="w-16">
                  {r.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.url} alt={r.label} className="aspect-square w-full rounded-md border-2 border-sky-500/60 object-cover" />
                  ) : (
                    <div className="flex aspect-square w-full items-center justify-center rounded-md border-2 border-dashed border-amber-500/40 text-center text-[8px] text-amber-400">sin hoja</div>
                  )}
                  <div className="mt-0.5 truncate text-center text-[9px] text-muted-foreground" title={r.label}>
                    {r.tag ?? "—"} · {r.label}
                  </div>
                </div>
              ))}
            </div>
          )}
          {wardrobeChars.length > 0 && (
            <div className="space-y-1 border-t border-border/40 pt-1.5">
              <div className="text-[10px] text-muted-foreground">Vestuario</div>
              {wardrobeChars.map((c) => {
                const looks = shotLooksFor(shot, c.id);
                const start = isDefaultLook(looks[0]) ? DEFAULT_LOOK : looks[0];
                const end = looks[1] ? (isDefaultLook(looks[1]) ? DEFAULT_LOOK : looks[1]) : "";
                const options = [DEFAULT_LOOK, ...(c.wardrobe_variants ?? []).map((v) => v.name)];
                const label = (o: string) => (o === DEFAULT_LOOK ? "Por defecto" : o) + (characterLookSheet(c, o) ? "" : " (sin hoja)");
                const selectCls = "rounded border border-border bg-background px-1 py-0.5 text-[10px]";
                return (
                  <div key={c.id} className="flex items-center gap-1.5 text-[10px]">
                    <span className="w-20 truncate text-foreground/80" title={c.name}>{c.name}</span>
                    <select
                      value={start}
                      onChange={(e) => setLooks(c.id, end && end !== e.target.value ? [e.target.value, end] : [e.target.value])}
                      className={selectCls}
                      title="Vestuario que lleva en el plano"
                    >
                      {options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
                    </select>
                    <span className="text-muted-foreground">→</span>
                    <select
                      value={end}
                      onChange={(e) => setLooks(c.id, e.target.value ? [start, e.target.value] : [start])}
                      className={selectCls}
                      title="Si se transforma durante el plano: vestuario con el que termina (se adjuntan las dos hojas)"
                    >
                      <option value="">sin cambio</option>
                      {options.filter((o) => o !== start).map((o) => <option key={o} value={o}>{label(o)}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Fila Audio: quién habla y qué voz se adjunta */}
        <div className="space-y-1 border-t border-border/40 pt-1.5">
          <div className="text-[10px] text-muted-foreground">Audio</div>
          {!preview ? (
            <div className="text-[10px] text-muted-foreground/70">{previewLoading ? "Calculando…" : "—"}</div>
          ) : preview.voices.length === 0 ? (
            <div className="text-[10px] text-muted-foreground/70">Nadie habla en este plano.</div>
          ) : (
            <div className="space-y-1">
              {preview.voices.map((v) => (
                <ShotVoiceRow
                  key={v.character_id}
                  voice={v}
                  language={graph.series.language}
                  wanted={audioMode === "references" && preview.transport !== "legacy"}
                />
              ))}
            </div>
          )}
        </div>

        {/* Camino que sigue el modelo + bloqueos/avisos */}
        {preview && (
          <div className="space-y-1 border-t border-border/40 pt-1.5 text-[10px]">
            <div className="text-muted-foreground">
              {preview.transport === "legacy"
                ? "Este modelo no admite referencias: las imágenes generan el fotograma inicial y se anima; las voces NO se envían (se describen en el texto)."
                : audioMode === "references"
                  ? `Por referencias: las imágenes y las voces se adjuntan al modelo de vídeo con su etiqueta${effectiveMode === "first_last" ? ", más la imagen de inicio y la de final" : ""}.`
                  : `Por referencias: se adjuntan las imágenes${effectiveMode === "first_last" ? ", más la imagen de inicio y la de final" : ""}. Voz «del modelo»: las voces se describen en el texto; elige «Voz por referencia» para adjuntarlas.`}
            </div>
            {preview.blockers.map((b, i) => (
              <div key={`b${i}`} className="flex items-start gap-1.5 rounded border border-red-500/40 bg-red-500/10 p-1.5 text-red-300">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />{b}
              </div>
            ))}
            {preview.warnings
              .filter((w) => !w.startsWith("Modelo sin reglas R2V"))
              .map((w, i) => (
                <div key={`w${i}`} className="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-1.5 text-amber-300">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" />{w}
                </div>
              ))}
          </div>
        )}
        {previewError && (
          <div className="flex items-start gap-1.5 rounded border border-red-500/40 bg-red-500/10 p-1.5 text-[10px] text-red-300">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {previewError}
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
          placeholder={'Describe la escena: qué se ve, tipo de plano, cámara, luz, acción, color y atmósfera. El diálogo NO va aquí: va en las líneas del clip.'}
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
        <label className="mb-1 mt-2 block text-[9px] uppercase tracking-wide text-muted-foreground">
          Así termina (last frame context) · estado previsto al final de este clip
        </label>
        <EditableArea
          value={shot.last_frame_context ?? ""}
          onSave={(v) => mutate("shot", "update", { id: shot.id, data: { last_frame_context: v.trim() || null } })}
          rows={2}
          placeholder={'Lo escribe el planificador. Ej.: "@dani sentado a la izquierda de la mesa con el móvil en la mano; @lucia de pie a la derecha; queda UNA manzana en el plato."'}
        />
        {transition === "continue" && prevShot && (
          <div className="mt-1.5 text-[9px] text-muted-foreground">
            <span className="uppercase tracking-wide">Empieza en (así termina el clip {clipNumber - 1}):</span>{" "}
            {prevShot.last_frame_context
              ? <span className="text-foreground/80">{prevShot.last_frame_context}</span>
              : <span className="text-amber-500/80">— (el clip anterior no tiene «así termina»)</span>}
          </div>
        )}
        {shot.continuity_check && (
          <div className="mt-1.5 rounded border border-border/60 p-1.5 text-[9px] text-muted-foreground">
            <div className="uppercase tracking-wide">
              Comprobación con el último fotograma real del anterior
              {prevShot?.last_frame_url && shot.continuity_check.frame_url !== prevShot.last_frame_url ? " (de un fotograma anterior: se repetirá al generar)" : ""}
              {shot.continuity_check.cost_usd != null ? ` · ${shot.continuity_check.cost_usd.toFixed(3)} $` : ""}
            </div>
            <div className="mt-0.5">
              Se ve: <span className="text-foreground/80">{shot.continuity_check.observed_state}</span>
            </div>
            {shot.continuity_check.conflicts.length > 0 ? (
              <ul className="mt-0.5 list-disc pl-4 text-red-300/90">
                {shot.continuity_check.conflicts.map((c, k) => <li key={k}>{c}</li>)}
                {shot.continuity_check.ignored && <li className="text-amber-400/90">Ignoradas: se genera igualmente.</li>}
              </ul>
            ) : (
              <div className="mt-0.5 text-emerald-400/90">Sin contradicciones.</div>
            )}
          </div>
        )}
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
                value={effectiveMode}
                onChange={(e) => setGenerationMode(e.target.value as ClipMode)}
                onBlur={saveChanges}
                className="rounded-md border border-border bg-card px-2 py-1 outline-none"
                title={
                  effectiveMode === "first_last"
                    ? "Start & end frame: Omni Reference (fichas y voces) más la imagen de inicio y la de final que eliges; el modelo rellena el movimiento entre ambas."
                    : "Omni Reference: ancla personajes, lugar, objetos y voces con sus referencias para mantener la consistencia."
                }
              >
                {availableModes.map((m) => (
                  <option key={m} value={m}>{MODE_LABELS[m]}</option>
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

          <label className="col-span-2 flex flex-col gap-0.5">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">Voz</span>
            <select
              value={audioMode}
              onChange={(e) => setAudioMode(e.target.value as "model" | "references")}
              onBlur={saveChanges}
              className="rounded-md border border-border bg-card px-2 py-1 outline-none"
            >
              <option value="model">El modelo genera su propia voz</option>
              <option value="references">Voz por referencia</option>
            </select>
            <span className="text-[9px] text-muted-foreground">
              {audioMode === "model"
                ? "El modelo genera su propia voz a partir del guion."
                : "Se adjunta la voz real de quien habla, si el modelo la admite."}
            </span>
          </label>
        </div>

        {/* Start & end frame: imagen de inicio y de final (oculto en Omni Reference) */}
        {effectiveMode === "first_last" && (
          <div className="space-y-2 rounded-md border border-dashed border-border bg-background/40 p-2">
            <div className="text-[10px] text-muted-foreground">
              El clip empieza en la imagen de inicio y termina en la de final; el modelo rellena el movimiento.
              Las referencias (fichas y voces) se envían igual que en Omni Reference.
            </div>
            <FramePicker
              key={`start-${shot.start_frame_url ?? ""}`}
              label="Fotograma de inicio"
              url={shot.start_frame_url ?? null}
              hint={transition === "continue" && clipNumber > 1 ? "Vacío = último fotograma del plano anterior." : "Obligatorio."}
              onChange={(url) => mutate("shot", "update", { id: shot.id, data: { start_frame_url: url } })}
              upload={(file) => uploadFrame(graph.series.id, shot.id, "start", file)}
            />
            <FramePicker
              key={`end-${shot.end_frame_url ?? ""}`}
              label="Fotograma final"
              url={shot.end_frame_url ?? null}
              hint="Obligatorio."
              onChange={(url) => mutate("shot", "update", { id: shot.id, data: { end_frame_url: url } })}
              upload={(file) => uploadFrame(graph.series.id, shot.id, "end", file)}
            />
          </div>
        )}

        {/* Referencias manuales por URL (datos antiguos): con Omni Reference las referencias salen de las
            fichas (panel «Referencias» de arriba); este bloque solo se ve si el plano ya tenía alguna. */}
        {effectiveMode === "r2v" && ((shot.reference_image_urls?.length ?? 0) > 0 || (shot.reference_audio_urls?.length ?? 0) > 0) && (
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
        ) : shot.start_frame_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot.start_frame_url} alt="frame" className="h-full w-full object-cover" />
        ) : (
          <div className="px-2 text-center text-[10px] text-muted-foreground/70">Sin clip todavía</div>
        )}
        {busy && <ProcessingOverlay since={since} />}
        {!busy && genSecs != null && (shot.clip_video_url || shot.start_frame_url) && (
          <div className="absolute bottom-1 right-1 rounded bg-background/80 px-1.5 py-0.5 text-[9px] text-muted-foreground">⚡ {genSecs}s</div>
        )}
      </div>

      {/* Fotograma inicial/final + indicador de encadenado con el plano anterior */}
      {(shot.start_frame_url || shot.last_frame_url || transition === "continue") && (
        <div className="mt-2 flex items-center gap-2 text-[9px] text-muted-foreground">
          {shot.start_frame_url && (
            <div className="flex items-center gap-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shot.start_frame_url} alt="fotograma inicial" className="h-10 w-7 rounded border border-border object-cover" />
              <span>inicial</span>
            </div>
          )}
          {transition === "continue" && (
            <span className="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-sky-300" title="Empieza en el último fotograma del plano anterior">
              ⛓ encadenado
            </span>
          )}
          {shot.last_frame_url && (
            <div className="ml-auto flex items-center gap-1" title="Último fotograma del clip generado (el inicio del siguiente si encadena)">
              <span>último</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shot.last_frame_url} alt="fotograma final" className="h-10 w-7 rounded border border-border object-cover" />
            </div>
          )}
        </div>
      )}

      {/* Aviso de FALLO de generación — para que no pase en silencio (p. ej. salió el fotograma pero el vídeo falló). */}
      {failedJob && (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-[10px] text-red-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Falló la generación del {failedKindLabel}</div>
            <div className="mt-0.5 break-words text-red-300/80">{failedReason || "Error del proveedor."}</div>
            <div className="mt-0.5 text-red-300/70">
              {shot.start_frame_url && failedJob.kind === "video"
                ? "El fotograma sí se generó; pulsa «Generar» para reintentar solo el vídeo."
                : "Revisa el proveedor/modelo y vuelve a generar."}
            </div>
          </div>
        </div>
      )}

      {/* DEBUG · fotograma generado (i2i) — quitar cuando ya no haga falta inspeccionarlo */}
      {shot.start_frame_url && (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.start_frame_url} alt="fotograma" className="h-16 w-10 shrink-0 rounded border border-border object-cover" />
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-amber-400">debug · fotograma</div>
            <a
              href={shot.start_frame_url}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 block break-all text-[10px] text-primary underline decoration-dotted hover:text-primary/80"
            >
              {shot.start_frame_url}
            </a>
          </div>
        </div>
      )}

      {/* DEBUG · payload: (i) lo que se envió REALMENTE la última vez (congelado en `Job.request_debug`),
          (ii) lo que se enviaría AHORA con los ajustes locales — vía el mismo preview de arriba, nunca cobra. */}
      <details className="mt-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wider text-amber-400">Debug · payload</summary>
        <div className="mt-2 space-y-3 text-[10px]">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <span className="font-semibold text-foreground/80">Último envío</span>
              {lastDebugJob && (
                <button
                  onClick={() => void navigator.clipboard.writeText(JSON.stringify(lastDebugJob.request_debug, null, 2))}
                  className="ml-auto text-primary hover:underline"
                >
                  Copiar
                </button>
              )}
            </div>
            {lastDebugJob ? (
              <pre className="max-h-56 overflow-auto rounded bg-background/60 p-1.5 font-mono text-[9px] text-foreground/80">
                {JSON.stringify(lastDebugJob.request_debug, null, 2)}
              </pre>
            ) : (
              <div className="text-muted-foreground">Todavía no se envió ningún job con debug para este plano.</div>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <span className="font-semibold text-foreground/80">Payload que se enviaría (preview, nunca se cobra)</span>
              {preview && (
                <button
                  onClick={() => void navigator.clipboard.writeText(JSON.stringify(preview, null, 2))}
                  className="ml-auto text-primary hover:underline"
                >
                  Copiar
                </button>
              )}
            </div>
            {!preview ? (
              <button onClick={() => void fetchPreview()} className="text-primary hover:underline">
                {previewLoading ? "Calculando…" : "Calcular preview"}
              </button>
            ) : (
              <pre className="max-h-56 overflow-auto rounded bg-background/60 p-1.5 font-mono text-[9px] text-foreground/80">
                {JSON.stringify(preview, null, 2)}
              </pre>
            )}
          </div>
        </div>
      </details>
      </>
      )}
    </div>
  );
}
