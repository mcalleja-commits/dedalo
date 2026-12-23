"use client";
import { episodeLabel, formatLabel } from "@/lib/seasons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStudio, type StudioView } from "@/lib/store";
import { Play, RotateCcw, ChevronRight, Flag, Volume2, VolumeX, Pause, Captions, CaptionsOff, Loader2, Maximize2, Minimize2, Share2, Copy, Check, ExternalLink, SkipBack, SkipForward } from "lucide-react";
import type { SeriesGraph, StoryNode, Shot } from "@/lib/types";

interface PlayerViewCoreProps {
  graph: SeriesGraph;
  onPathChange?: (path: { nodeId: string; nodeCode: string; choiceId?: string }[]) => void;
  onNodeSelect?: (nodeId: string) => void;
  onViewChange?: (view: StudioView) => void;
}

type Vars = Record<string, number>;

function initVars(list: { name: string; initial_value?: string | null }[]): Vars {
  const v: Vars = {};
  for (const x of list) v[x.name] = Number(x.initial_value ?? 0) || 0;
  return v;
}

function applyEffect(effect: string | null | undefined, vars: Vars): Vars {
  if (!effect) return vars;
  const next = { ...vars };
  for (const part of effect.split(/[;,\n]/)) {
    const m = part.trim().match(/^([A-Za-z_]\w*)\s*(\+=|-=|=)\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) continue;
    const [, name, opr, numStr] = m;
    const n = Number(numStr);
    if (!(name in next)) next[name] = 0;
    next[name] = opr === "+=" ? next[name] + n : opr === "-=" ? next[name] - n : n;
  }
  return next;
}

/** Evalúa condiciones simples sobre variables para mostrar/ocultar opciones.
 * Ejemplo: effect="trust>=5" o "trust<3". Si no hay condición, siempre true. */
function evalCondition(condition: string | null | undefined, vars: Vars): boolean {
  if (!condition) return true;
  const m = condition.trim().match(/^([A-Za-z_]\w*)\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return true; // Si no parsea, mostrar por defecto
  const [, varName, op, valStr] = m;
  const val = Number(valStr);
  const current = vars[varName] ?? 0;
  switch (op) {
    case ">=": return current >= val;
    case "<=": return current <= val;
    case ">": return current > val;
    case "<": return current < val;
    case "==": return current === val;
    case "!=": return current !== val;
    default: return true;
  }
}

/** Reproductor interactivo con la regla de la PAUSA de decisión (E5).
 * Recibe un grafo por props y:
 * - Reproduce desde el nodo `is_start`, encadenando los `clip_video_url` de los planos por `order_index`
 * - Mantiene variables invisibles (inicializadas desde `Variable.initial_value`)
 * - Las opciones NO se ven desde el principio: solo aparecen en el momento `decision_cue` (default 'end')
 * - PAUSA TOTAL cuando el overlay de decisión está visible
 * - Al elegir una opción: aplica `effect` sobre variables y salta al `to_node_id`
 * - Evalúa condiciones por variable para mostrar/ocultar opciones
 * - Registra la ruta recorrida y la expone por `onPathChange` */
export function PlayerViewCore({ graph, onPathChange, onNodeSelect, onViewChange }: PlayerViewCoreProps) {

  const startNode = useMemo(() => graph.nodes.find((n) => n.is_start) ?? graph.nodes[0], [graph.nodes]);
  const [vars, setVars] = useState<Vars>(() => initVars(graph.variables));
  // `path` = capítulos (nodos) recorridos; `pathPos` = índice del capítulo actual dentro de `path`
  // (-1 = aún en la portada). `varsStack[i]` guarda las variables AL ENTRAR a `path[i]`, para poder
  // retroceder de capítulo restaurando el estado exacto. `currentId` se deriva de la posición.
  const [path, setPath] = useState<string[]>([]);
  const [varsStack, setVarsStack] = useState<Vars[]>([]);
  const [pathPos, setPathPos] = useState<number>(-1);
  const currentId = pathPos >= 0 ? (path[pathPos] ?? null) : null;
  const [playIdx, setPlayIdx] = useState<number>(-1); // índice de línea de audio
  const [showSubs, setShowSubs] = useState(true);
  const [soundOn, setSoundOn] = useState(true); // audio NATIVO del clip (Grok trae voz+ambiente)
  const [paused, setPaused] = useState(false); // play/pausa manual del clip
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [shotProgress, setShotProgress] = useState(0); // avance 0..1 del clip actual (para la barra)
  // Export / compartir: estado del enlace generado (snapshot HTML autocontenido subido a S3).
  const [sharing, setSharing] = useState(false);
  const [share, setShare] = useState<{ url: string; warn: string[]; isPublic: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Estado de reproducción de planos del nodo actual
  const [shotIdx, setShotIdx] = useState<number>(0); // índice del plano en reproducción
  const [showDecision, setShowDecision] = useState(false); // overlay de decisión visible
  // Crossfade: dos buffers de vídeo (A=capa 0, B=capa 1) que se funden al cambiar de plano.
  const vA = useRef<HTMLVideoElement | null>(null);
  const vB = useRef<HTMLVideoElement | null>(null);
  const [active, setActive] = useState<0 | 1>(0); // qué capa está en primer plano
  const activeRef = useRef<0 | 1>(0);
  activeRef.current = active;
  const getActiveVideo = () => (activeRef.current === 0 ? vA.current : vB.current);

  const current: StoryNode | undefined = currentId ? graph.nodes.find((n) => n.id === currentId) : undefined;
  const lines = useMemo(
    () => (current ? graph.lines.filter((l) => l.node_id === current.id).sort((a, b) => a.order_index - b.order_index) : []),
    [current, graph.lines],
  );
  const shots = useMemo(
    () => (current ? graph.shots.filter((s) => s.node_id === current.id).sort((a, b) => a.order_index - b.order_index) : []),
    [current, graph.shots],
  );
  const outgoing = current ? graph.choices.filter((c) => c.from_node_id === current.id).sort((a, b) => a.order_index - b.order_index) : [];

  // Opciones visibles según condiciones sobre variables
  const visibleChoices = useMemo(
    () => outgoing.filter((c) => evalCondition(c.effect, vars)),
    [outgoing, vars],
  );

  const locImg = current?.location_id ? graph.locations.find((l) => l.id === current.location_id)?.image_url : undefined;
  const poster = shots[0]?.start_frame_url || current?.frame_image_url || locImg || undefined;
  const audible = lines.filter((l) => l.audio_url);

  const activeLine = playIdx >= 0 ? lines[playIdx] : undefined;
  const activeChar = activeLine?.character_id ? graph.characters.find((c) => c.id === activeLine.character_id) : undefined;
  const avatarClip = activeLine?.kind === "dialogue" ? activeChar?.avatar_clip_url || undefined : undefined;

  // Reproducción secuencial de las voces
  const playAudioFrom = (i: number) => {
    const list = lines.filter((l) => l.audio_url);
    if (i >= list.length) { setPlayIdx(-1); return; }
    const line = list[i];
    setPlayIdx(lines.indexOf(line));
    const el = audioRef.current;
    if (el && line.audio_url) { el.src = line.audio_url; void el.play().catch(() => setPlayIdx(-1)); }
  };
  const onAudioEnded = () => {
    const list = lines.filter((l) => l.audio_url);
    const pos = list.indexOf(lines[playIdx]);
    playAudioFrom(pos + 1);
  };
  const stopAudio = () => { audioRef.current?.pause(); setPlayIdx(-1); };

  // Play / Pausa manual del clip (y de la voz TTS si la hubiera)
  const togglePlay = () => {
    const v = getActiveVideo();
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      if (playIdx >= 0) void audioRef.current?.play().catch(() => {});
      setPaused(false);
    } else {
      v.pause();
      audioRef.current?.pause();
      setPaused(true);
    }
  };

  // Pantalla completa sobre el contenedor del reproductor
  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen().catch(() => {});
  };
  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // REGLA DE LA PAUSA: las opciones aparecen en decision_cue (default 'end') y CONGELAN la reproducción
  const handleDecisionCue = () => {
    // Solo es DECISIÓN si hay 2+ opciones. Con 0 = final; con 1 = flujo lineal (encadena solo).
    if (!current || current.is_ending || visibleChoices.length < 2) return;
    // Congelar reproducción
    getActiveVideo()?.pause();
    stopAudio();
    setShowDecision(true);
  };

  // Encadenar planos del nodo
  const onVideoEnded = () => {
    const nextIdx = shotIdx + 1;
    if (nextIdx < shots.length) {
      // Siguiente plano
      setShotIdx(nextIdx);
    } else {
      // Terminó el último plano del nodo
      if (visibleChoices.length >= 2) {
        // Decisión real: muestra el overlay (en decision_cue 'end')
        if ((current?.decision_cue ?? "end") === "end") handleDecisionCue();
      } else if (visibleChoices.length === 1) {
        // Flujo lineal ("continuar"): encadena automáticamente a la siguiente escena, sin overlay.
        const c = visibleChoices[0];
        choose(c.to_node_id, c.effect, c.id);
      }
      // 0 opciones → es un final: no hace nada (se muestra el bloque de "Fin").
    }
  };

  // Listener para decision_cue en timestamp (si no es 'end')
  useEffect(() => {
    const video = getActiveVideo();
    if (!video || !current || showDecision) return;
    const decisionCue = current.decision_cue ?? "end";
    if (decisionCue === "end" || decisionCue === "start") return;

    const cueTime = Number(decisionCue);
    if (isNaN(cueTime)) return;

    const checkTime = () => {
      if (video.currentTime >= cueTime && !showDecision) {
        handleDecisionCue();
      }
    };
    video.addEventListener("timeupdate", checkTime);
    return () => video.removeEventListener("timeupdate", checkTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, shotIdx, showDecision, active]);

  // Reinicia el avance de la barra al cambiar de plano o de escena.
  useEffect(() => { setShotProgress(0); }, [currentId, shotIdx]);

  // CROSSFADE: al cambiar de plano, carga el clip en el buffer INACTIVO, lo reproduce y funde.
  useEffect(() => {
    const cs = shots[shotIdx];
    if (!currentId || !cs?.clip_video_url) return;
    const clip = cs.clip_video_url;
    const inactive: 0 | 1 = activeRef.current === 0 ? 1 : 0;
    const el = inactive === 0 ? vA.current : vB.current;
    if (!el) return;
    if (el.src !== clip) { el.src = clip; el.load(); }
    el.currentTime = 0;
    el.muted = !soundOn;
    const onReady = () => { void el.play().catch(() => {}); setActive(inactive); };
    el.addEventListener("canplay", onReady, { once: true });
    // Si ya está listo (cacheado), dispara igualmente
    if (el.readyState >= 3) onReady();
    return () => el.removeEventListener("canplay", onReady);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, shotIdx, shots]);

  // Tras el fundido, pausa el buffer que quedó detrás (ahorra recursos y evita audio solapado).
  useEffect(() => {
    const behind = active === 0 ? vB.current : vA.current;
    const t = setTimeout(() => behind?.pause(), 520);
    return () => clearTimeout(t);
  }, [active]);

  // Robustez: si el plano actual NO tiene clip, no se queda colgado en el placeholder.
  // Muestra el fotograma ~2,5s y avanza (al siguiente plano o a la decisión) como si el clip
  // hubiera terminado. Así la reproducción —y la interactividad— nunca se bloquea por un hueco.
  useEffect(() => {
    if (!currentId || shots.length === 0 || showDecision) return;
    const s = shots[shotIdx];
    if (!s || s.clip_video_url) return; // hay clip: avanza por onEnded del vídeo
    const t = setTimeout(() => onVideoEnded(), 2500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, shotIdx, shots, showDecision]);

  // Al cambiar de nodo, resetear planos y audio
  useEffect(() => {
    stopAudio();
    setShotIdx(0);
    setShowDecision(false);
    if (currentId && audible.length > 0) {
      const t = setTimeout(() => playAudioFrom(0), 400);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  // Si decision_cue es 'start', mostrar opciones al entrar al nodo
  useEffect(() => {
    if (!current || current.is_ending || visibleChoices.length === 0) return;
    if (current.decision_cue === "start") {
      handleDecisionCue();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, visibleChoices.length]);

  // Exporta la serie a un HTML interactivo autocontenido y lo sube a S3; devuelve el enlace. No gasta.
  const exportShare = async () => {
    setSharing(true);
    setShare(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/series/${graph.series.id}/export`, { method: "POST" });
      const j = (await res.json()) as {
        ok: boolean; url?: string; error?: string; nodesWithoutClips?: string[]; public?: boolean;
      };
      if (!j.ok || !j.url) throw new Error(j.error || "Error al exportar");
      setShare({ url: j.url, warn: j.nodesWithoutClips ?? [], isPublic: !!j.public });
    } catch (e) {
      alert(`No se pudo exportar: ${(e as Error).message}`);
    } finally {
      setSharing(false);
    }
  };
  const copyLink = () => {
    if (!share) return;
    void navigator.clipboard.writeText(share.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const reportPath = (ids: string[]) => {
    if (!onPathChange) return;
    onPathChange(ids.map((id) => {
      const n = graph.nodes.find((x) => x.id === id);
      return { nodeId: id, nodeCode: n?.code ?? id };
    }));
  };

  const start = () => {
    const iv = initVars(graph.variables);
    setVars(iv);
    if (!startNode) { setPath([]); setVarsStack([]); setPathPos(-1); return; }
    setPath([startNode.id]);
    setVarsStack([iv]);
    setPathPos(0);
    reportPath([startNode.id]);
  };

  const choose = (toId: string, effect?: string | null, _choiceId?: string) => {
    setShowDecision(false);
    stopAudio();
    const nextVars = applyEffect(effect, vars);
    setVars(nextVars);
    // Trunca cualquier capítulo "hacia delante" (si habíamos retrocedido) y añade el nuevo nodo.
    const newPath = [...path.slice(0, pathPos + 1), toId];
    setPath(newPath);
    setVarsStack((s) => [...s.slice(0, pathPos + 1), nextVars]);
    setPathPos(newPath.length - 1);
    reportPath(newPath);
  };

  // ── Navegación entre capítulos (nodos) ──
  // Anterior: retrocede un capítulo y restaura las variables que había al entrar a él.
  const prevEpisode = () => {
    if (pathPos <= 0) return;
    setShowDecision(false);
    stopAudio();
    const i = pathPos - 1;
    setPathPos(i);
    setVars(varsStack[i] ?? initVars(graph.variables));
  };
  // Siguiente: si el capítulo actual tiene una DECISIÓN real (2+ opciones), muestra el overlay para
  // que el usuario elija (no podemos adivinar la rama). Si es lineal, encadena; si ya habíamos
  // retrocedido sobre un camino ya recorrido, lo reproduce de nuevo restaurando su estado.
  const nextEpisode = () => {
    if (!current || current.is_ending) return;
    if (visibleChoices.length >= 2) {
      getActiveVideo()?.pause();
      stopAudio();
      setShowDecision(true);
      return;
    }
    if (pathPos < path.length - 1) {
      const i = pathPos + 1;
      setShowDecision(false);
      stopAudio();
      setPathPos(i);
      setVars(varsStack[i] ?? vars);
      return;
    }
    if (visibleChoices.length === 1) {
      const c = visibleChoices[0];
      choose(c.to_node_id, c.effect, c.id);
    }
  };

  if (!startNode) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No hay nodos para reproducir.</div>;

  const atEnd = !!current && (current.is_ending || visibleChoices.length === 0);
  const currentShot = shots[shotIdx];
  const hasClip = currentShot?.clip_video_url;
  const canPrevEpisode = pathPos > 0;
  const canNextEpisode = !!current && !current.is_ending && (visibleChoices.length >= 1 || pathPos < path.length - 1);

  return (
    <div className="flex h-full flex-col items-center gap-3 overflow-y-auto p-6">
      <audio ref={audioRef} onEnded={onAudioEnded} className="hidden" />

      {/* Exportar y compartir: genera un HTML interactivo (snapshot) y lo sube a S3 → enlace público. */}
      <div className="flex w-full max-w-[400px] flex-col gap-2">
        <button
          onClick={exportShare}
          disabled={sharing}
          className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs font-semibold text-foreground transition hover:border-primary hover:text-primary disabled:opacity-60"
          title="Genera un enlace para compartir la serie (vídeos desde el CDN, no se regenera nada)"
        >
          {sharing ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />}
          {sharing ? "Exportando…" : "Exportar y compartir"}
        </button>
        {share && (
          <div className="rounded-lg border border-border bg-background/60 p-2">
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={share.url}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded border border-border bg-card px-2 py-1 text-[11px] text-foreground/90 outline-none"
              />
              <button onClick={copyLink} title="Copiar enlace" className="shrink-0 rounded border border-border p-1.5 text-muted-foreground hover:text-primary">
                {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
              </button>
              <a href={share.url} target="_blank" rel="noreferrer" title="Abrir" className="shrink-0 rounded border border-border p-1.5 text-muted-foreground hover:text-primary">
                <ExternalLink className="size-3.5" />
              </a>
            </div>
            {!share.isPublic && (
              <p className="mt-1.5 text-[10px] text-amber-500/90">URL local (solo este entorno). Configura S3 para un enlace realmente compartible.</p>
            )}
            {share.warn.length > 0 && (
              <p className="mt-1.5 text-[10px] text-amber-500/90">Episodios sin clips (se verán como huecos): {share.warn.join(", ")}.</p>
            )}
          </div>
        )}
      </div>

      {Object.keys(vars).length > 0 && currentId && (
        <div className="flex flex-wrap justify-center gap-2 text-[11px]">
          {Object.entries(vars).map(([k, val]) => (
            <span key={k} className="rounded-full border border-border bg-card/60 px-2 py-0.5"><code className="text-primary">{k}</code> = {val}</span>
          ))}
        </div>
      )}

      {/* Envoltorio de fullscreen: en pantalla completa centra el 9:16 sobre fondo negro
          (bandas a los lados) para que el vídeo vertical se vea ENTERO, sin recortar. */}
      <div
        ref={containerRef}
        className={isFullscreen ? "flex h-screen w-screen items-center justify-center bg-black" : "contents"}
      >
      <div
        className={`relative flex aspect-[9/16] shrink-0 flex-col overflow-hidden border border-border bg-black shadow-2xl ${isFullscreen ? "h-full max-h-screen w-auto rounded-none border-0" : "w-full max-w-[400px] rounded-2xl"}`}
      >
        {/* Capa de vídeo con CROSSFADE: dos buffers persistentes (A y B) que se funden al cambiar
            de plano. Se cargan de forma imperativa (efecto) para precargar y fundir sin corte negro. */}
        {currentId ? (
          <>
            <video
              ref={vA}
              poster={currentShot?.start_frame_url || poster}
              muted={!soundOn || active !== 0}
              playsInline
              onEnded={() => { if (activeRef.current === 0) onVideoEnded(); }}
              onPlay={() => { if (activeRef.current === 0) setPaused(false); }}
              onPause={() => { if (activeRef.current === 0) setPaused(true); }}
              onTimeUpdate={(e) => { if (activeRef.current === 0) { const v = e.currentTarget; if (v.duration) setShotProgress(v.currentTime / v.duration); } }}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${active === 0 ? "opacity-100" : "opacity-0"}`}
            />
            <video
              ref={vB}
              poster={currentShot?.start_frame_url || poster}
              muted={!soundOn || active !== 1}
              playsInline
              onEnded={() => { if (activeRef.current === 1) onVideoEnded(); }}
              onPlay={() => { if (activeRef.current === 1) setPaused(false); }}
              onPause={() => { if (activeRef.current === 1) setPaused(true); }}
              onTimeUpdate={(e) => { if (activeRef.current === 1) { const v = e.currentTarget; if (v.duration) setShotProgress(v.currentTime / v.duration); } }}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${active === 1 ? "opacity-100" : "opacity-0"}`}
            />
            {/* Placeholder si el plano actual aún no tiene clip */}
            {currentShot && !hasClip && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-zinc-900 to-black">
                {currentShot.start_frame_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentShot.start_frame_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />
                ) : null}
                <div className="relative z-10 text-white/50"><Loader2 className="size-8 animate-spin" /></div>
              </div>
            )}
            {/* Sin planos: póster estático de la escena */}
            {!currentShot && poster && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={poster} alt="" className="absolute inset-0 h-full w-full object-cover" />
            )}
          </>
        ) : graph.series.cover_url ? (
          // Pantalla de inicio: portada (key art) de la serie de fondo
          // eslint-disable-next-line @next/next/no-img-element
          <img src={graph.series.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : null}
        {/* Durante la reproducción: degradado para legibilidad del HUD/subtítulos */}
        {currentId && <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/40" />}
        {/* Pantalla de inicio: velo SOLO abajo (donde va el texto); arriba transparente para ver la portada */}
        {!currentId && <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-transparent" />}

        {/* Barra de progreso del episodio: un segmento por plano (clip) */}
        {currentId && shots.length > 0 && !showDecision && (
          <div className="absolute inset-x-0 top-0 z-10 flex gap-1 px-2 pt-2">
            {shots.map((_, i) => (
              <button
                key={i}
                onClick={() => { setShowDecision(false); setShotIdx(i); }}
                title={`Ir al plano ${i + 1} de ${shots.length}`}
                className="group relative -my-2 flex-1 cursor-pointer py-2"
              >
                <span className="block h-1 overflow-hidden rounded-full bg-white/25 transition group-hover:bg-white/50">
                  <span
                    className="block h-full rounded-full bg-primary transition-[width] duration-150 ease-linear"
                    style={{ width: `${(i < shotIdx ? 1 : i === shotIdx ? shotProgress : 0) * 100}%` }}
                  />
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Inset de avatar hablante (lip-sync) */}
        {currentId && avatarClip && !showDecision && (
          <video
            key={avatarClip}
            src={avatarClip}
            autoPlay
            loop
            muted
            playsInline
            className="absolute right-3 top-12 z-10 h-28 w-20 rounded-lg border border-white/20 object-cover shadow-xl"
          />
        )}

        {/* Overlay de decisión (PAUSA TOTAL) */}
        {showDecision && current && (
          <div className="absolute inset-0 z-20 flex flex-col justify-end bg-gradient-to-t from-black via-black/80 to-transparent p-5">
            {current.decision_prompt && (
              <p className="mb-3 text-center text-base font-semibold text-white drop-shadow">
                {current.decision_prompt}
              </p>
            )}
            <div className="space-y-2">
              {visibleChoices.map((c) => (
                <button
                  key={c.id}
                  onClick={() => choose(c.to_node_id, c.effect, c.id)}
                  className="group flex w-full items-center justify-between gap-2 rounded-xl border border-white/25 bg-black/70 px-4 py-3 text-left text-sm text-white backdrop-blur transition hover:border-primary hover:bg-black/90"
                >
                  <span>{c.label}</span>
                  <ChevronRight className="size-4 shrink-0 text-white/60 transition group-hover:translate-x-0.5 group-hover:text-primary" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="relative flex flex-1 flex-col p-5">
          {!currentId ? (
            <div className="flex flex-1 flex-col items-center justify-end pb-2 text-center">
              <div className="text-[10px] uppercase tracking-[0.2em] text-primary drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">{formatLabel(graph.series.format)}</div>
              <h2 className="text-gradient-gold mt-2 text-2xl font-bold leading-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">{graph.series.title}</h2>
              {graph.series.logline && <p className="mt-2 max-w-[90%] text-sm text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)]">{graph.series.logline}</p>}
              <button onClick={start} className="mt-6 flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg transition hover:brightness-110">
                <Play className="size-4" /> Empezar
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <div className="rounded-full bg-black/40 px-2 py-0.5 text-[10px] uppercase tracking-wider text-primary backdrop-blur">{current ? episodeLabel(current, graph.seasons ?? []) : ""}{current?.is_ending ? " · final" : ""}</div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => setShowSubs((s) => !s)} title="Subtítulos" className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white">
                    {showSubs ? <Captions className="size-3.5" /> : <CaptionsOff className="size-3.5" />}
                  </button>
                  <button
                    onClick={() => {
                      setSoundOn((s) => {
                        const next = !s;
                        const v = getActiveVideo();
                        if (v) {
                          v.muted = !next;
                          if (next) void v.play().catch(() => {});
                        }
                        return next;
                      });
                    }}
                    title={soundOn ? "Silenciar" : "Activar sonido"}
                    className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white"
                  >
                    {soundOn ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
                  </button>
                  <button onClick={prevEpisode} disabled={!canPrevEpisode} title="Capítulo anterior" className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white disabled:opacity-30">
                    <SkipBack className="size-3.5" />
                  </button>
                  <button onClick={togglePlay} title={paused ? "Reproducir" : "Pausa"} className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white">
                    {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                  </button>
                  <button onClick={nextEpisode} disabled={!canNextEpisode} title="Capítulo siguiente" className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white disabled:opacity-30">
                    <SkipForward className="size-3.5" />
                  </button>
                  <button onClick={toggleFullscreen} title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"} className="rounded-full bg-black/40 p-1 text-white/80 backdrop-blur hover:text-white">
                    {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                  </button>
                  {audible.length > 0 && (
                    <button onClick={() => (playIdx >= 0 ? stopAudio() : playAudioFrom(0))} className="flex items-center gap-1 rounded-full bg-primary/20 px-2 py-0.5 text-[10px] text-primary backdrop-blur">
                      {playIdx >= 0 ? <Pause className="size-3" /> : <Volume2 className="size-3" />} {playIdx >= 0 ? "pausar" : "reproducir"}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1" />

              {/* Subtítulo de la línea actual */}
              {showSubs && !showDecision && (
                <div className="mb-3 min-h-[3.5rem]">
                  {activeLine ? (
                    <div className="rounded-xl bg-black/55 px-3 py-2 text-center backdrop-blur">
                      <div className="mb-0.5 text-[10px] uppercase tracking-wider text-primary/90">
                        {activeLine.kind === "narration" ? "narrador" : activeLine.speaker || "personaje"}
                      </div>
                      <div className={`text-[15px] leading-snug text-white ${activeLine.kind === "narration" ? "italic text-white/90" : ""}`}>
                        {activeLine.text}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Final (si no hay decisiones) */}
              {!showDecision && atEnd && (
                <div className="rounded-xl border border-[oklch(0.7_0.13_300)]/40 bg-[oklch(0.3_0.08_300)]/60 p-3 text-center backdrop-blur">
                  <div className="flex items-center justify-center gap-1.5 text-sm font-semibold text-[oklch(0.85_0.12_300)]"><Flag className="size-4" /> {current?.ending_label || "Fin del camino"}</div>
                  <button onClick={start} className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/30 px-4 py-1.5 text-xs text-white hover:border-primary hover:text-primary"><RotateCcw className="size-3.5" /> Volver a empezar</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      </div>

      {currentId && (
        <div className="flex max-w-[400px] flex-wrap items-center justify-center gap-1 text-[10px] text-muted-foreground">
          {path.map((id, i) => {
            const n = graph.nodes.find((x) => x.id === id);
            const handleClick = () => {
              if (onNodeSelect) onNodeSelect(id);
              if (onViewChange) onViewChange("graph");
            };
            return <span key={i}>{i > 0 && " → "}<button onClick={handleClick} className="hover:text-primary">{n ? episodeLabel(n, graph.seasons ?? []) : ""}</button></span>;
          })}
        </div>
      )}
    </div>
  );
}

/** Wrapper que conecta PlayerViewCore con el store global del estudio.
 * Usado desde el estudio (mantiene compatibilidad con la implementación anterior). */
export function PlayerView() {
  const graph = useStudio((s) => s.graph);
  const setView = useStudio((s) => s.setView);
  const selectNode = useStudio((s) => s.selectNode);

  if (!graph) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Cargando…</div>;

  return (
    <PlayerViewCore
      graph={graph}
      onNodeSelect={selectNode}
      onViewChange={setView}
    />
  );
}
