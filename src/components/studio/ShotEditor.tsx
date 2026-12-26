"use client";
/**
 * Detalle de un clip (va dentro del panel lateral de la página del episodio). A la izquierda, el vídeo y
 * la acción («Generar/Rehacer este clip · X $», con la confirmación de `runTool`); a la derecha, en
 * Sencillo, qué pasa y qué se dice; en Avanzado, todo el detalle técnico en pestañas: Guion, Referencias,
 * Ajustes, Continuidad y Envío (payloads). Nada de lo que había se ha quitado: solo se ha reordenado.
 */
import { useState, useMemo, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { isActiveJobStatus, type Shot } from "@/lib/types";
import { AlertTriangle, CheckCheck, Loader2, RotateCcw, Sparkles, X, Zap } from "lucide-react";
import { isApproved } from "@/lib/shot-approval";
import { ClipScript } from "./ClipScript";
import { ProcessingOverlay } from "./ProcessingOverlay";
import { jobDurationSecs, activeJobClock } from "@/lib/jobTime";
import { collectShotReferences, estimateShotCost, MODE_LABELS, clipModesFor, isDefaultLook, type ClipMode, type SceneRef } from "@/lib/production";
import type { ModelCapabilities, ProviderCapabilities } from "@/lib/providers/types";
import { formatUsd } from "@/lib/ui-copy";
import { Badge, Segmented, type Tone } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { aliasNames, humanize } from "./episode/episode-utils";
import { useProviderCaps } from "./episode/useProviderCaps";
import { Field, FramePicker, inputCls, uploadFrame, type PreviewPayloadResult } from "./episode/shot-parts";
import { ShotRefsPanel } from "./episode/ShotRefsPanel";
import { ShotContinuityTab, ShotSendTab } from "./episode/ShotDebugPanels";
import { ShotSimpleView } from "./episode/ShotSimpleView";

type Section = "guion" | "refs" | "ajustes" | "continuidad" | "envio";

export function ShotEditor({ shot }: { shot: Shot }) {
  const mutate = useStudio((s) => s.mutate);
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const runGenerate = useStudio((s) => s.runTool);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const advanced = useAdvanced();
  const [section, setSection] = useState<Section>("guion");

  // Job de imagen/vídeo en cola o en curso para este plano (si lo hay): su created_at cronometra la espera.
  const activeJob = jobs.find((j) => isActiveJobStatus(j.status) && j.shot_id === shot.id);
  const busy = !!activeJob;
  const clock = activeJob ? activeJobClock(activeJob) : null;

  // Tiempo real que tardó la última generación de este plano (imagen o vídeo, job done).
  const lastGenJob = jobs
    .filter((j) => j.status === "done" && j.shot_id === shot.id)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
  const genSecs = lastGenJob ? jobDurationSecs(lastGenJob) : null;

  // Último intento (por fecha de CREACIÓN: un job viejo que se toca después no debe pasar por el más
  // reciente; plano 18 de «Fuera de su tiempo», 23-12-2026). Si falló y no hay nada en curso, se avisa.
  const lastJob = jobs
    .filter((j) => j.shot_id === shot.id && (j.kind === "video" || j.kind === "image"))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  const failedJob = !busy && lastJob?.status === "failed" ? lastJob : null;

  // Estado técnico (Avanzado): el del job en curso (en cola, esperando al anterior, enviando…) o hecho/pendiente.
  const badge = ((): { label: string; tone: Tone; spin: boolean; title: string } => {
    if (activeJob) {
      const what = activeJob.kind === "image" ? "fotograma" : "clip";
      const waitingDeps = (activeJob.depends_on_job_ids ?? []).some((id) => {
        const d = jobs.find((j) => j.id === id);
        return !!d && isActiveJobStatus(d.status);
      });
      if (activeJob.status === "queued" && activeJob.error_code === "retrying")
        return { label: "Reintentando", tone: "warning", spin: false, title: `${activeJob.error ?? "Reintento automático"} (no se cobra el intento fallido).` };
      if (activeJob.status === "queued")
        return waitingDeps
          ? { label: "En espera", tone: "info", spin: false, title: `El ${what} espera a que termine el clip anterior (encadena con su último fotograma).` }
          : { label: "En cola", tone: "info", spin: false, title: `El ${what} está en cola: empieza en cuanto haya hueco.` };
      if (activeJob.status === "submitting") return { label: "Enviando", tone: "warning", spin: true, title: `Enviando el ${what} al proveedor.` };
      if (activeJob.status === "persisting") return { label: "Guardando", tone: "warning", spin: true, title: `El ${what} ya está hecho: guardándolo.` };
      return { label: activeJob.kind === "image" ? "Fotograma" : "Generando", tone: "warning", spin: true, title: `Generando el ${what}.` };
    }
    if (shot.clip_video_url) return { label: "Hecho", tone: "success", spin: false, title: "El clip está generado." };
    return { label: "Pendiente", tone: "neutral", spin: false, title: "Falta generar el clip." };
  })();
  const failedKindLabel = failedJob?.kind === "image" ? "fotograma" : "vídeo";
  const failedReason = ((failedJob?.error ?? "") as string).replace(/^Error:\s*/, "").replace(/Vulcano no pudo:\s*/, "").slice(0, 160);
  // Frenado ANTES de enviarlo (continuidad, escena parada…): no es el proveedor ni se ha cobrado.
  const failedBlocked = /^(Envío bloqueado|Bloqueado|Escena parada)/.test(((failedJob?.error ?? "") as string).replace(/^Error:\s*/, ""));
  const editedSinceFail = !!failedJob?.updated_at && !!shot.updated_at && shot.updated_at > failedJob.updated_at;

  // Estado local de los ajustes. El plano es el ÚNICO dueño de su producción: si no fija algo (planos
  // antiguos), cae a los ajustes de producción de la serie, NUNCA a un valor a fuego.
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
  const allCapabilities = useProviderCaps();
  const [uploads, setUploads] = useState<SceneRef[]>([]); // referencias de identidad añadidas a mano

  // Proveedores de vídeo disponibles, con XAI Grok primero.
  const videoProviders = useMemo(() => {
    const list = (allCapabilities?.video.filter((p) => p !== null) ?? []) as ProviderCapabilities[];
    return [...list].sort((a, b) => (a.provider === "grok" ? -1 : b.provider === "grok" ? 1 : 0));
  }, [allCapabilities]);
  const selectedProviderCaps = useMemo(
    () => (allCapabilities ? (videoProviders.find((p) => p.provider === provider) ?? videoProviders[0] ?? null) : null),
    [provider, allCapabilities, videoProviders],
  );
  const selectedModelCaps: ModelCapabilities | null = useMemo(() => {
    if (!selectedProviderCaps) return null;
    if (!model) return selectedProviderCaps.models[0] ?? null;
    return selectedProviderCaps.models.find((m) => m.model === model) ?? selectedProviderCaps.models[0] ?? null;
  }, [selectedProviderCaps, model]);
  // Start & end frame solo si el modelo lo admite; si no, el clip va en Omni Reference aunque estuviera guardado.
  const availableModes = useMemo(() => clipModesFor(selectedModelCaps), [selectedModelCaps]);
  const effectiveMode: ClipMode = !selectedModelCaps || availableModes.includes(generationMode) ? generationMode : "r2v";

  const node = useMemo(() => graph.nodes.find((n) => n.id === shot.node_id) ?? null, [graph.nodes, shot.node_id]);
  const siblings = useMemo(() => graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index), [graph.shots, shot.node_id]);
  const sibIdx = siblings.findIndex((s) => s.id === shot.id);
  const clipNumber = sibIdx >= 0 ? sibIdx + 1 : shot.order_index + 1;
  // Plano anterior: su «así termina» es el estado inicial de este si encadena.
  const prevShot = sibIdx > 0 ? siblings[sibIdx - 1] : null;
  const names = useMemo(() => aliasNames(graph), [graph]);

  const refs = useMemo(() => (node ? collectShotReferences(graph, node, shot, uploads) : []), [graph, node, shot, uploads]);
  const shotLines = useMemo(() => graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index), [graph.lines, shot.id]);

  // Vista previa del envío (Referencias, Envío, avisos del guion): SOLO LECTURA, nunca cobra ni encola.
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
        setPreviewError(body?.error ?? `Error ${res.status} al calcular la vista previa.`);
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
  // Se recalcula al abrir y cada vez que cambian los ajustes (con un pequeño retardo).
  useEffect(() => {
    const t = setTimeout(() => void fetchPreview(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchPreview lee estos mismos valores
  }, [provider, model, audioMode, resolution, aspectRatio, durationSeconds, effectiveMode, shot.start_frame_url, shot.end_frame_url, shot.description, shot.timeline, shot.scene_review, graph.lines, graph.characters]);

  // Último job con debug de envío real guardado (cualquier estado).
  const lastDebugJob = useMemo(
    () => jobs.filter((j) => j.shot_id === shot.id && j.request_debug != null).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0] ?? null,
    [jobs, shot.id],
  );

  // Vestuarios alternativos: el planificador elige cuál lleva cada uno; aquí se puede corregir.
  const wardrobeChars = useMemo(
    () => graph.characters.filter((c) => (shot.character_ids ?? []).includes(c.id) && (c.wardrobe_variants?.length ?? 0) > 0),
    [graph.characters, shot.character_ids],
  );
  const setLooks = async (characterId: string, looks: string[]) => {
    const others = (shot.wardrobe_looks ?? []).filter((w) => w.character_id !== characterId);
    const next = looks.some((l) => !isDefaultLook(l)) ? [...others, { character_id: characterId, looks }] : others;
    await mutate("shot", "update", { id: shot.id, data: { wardrobe_looks: next.length ? next : null, ...(shot.clip_video_url ? { clip_stale: true } : {}) } });
  };

  // Coste estimado con el mismo estimador que el servidor y los ajustes locales. La confirmación real
  // (con el coste exacto) la hace el diálogo de `runTool` al generar.
  const estimatedCost = useMemo(() => {
    const previewShot: Shot = { ...shot, provider: provider === "auto" ? null : provider, model: model || null, resolution, generation_mode: effectiveMode, duration_seconds: durationSeconds, aspect_ratio: aspectRatio };
    return estimateShotCost(previewShot, graph, allCapabilities).cost_usd ?? 0;
  }, [shot, graph, allCapabilities, provider, model, resolution, effectiveMode, durationSeconds, aspectRatio]);

  // Guarda los ajustes en el plano (con `patch` encima de lo local, para no esperar al estado).
  const saveChanges = async (patch: Record<string, unknown> = {}) => {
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
        ...patch,
      },
    });
  };

  // Genera con la MISMA tool que el Director (generate_shot): guarda antes los ajustes y deja que
  // `runTool` enseñe el diálogo (coste, avisos u opciones, p. ej. una cadena «continue» sin el anterior).
  // Mientras se comprueba (QA de la escena: 20-40 s si cambió) el botón responde, y si algo frena, se enseña.
  const [checking, setChecking] = useState(false);
  const [genNotice, setGenNotice] = useState<string | null>(null);
  const generate = async (regenerate: boolean) => {
    setChecking(true);
    setGenNotice(null);
    try {
      await saveChanges();
      if (!node) return;
      const out = await runGenerate("generate_shot", { node_code: node.code, shot_order: shot.order_index, ...(regenerate ? { regenerate: true } : {}) });
      if (out.status !== "ok" && out.code !== "cancelled") setGenNotice(out.message);
    } finally {
      setChecking(false);
    }
  };
  // Pendiente (sin clip o desfasado) → generar; hecho y al día → rehacer (siempre explícito).
  const needsGen = !shot.clip_video_url || !!shot.clip_stale;
  const actionLabel = shot.clip_video_url ? "Rehacer este clip" : failedJob ? "Reintentar" : "Generar este clip";
  const blockers = preview?.blockers ?? [];

  // Aprobar: «este clip me vale». No cuesta nada y se puede quitar; un clip aprobado no se rehace en lote
  // y, suelto, `generate_shot` pide confirmación antes de sustituirlo (ver src/lib/shot-approval.ts).
  const approved = isApproved(shot);
  const canApprove = !!shot.clip_video_url && !busy && !checking;
  const [approving, setApproving] = useState(false);
  const setApproved = async (value: boolean) => {
    setApproving(true);
    try {
      await mutate("shot", "update", { id: shot.id, data: { approved_at: value ? new Date().toISOString() : null } });
    } finally {
      setApproving(false);
    }
  };
  const approvedWhen = shot.approved_at
    ? new Date(shot.approved_at).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";

  const askDirector = () => {
    setComposerDraft(`Revisa y corrige el clip ${clipNumber} del episodio «${node?.title ?? ""}».`);
    setNodeModal(false);
  };

  // ───────────────────────── Columna del vídeo ─────────────────────────
  const player = (
    <div className="space-y-4">
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-border bg-black">
        {shot.clip_video_url ? (
          <video key={shot.clip_video_url} src={shot.clip_video_url} poster={shot.start_frame_url ?? undefined} controls playsInline preload="metadata" className="absolute inset-0 size-full object-contain" />
        ) : shot.start_frame_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
          <img src={shot.start_frame_url} alt="Fotograma inicial" className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-2 px-6 text-center text-sm text-muted-foreground">Aún no hay vídeo de este clip</div>
        )}
        {busy && <ProcessingOverlay since={clock?.since} queued={clock?.queued} />}
        {advanced && !busy && genSecs != null && (shot.clip_video_url || shot.start_frame_url) && (
          <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground backdrop-blur" title="Lo que tardó la última generación">
            <Zap className="size-3" /> {genSecs} s
          </span>
        )}
      </div>

      {advanced && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={badge.tone} title={badge.title}>
            {badge.spin && <Loader2 className="animate-spin" />}
            {badge.label}
          </Badge>
          {shot.clip_stale && (
            <Badge tone="warning" title="La frontera con un plano vecino cambió: regenera este clip para recuperar la continuidad.">
              A regenerar
            </Badge>
          )}
          {failedJob && (
            <Badge tone="danger" title={`Falló la generación del ${failedKindLabel}: ${failedReason || "error del proveedor"}`}>
              <AlertTriangle /> Falló {failedKindLabel}
            </Badge>
          )}
        </div>
      )}

      {approved ? (
        <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/10 px-3 py-2">
          <CheckCheck className="size-4 shrink-0 text-success" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Clip aprobado</div>
            <div className="text-xs text-muted-foreground">{approvedWhen}{advanced && shot.approved_by ? ` · ${shot.approved_by}` : ""}</div>
          </div>
          <Button variant="ghost" size="sm" disabled={approving} onClick={() => void setApproved(false)}>
            Quitar
          </Button>
        </div>
      ) : (
        canApprove && (
          <Button
            variant={needsGen ? "outline" : "default"}
            className="h-9 w-full"
            disabled={approving}
            onClick={() => void setApproved(true)}
            title="Un clip aprobado no se vuelve a generar sin que lo pidas"
          >
            {approving ? <Loader2 className="animate-spin" /> : <CheckCheck />}
            Aprobar este clip
          </Button>
        )
      )}

      <Button
        variant={needsGen ? "default" : "outline"}
        className="h-9 w-full"
        onClick={() => void generate(!needsGen)}
        disabled={busy || checking || shot.status === "animating"}
        title="Te enseña el coste exacto y pide confirmación antes de empezar"
      >
        {busy || checking ? <Loader2 className="animate-spin" /> : shot.clip_video_url ? <RotateCcw /> : <Sparkles />}
        {busy ? "Se está generando…" : checking ? "Comprobando…" : `${actionLabel} · ${formatUsd(estimatedCost)}`}
      </Button>
      {checking && <p className="text-xs text-muted-foreground">Revisando el clip antes de enseñarte el coste. Si lo has cambiado, tarda unos segundos.</p>}

      {genNotice && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-foreground">
          <p className="max-h-48 min-w-0 flex-1 overflow-y-auto whitespace-pre-line">{advanced ? genNotice : humanize(genNotice, names)}</p>
          <button type="button" onClick={() => setGenNotice(null)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground" aria-label="Cerrar aviso">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {failedJob && (
        <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-sm font-medium">{advanced ? `Falló la generación del ${failedKindLabel}` : "No se pudo generar este clip"}</div>
            {advanced && <div className="break-words text-muted-foreground">{failedReason || "Error del proveedor."}</div>}
            <div className="text-muted-foreground">
              {failedBlocked
                ? editedSinceFail
                  ? "No se envió ni se cobró. El plano ya se ha corregido desde entonces: pulsa «Reintentar»."
                  : "No se envió ni se cobró: una comprobación lo paró antes. Corrige el plano (o pídeselo al Director) y vuelve a generar."
                : advanced
                  ? shot.start_frame_url && failedJob.kind === "video"
                    ? "El fotograma sí se generó; pulsa «Reintentar» para rehacer solo el vídeo."
                    : "Revisa el proveedor/modelo y vuelve a generar."
                  : "Pulsa «Reintentar». Si vuelve a fallar, pídeselo al Director."}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // ───────────────────────── Avanzado · Ajustes ─────────────────────────
  const settings = (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Proveedor">
          <select
            value={provider}
            disabled={!allCapabilities}
            onChange={(e) => {
              setProvider(e.target.value);
              setModel("");
              void saveChanges({ provider: e.target.value === "auto" ? null : e.target.value, model: null });
            }}
            className={inputCls}
          >
            {videoProviders.map((p) => (
              <option key={p.provider} value={p.provider}>
                {p.display_name}
              </option>
            ))}
          </select>
        </Field>
        {selectedProviderCaps && (
          <Field label="Modelo">
            <select
              value={model || selectedProviderCaps.models[0]?.model || ""}
              onChange={(e) => {
                setModel(e.target.value);
                void saveChanges({ model: e.target.value || null });
              }}
              className={inputCls}
            >
              {selectedProviderCaps.models.map((m) => (
                <option key={m.model} value={m.model}>
                  {m.display_name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {selectedModelCaps && (
          <Field
            label="Modo"
            title={
              effectiveMode === "first_last"
                ? "Start & end frame: la imagen de inicio y la de final que eliges (y las voces); el modelo rellena el movimiento entre ambas."
                : "Omni Reference: ancla personajes, lugar, objetos y voces con sus referencias para mantener la consistencia."
            }
          >
            <select
              value={effectiveMode}
              onChange={(e) => {
                setGenerationMode(e.target.value as ClipMode);
                void saveChanges({ generation_mode: e.target.value });
              }}
              className={inputCls}
            >
              {availableModes.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {selectedModelCaps && (
          <Field label="Resolución">
            <select
              value={resolution}
              onChange={(e) => {
                setResolution(e.target.value);
                void saveChanges({ resolution: e.target.value });
              }}
              className={inputCls}
            >
              {selectedModelCaps.resolutions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Transición" title="Continúa = empieza en el último fotograma del plano anterior · Corte = empieza limpio">
          <select
            value={transition}
            onChange={(e) => {
              setTransition(e.target.value as "continue" | "cut");
              void saveChanges({ transition: e.target.value });
            }}
            className={inputCls}
          >
            <option value="continue">Continúa</option>
            <option value="cut">Corte de cámara</option>
          </select>
        </Field>
        {selectedModelCaps && (
          <Field label="Duración (s)" hint={`Entre ${selectedModelCaps.durations.min} y ${selectedModelCaps.durations.max} s`}>
            <input
              type="number"
              min={selectedModelCaps.durations.min}
              max={selectedModelCaps.durations.max}
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(Number(e.target.value))}
              onBlur={() => void saveChanges()}
              className={`${inputCls} tabular-nums`}
            />
          </Field>
        )}
        <Field label="Proporción">
          <select
            value={aspectRatio}
            onChange={(e) => {
              setAspectRatio(e.target.value);
              void saveChanges({ aspect_ratio: e.target.value });
            }}
            className={inputCls}
          >
            {["9:16", "16:9", "1:1", "4:5", "3:4"].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Velocidad">
          <select
            value={playbackSpeed}
            onChange={(e) => {
              setPlaybackSpeed(Number(e.target.value));
              void saveChanges({ playback_speed: Number(e.target.value) });
            }}
            className={inputCls}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => (
              <option key={s} value={s}>
                {String(s).replace(".", ",")}×
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Voz"
          className="col-span-2"
          hint={audioMode === "model" ? "El modelo genera su propia voz a partir del guion." : "Se adjunta la voz real de quien habla, si el modelo la admite."}
        >
          <select
            value={audioMode}
            onChange={(e) => {
              setAudioMode(e.target.value as "model" | "references");
              void saveChanges({ audio_mode: e.target.value });
            }}
            className={inputCls}
          >
            <option value="model">El modelo genera su propia voz</option>
            <option value="references">Voz por referencia</option>
          </select>
        </Field>
      </div>

      {/* Start & end frame: imagen de inicio y de final (oculto en Omni Reference) */}
      {effectiveMode === "first_last" && (
        <div className="space-y-4 rounded-xl border border-dashed border-border p-4">
          <p className="text-sm text-muted-foreground">El clip empieza en la imagen de inicio y termina en la de final; el modelo rellena el movimiento.</p>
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

      <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm">
        <span className="text-foreground">Coste estimado del clip</span>
        <span className="font-semibold tabular-nums text-primary">{formatUsd(estimatedCost)}</span>
      </div>
    </div>
  );

  return (
    <div className="grid grid-cols-[272px_minmax(0,1fr)] gap-8">
      <aside className="sticky top-0 self-start">{player}</aside>

      <div className="min-w-0 space-y-6">
        {blockers.length > 0 && (
          <div className="rounded-xl border border-danger/30 bg-danger/10 p-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{advanced ? "Bloqueos: así no se envía" : "Antes de generarlo hay que corregir algo"}</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                  {blockers.map((b, i) => (
                    <li key={i}>{advanced ? b : humanize(b, names)}</li>
                  ))}
                </ul>
                {!advanced && (
                  <Button variant="outline" size="sm" className="mt-3" onClick={askDirector}>
                    <Sparkles /> Pídeselo al Director
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {!advanced ? (
          node && <ShotSimpleView shot={shot} node={node} lines={shotLines} names={names} />
        ) : (
          <>
            <Segmented
              size="sm"
              value={section}
              onChange={setSection}
              items={[
                { id: "guion", label: "Guion" },
                { id: "refs", label: "Referencias" },
                { id: "ajustes", label: "Ajustes" },
                { id: "continuidad", label: "Continuidad" },
                { id: "envio", label: "Envío" },
              ]}
            />
            {section === "guion" && (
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
            )}
            {section === "refs" && (
              <ShotRefsPanel
                shot={shot}
                preview={preview}
                previewLoading={previewLoading}
                previewError={previewError}
                refs={refs}
                setUploads={setUploads}
                wardrobeChars={wardrobeChars}
                setLooks={setLooks}
                audioMode={audioMode}
                effectiveMode={effectiveMode}
              />
            )}
            {section === "ajustes" && settings}
            {section === "continuidad" && <ShotContinuityTab shot={shot} prevShot={prevShot} transition={transition} />}
            {section === "envio" && <ShotSendTab shot={shot} preview={preview} previewLoading={previewLoading} fetchPreview={() => void fetchPreview()} lastDebugJob={lastDebugJob} />}
          </>
        )}
      </div>
    </div>
  );
}
