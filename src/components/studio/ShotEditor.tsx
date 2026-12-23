"use client";
import { useState, useMemo, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { isActiveJobStatus } from "@/lib/types";
import { ClipScript } from "./ClipScript";
import { ShotContinuityPanel } from "./ShotContinuityPanel";
import { Trash2, Sparkles, RotateCcw, Plus, ChevronDown, ChevronRight, Loader2, AlertTriangle } from "lucide-react";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs, activeJobClock } from "@/lib/jobTime";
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
  /** Petición EXACTA a Vulcano (ruta + cuerpo), la misma que haría el envío. null si no va a Vulcano o es el flujo antiguo. */
  request: { route: string; body: Record<string, unknown> } | null;
  refs: { tag: string | null; alias: string | null; kind: string; label: string; look?: string | null; url: string | null }[];
  /** Avisos para corregir el plano (no frenan el envío). */
  warnings: string[];
  /** Frenos: con alguno, no se envía nada (incluye las voces de referencia que falten). */
  blockers: string[];
  voices: VoicePlanItem[];
  /** Turno de cada frase tal como va en el prompt (solo R2V). */
  line_timings?: { line_id: string; start: number; end: number }[];
  /** QA de la escena: true si la revisión guardada es de otro prompt (el clip cambió); null si no hay revisión. */
  review_stale?: boolean | null;
}

/** Cuerpo exacto de una petición a Vulcano (ruta + JSON), con botón de copiar. */
function PayloadBlock({
  title,
  request,
  empty,
  note,
}: {
  title: string;
  request: { route: string; body: Record<string, unknown> } | null;
  empty: React.ReactNode;
  note: string | null;
}) {
  const json = request ? JSON.stringify(request.body, null, 2) : "";
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="font-semibold text-foreground/80">{title}</span>
        {request && <span className="font-mono text-muted-foreground">POST {request.route}</span>}
        {request && (
          <button onClick={() => void navigator.clipboard.writeText(json)} className="ml-auto text-primary hover:underline">
            Copiar
          </button>
        )}
      </div>
      {note && <div className="mb-1 text-red-300">{note}</div>}
      {request ? (
        <pre className="max-h-80 overflow-auto rounded bg-background/60 p-1.5 font-mono text-[9px] text-foreground/80">{json}</pre>
      ) : (
        <div className="text-muted-foreground">{empty}</div>
      )}
    </div>
  );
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
        <audio controls preload="metadata" src={listenUrl} className="h-7 max-w-[220px]" />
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
  const clock = activeJob ? activeJobClock(activeJob) : null;
  const since = clock?.since;

  // Tiempo real que tardó la última generación de este plano (imagen o vídeo, job done).
  const lastGenJob = jobs
    .filter((j) => j.status === "done" && j.shot_id === shot.id)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
  const genSecs = lastGenJob ? jobDurationSecs(lastGenJob) : null;

  // Último job (por estado más reciente) de este plano: si el último intento falló y no hay
  // nada en curso, lo marcamos para que el fallo NO pase en silencio (p. ej. el fotograma salió
  // pero el vídeo falló). Un intento posterior con éxito lo limpia solo (pasa a ser el más reciente).
  // Por fecha de CREACIÓN (el último intento lanzado), no de modificación: un job viejo que se toca
  // después (p. ej. al limpiarlo) quedaba «más reciente» que el bueno y la tarjeta seguía en «falló»
  // aunque el clip ya estuviera hecho (plano 18 de «Fuera de su tiempo», 23-12-2026).
  const lastJob = jobs
    .filter((j) => j.shot_id === shot.id && (j.kind === "video" || j.kind === "image"))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  const failedJob = !busy && lastJob?.status === "failed" ? lastJob : null;

  // Estado del plano para la cabecera: el del job en curso si lo hay (en cola, esperando al clip
  // anterior, enviando, generando, guardando); si no, hecho/pendiente según tenga clip.
  const badge = (() => {
    if (activeJob) {
      const what = activeJob.kind === "image" ? "fotograma" : "clip";
      const waitingDeps = (activeJob.depends_on_job_ids ?? []).some((id) => {
        const d = jobs.find((j) => j.id === id);
        return !!d && isActiveJobStatus(d.status);
      });
      const blue = "bg-sky-500/20 text-sky-300";
      const amber = "bg-amber-500/20 text-amber-300";
      if (activeJob.status === "queued" && activeJob.error_code === "retrying")
        return { label: "reintentando", className: amber, spin: false, title: `${activeJob.error ?? "Reintento automático"} (no se cobra el intento fallido).` };
      if (activeJob.status === "queued")
        return waitingDeps
          ? { label: "en espera", className: blue, spin: false, title: `El ${what} espera a que termine el clip anterior (encadena con su último fotograma).` }
          : { label: "en cola", className: blue, spin: false, title: `El ${what} está en cola: empieza en cuanto haya hueco.` };
      if (activeJob.status === "submitting") return { label: "enviando", className: amber, spin: true, title: `Enviando el ${what} al proveedor.` };
      if (activeJob.status === "persisting") return { label: "guardando", className: amber, spin: true, title: `El ${what} ya está hecho: guardándolo.` };
      return { label: activeJob.kind === "image" ? "fotograma" : "generando", className: amber, spin: true, title: `Generando el ${what}.` };
    }
    if (shot.clip_video_url) return { label: "hecho", className: "bg-emerald-500/20 text-emerald-300", spin: false, title: "El clip está generado." };
    return { label: "pendiente", className: "bg-muted text-muted-foreground", spin: false, title: "Falta generar el clip." };
  })();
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
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0] ?? null, // último lanzado (ver lastJob)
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
  // Con un modelo de referencias (R2V), el panel enseña la lista del compilador: lo que se envía de verdad.
  const compiledRefs = preview && preview.transport !== "legacy" ? preview.refs : null;
  // Frases del plano, en orden, con su turno en el prompt (si lo hay).
  const shotLines = useMemo(
    () => graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index),
    [graph.lines, shot.id],
  );

  // El panel Referencias se calcula solo al abrir el plano y cada vez que cambian el modelo o el modo
  // de voz (con un pequeño retardo para no disparar una petición por tecla). Solo lectura, nunca cobra.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void fetchPreview(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchPreview lee estos mismos valores
  }, [open, provider, model, audioMode, resolution, aspectRatio, durationSeconds, effectiveMode, shot.start_frame_url, shot.end_frame_url, shot.description, shot.timeline, shot.scene_review, graph.lines, graph.characters]);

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
  // Mientras se comprueba el plano (QA de la escena, coste) el botón responde al momento: la revisión
  // de coherencia con el modelo de texto tarda 20-40 s si el plano cambió. Y si el QA bloquea o hay un
  // error, se enseña aquí (antes se descartaba la respuesta y parecía que el botón no hacía nada).
  const [checking, setChecking] = useState<"generate" | "regenerate" | null>(null);
  const [genNotice, setGenNotice] = useState<string | null>(null);
  const generate = async (regenerate: boolean) => {
    setChecking(regenerate ? "regenerate" : "generate");
    setGenNotice(null);
    try {
      await saveChanges();
      if (!node) return;
      const out = await runGenerate("generate_shot", { node_code: node.code, shot_order: shot.order_index, ...(regenerate ? { regenerate: true } : {}) });
      if (out.status !== "ok" && out.code !== "cancelled") setGenNotice(out.message);
    } finally {
      setChecking(null);
    }
  };
  const handleGenerate = () => generate(false);
  const handleRegenerate = () => generate(true);

  const handleDelete = async () => {
    const ok = await askConfirm({ title: "Borrar plano", message: "¿Borrar este plano?", confirmLabel: "Borrar" });
    if (ok) await mutate("shot", "delete", { id: shot.id });
  };

  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      {/* Cabecera: colapso + tipo + estado + borrar. Toda la fila abre/cierra el plano (menos borrar). */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        title={open ? "Colapsar" : "Expandir"}
        className="group/head -mx-1 flex cursor-pointer select-none items-center gap-1.5 rounded px-1 text-[11px] hover:bg-muted/30"
      >
        <span className="shrink-0 text-muted-foreground group-hover/head:text-foreground">
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
        <span className="shrink-0 font-semibold text-primary">#{clipNumber} clip</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{shot.duration_seconds}s</span>
        <span
          className={`flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] ${badge.className}`}
          title={badge.title}
        >
          {badge.spin && <Loader2 className="size-3 animate-spin" />}
          {badge.label}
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
        <button
          onClick={(e) => {
            e.stopPropagation();
            void handleDelete();
          }}
          className="ml-auto shrink-0 text-muted-foreground hover:text-red-400"
          title="Borrar plano"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>

      {/* Resumen del plano solo plegado: abierto, la escena ya está en el Guion del clip. */}
      {!open && (
        <button onClick={() => setOpen(true)} className="mt-1 block w-full text-left">
          <p className="line-clamp-2 text-[11px] text-foreground/80">
            {shot.description || <span className="text-muted-foreground/60">Sin descripción — abre para editar</span>}
          </p>
        </button>
      )}

      {!open ? null : (
      <>
      {/* Guion del clip: escena, línea de tiempo con las frases intercaladas en su tramo, «así termina»,
          sonido y rótulo, en una sola lectura (ver ClipScript.tsx). */}
      <ClipScript
        shot={shot}
        graph={graph}
        lines={shotLines}
        timings={preview?.line_timings ?? []}
        warnings={preview?.warnings ?? []}
        reviewStale={preview?.review_stale ?? null}
        prevShot={prevShot}
        clipNumber={clipNumber}
      />

      {/* Referencias (identidad: imágenes de personajes/lugar/objetos + voces de quien habla), detrás
          del guion. Un único bloque: lo que se usa de verdad para este plano con los ajustes locales. */}
      <div className="mt-3 space-y-2 rounded-md border border-border/60 bg-background/40 p-2">
        <div className="flex items-center gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Referencias</div>
          {previewLoading && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
          {!compiledRefs && <button
            onClick={() => {
              const url = window.prompt("URL de la imagen de referencia (https://…)")?.trim();
              if (url) setUploads((u) => [...u, { label: "referencia", url, kind: "upload" }]);
            }}
            className="ml-auto flex items-center gap-1 text-[10px] text-primary hover:underline"
            title="Añadir una imagen de referencia por URL"
          >
            <Plus className="size-3" /> ref
          </button>}
        </div>

        {/* Fila Imágenes */}
        <div className="space-y-1">
          <div className="text-[10px] text-muted-foreground">Imágenes</div>
          {compiledRefs ? (
            // Modelo con referencias: EXACTAMENTE lo que se envía, que sale solo de los @alias de la
            // descripción (ver compiler.ts). Nada de fichas de la escena que el clip no nombra.
            compiledRefs.length === 0 ? (
              <div className="text-[10px] text-muted-foreground/70">Sin imágenes: la descripción no nombra ningún elemento con @alias.</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {compiledRefs.map((r, i) => {
                  const ks = REF_KIND_STYLE[(r.kind as SceneRef["kind"]) in REF_KIND_STYLE ? (r.kind as SceneRef["kind"]) : "upload"];
                  return (
                    <div key={`${r.alias ?? r.label}-${i}`} className="w-16">
                      {r.url ? (
                        <div className={`relative aspect-square overflow-hidden rounded-md border-2 ${ks.ring} bg-background/60`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={r.url} alt={r.label} className="h-full w-full object-cover" />
                          <span className="absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[8px] font-mono text-white/90" title="Etiqueta en el prompt">
                            {r.tag ?? "—"}
                          </span>
                          <span className={`absolute bottom-0.5 left-0.5 rounded px-1 text-[7px] font-semibold uppercase tracking-wide text-white ${ks.chip}`}>{ks.label}</span>
                        </div>
                      ) : (
                        <div className="flex aspect-square w-full items-center justify-center rounded-md border-2 border-dashed border-amber-500/40 text-center text-[8px] text-amber-400">sin hoja</div>
                      )}
                      <div className="mt-0.5 truncate text-center text-[9px] text-muted-foreground" title={r.alias ? `@${r.alias} · ${r.label}` : r.label}>
                        {r.label}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : refs.length === 0 ? (
            <div className="text-[10px] text-muted-foreground/70">Sin imágenes. Se toman de los personajes y la localización del plano.</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {refs.map((r, i) => {
                const ks = REF_KIND_STYLE[r.kind];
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

      {/* DEBUG · Continuidad: solo en un "continue" ya comprobado contra el fotograma REAL del anterior
          (bloquea el envío si el guion lo contradice). La imagen del lugar sale de su @alias en el guion. */}
      {shot.continuity_check && (
        <div className="mt-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2 text-[9px] text-muted-foreground">
          <div className="mb-1 flex items-center gap-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-500">Debug · Continuidad</div>
            <span>
              comprobación con el último fotograma real del anterior
              {prevShot?.last_frame_url && shot.continuity_check.frame_url !== prevShot.last_frame_url ? " (de un fotograma anterior: se repetirá al generar)" : ""}
              {shot.continuity_check.cost_usd != null ? ` · ${shot.continuity_check.cost_usd.toFixed(3)} $` : ""}
            </span>
          </div>
          <div>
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

      {/* Estados de continuidad y revisión de tomas */}
      <ShotContinuityPanel shot={shot} />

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
            disabled={busy || !!checking || shot.status === "animating"}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border border-primary bg-primary/10 px-2 py-1.5 text-primary hover:bg-primary/20 disabled:opacity-50"
          >
            {busy || checking === "generate" ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}{" "}
            {busy ? "Procesando…" : checking === "generate" ? "Comprobando…" : "Generar"}
          </button>
          <button
            onClick={handleRegenerate}
            disabled={busy || !!checking || shot.status === "animating"}
            className="flex flex-1 items-center justify-center gap-1 rounded-md border border-border px-2 py-1.5 hover:border-primary hover:text-primary disabled:opacity-50"
          >
            {checking === "regenerate" ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />}{" "}
            {checking === "regenerate" ? "Comprobando…" : "Rehacer"}
          </button>
        </div>
        {checking && (
          <p className="text-[10.5px] text-muted-foreground">
            Revisando la escena antes de enseñarte el coste. Si cambiaste el plano tarda unos segundos.
          </p>
        )}
        {genNotice && (
          <div className="max-h-48 overflow-y-auto whitespace-pre-line rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-100">
            <button onClick={() => setGenNotice(null)} className="float-right ml-2 text-amber-200/70 hover:text-amber-100" aria-label="Cerrar aviso">
              ×
            </button>
            {genNotice}
          </div>
        )}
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
        {busy && <ProcessingOverlay since={since} queued={clock?.queued} />}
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

      {/* DEBUG · payload: SOLO el cuerpo que recibe Vulcano. (i) El del último envío real (guardado en
          `Job.request_debug.vulcano_request`); (ii) el que se enviaría AHORA con los ajustes locales (mismo
          camino que el envío, nunca cobra). Blockers y avisos no van aquí: se ven arriba y frenan el envío. */}
      <details className="mt-2 rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wider text-amber-400">Debug · payload a Vulcano</summary>
        <div className="mt-2 space-y-3 text-[10px]">
          <PayloadBlock
            title="Se enviaría ahora (vista previa, nunca se cobra)"
            request={preview?.request ?? null}
            empty={
              !preview ? (
                <button onClick={() => void fetchPreview()} className="text-primary hover:underline">
                  {previewLoading ? "Calculando…" : "Calcular"}
                </button>
              ) : preview.transport === "legacy" ? (
                "Este modelo va por el flujo antiguo: su cuerpo exacto se ve en «Último envío» al generar."
              ) : (
                "Este modelo no va por Vulcano (conexión directa)."
              )
            }
            note={preview?.blockers.length ? "Con los bloqueos de arriba no se enviaría." : null}
          />
          <PayloadBlock
            title="Último envío"
            request={(lastDebugJob?.request_debug?.vulcano_request as PreviewPayloadResult["request"]) ?? null}
            empty={
              lastDebugJob
                ? "El último envío es anterior a este registro: no guardó el cuerpo exacto. Se guardará en el próximo."
                : "Todavía no se ha enviado este plano."
            }
            note={null}
          />
        </div>
      </details>
      </>
      )}
    </div>
  );
}
