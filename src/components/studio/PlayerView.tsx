"use client";
import { episodePlayback } from "@/lib/playback";
import { formatLabel, seasonNoun } from "@/lib/seasons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { episodeVideo, subtitleCues, subtitleLanguages } from "@/lib/i18n/subtitles";
import { seriesLanguages } from "@/lib/i18n/languages";
import { useStudio, type StudioView } from "@/lib/store";
import { Play, RotateCcw, ChevronRight, Flag, Volume2, VolumeX, Pause, Captions, CaptionsOff, Loader2, Maximize2, Minimize2, Share2, Copy, Check, ExternalLink, SkipBack, SkipForward, Waypoints, X, Clapperboard, Languages } from "lucide-react";
import type { Season, SeriesGraph, StoryNode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, IconButton } from "@/components/ui/primitives";
import { episodeName, episodeTitle } from "./episodes/episode-meta";
import { dubOutput, dubbedLanguages, languageName, languageShort, originalLanguage } from "./dubs/dub-utils";
import { SubtitleOverlay } from "./player/SubtitleOverlay";

interface PlayerViewCoreProps {
  graph: SeriesGraph;
  onPathChange?: (path: { nodeId: string; nodeCode: string; choiceId?: string }[]) => void;
  onNodeSelect?: (nodeId: string) => void;
  onViewChange?: (view: StudioView) => void;
  /** Pestañas de la sección (Ver la serie · Doblajes), bajo la cabecera. */
  headerSlot?: React.ReactNode;
  /** Idioma del doblaje que se ve (null = el original). Si el episodio no está montado en él, se ve el original. */
  lang?: string | null;
  onLangChange?: (lang: string | null) => void;
}

type Vars = Record<string, number>;

/** «T1 · Episodio 3» en una serie con temporadas; «Episodio 3» / «Final» en el resto. */
function playerLabel(node: StoryNode, seasons: Season[]): string {
  const season = node.season_id ? seasons.find((s) => s.id === node.season_id) : undefined;
  const ep = episodeName(node, seasons, false);
  if (season?.kind === "season") return `T${season.number} · ${ep}`;
  return ep;
}

/** Botón redondo translúcido sobre el vídeo (HUD). */
function HudButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-full bg-black/45 text-white/85 ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-black/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4"
    >
      {children}
    </button>
  );
}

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
 * - Reproduce desde el nodo `is_start`: de cada episodio, su MONTAJE FINAL si existe; si no, sus clips
 *   (`clip_video_url` por `order_index`) como vista previa (ver `episodePlayback`)
 * - Mantiene variables invisibles (inicializadas desde `Variable.initial_value`)
 * - Las opciones NO se ven desde el principio: solo aparecen en el momento `decision_cue` (default 'end')
 * - PAUSA TOTAL cuando el overlay de decisión está visible
 * - Al elegir una opción: aplica `effect` sobre variables y salta al `to_node_id`
 * - Evalúa condiciones por variable para mostrar/ocultar opciones
 * - Registra la ruta recorrida y la expone por `onPathChange` */
export function PlayerViewCore({ graph, onPathChange, onNodeSelect, onViewChange, headerSlot, lang = null, onLangChange }: PlayerViewCoreProps) {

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
  // `urls`: un enlace por idioma (…/<locale>/index.html) si la publicación los trae; si no, solo `url`.
  const [share, setShare] = useState<{ url: string; urls: ShareUrl[]; warn: string[]; isPublic: boolean } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  // true cuando terminó el último clip del episodio actual (para la pantalla de final).
  const [episodeEnded, setEpisodeEnded] = useState(false);
  const advanced = useAdvanced();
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
  const getActiveVideo = useCallback(() => (activeRef.current === 0 ? vA.current : vB.current), []);

  const current: StoryNode | undefined = currentId ? graph.nodes.find((n) => n.id === currentId) : undefined;
  // Qué se ve del episodio: su montaje final (voces, música, rótulos y subtítulos ya dentro) o, si aún
  // no está montado, sus clips encadenados como vista previa. Ver src/lib/playback.ts.
  // Con un doblaje elegido, el montaje de ese idioma (si el episodio lo tiene); si no, el original.
  const dubbed = current && lang ? dubOutput(current, lang) : null;
  const playback = useMemo(() => {
    if (!current) return null;
    const base = episodePlayback(current, graph.shots);
    if (!dubbed || base.source !== "montage") return base;
    return { source: "montage" as const, segments: [{ ...base.segments[0], id: `montage:${current.id}:${lang}`, clip_video_url: dubbed.url }] };
  }, [current, graph.shots, dubbed, lang]);
  const languages = useMemo(() => dubbedLanguages(graph), [graph]);
  const [menu, setMenu] = useState<"audio" | "subs" | null>(null);
  // Subtítulos: «auto» = en el idioma del audio elegido; «off» = sin; o un idioma concreto.
  const [subChoice, setSubChoice] = useState<string>("auto");
  // Al cambiar de idioma a mitad del episodio, el vídeo nuevo sigue en el mismo segundo.
  const resumeAt = useRef<number | null>(null);
  const changeLang = (next: string | null) => {
    setMenu(null);
    if (next === lang) return;
    // Los subtítulos vuelven a seguir al audio (salvo si se quitaron).
    if (subChoice !== "off") setSubChoice("auto");
    const v = getActiveVideo();
    const nextUrl = next && current ? (dubOutput(current, next)?.url ?? null) : null;
    if (v && current && !v.ended && nextUrl !== (dubbed?.url ?? null)) resumeAt.current = v.currentTime;
    onLangChange?.(next);
  };
  const montaged = playback?.source === "montage";
  const shots = useMemo(() => playback?.segments ?? [], [playback]);
  // Con montaje, las voces y los subtítulos ya van en el vídeo: no se reproducen ni se pintan aparte.
  const lines = useMemo(
    () => (current && !montaged ? graph.lines.filter((l) => l.node_id === current.id).sort((a, b) => a.order_index - b.order_index) : []),
    [current, montaged, graph.lines],
  );
  // Subtítulos como pista (el vídeo maestro va limpio): tiempos del vídeo que se ve, texto en el idioma
  // elegido. Solo con montaje final y si no van ya dibujados en el vídeo (`burn_subtitles`).
  const originalLang = originalLanguage(graph).lang;
  const allLangs = useMemo(() => seriesLanguages(graph.series, graph.languages ?? []).map((l) => l.lang), [graph.series, graph.languages]);
  const nodeLines = useMemo(() => (current ? graph.lines.filter((l) => l.node_id === current.id) : []), [current, graph.lines]);
  const burned = current?.montage?.mix?.burn_subtitles === true;
  const videoLang = montaged && current ? episodeVideo(current, lang ?? originalLang, originalLang).lang : null;
  const subOffer = useMemo(
    () => (current && videoLang && !burned ? subtitleLanguages(current, nodeLines, videoLang, originalLang, allLangs) : []),
    [current, videoLang, burned, nodeLines, originalLang, allLangs],
  );
  const subLang = (() => {
    if (subChoice === "off" || !subOffer.length) return null;
    const want = subChoice === "auto" ? (lang ?? originalLang) : subChoice;
    if (subOffer.includes(want)) return want;
    return videoLang && subOffer.includes(videoLang) ? videoLang : null;
  })();
  const cues = useMemo(
    () => (current && videoLang && subLang ? subtitleCues(current, nodeLines, { videoLang, subLang, originalLang }).cues : []),
    [current, videoLang, subLang, nodeLines, originalLang],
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
      // 0 opciones → es un final: se muestra la pantalla de final.
      if (visibleChoices.length === 0) setEpisodeEnded(true);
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
    const resume = resumeAt.current;
    resumeAt.current = null;
    el.currentTime = resume ?? 0;
    el.muted = !soundOn;
    // setPaused(false): el onPlay de esta capa llega antes de que sea la activa y no lo marcaría.
    const onReady = () => { setPaused(false); void el.play().catch(() => setPaused(true)); setActive(inactive); };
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
    setEpisodeEnded(false);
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
    setShareError(null);
    setCopied(null);
    try {
      const res = await fetch(`/api/series/${graph.series.id}/export`, { method: "POST" });
      const j = (await res.json()) as {
        ok: boolean; url?: string; urls?: ShareUrl[]; error?: string; nodesWithoutClips?: string[]; public?: boolean;
      };
      if (!j.ok || !j.url) throw new Error(j.error || "Error al exportar");
      const urls = (j.urls ?? []).filter((u) => !!u?.url);
      setShare({ url: j.url, urls, warn: j.nodesWithoutClips ?? [], isPublic: !!j.public });
    } catch (e) {
      console.warn("[share] export", e);
      setShareError("No hemos podido crear el enlace. Inténtalo de nuevo en un momento.");
    } finally {
      setSharing(false);
    }
  };
  const copyLink = (url: string) => {
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(url);
      setTimeout(() => setCopied((c) => (c === url ? null : c)), 1500);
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

  if (!startNode) {
    return (
      <div className="flex h-full flex-col">
        {headerSlot && <div className="mx-auto w-full max-w-[1120px] px-8 pt-6">{headerSlot}</div>}
        <div className="flex flex-1 items-center justify-center p-8">
        <EmptyState
          icon={<Clapperboard />}
          title="Aún no hay nada que ver"
          description="Cuando tu serie tenga episodios con clips, podrás verla aquí de principio a fin, como la verá el espectador."
          className="w-full max-w-md"
        />
        </div>
      </div>
    );
  }

  const seasons = graph.seasons ?? [];
  const linear = graph.series.format === "linear";
  const atEnd = !!current && (current.is_ending || visibleChoices.length === 0);
  const currentShot = shots[shotIdx];
  const hasClip = currentShot?.clip_video_url;
  const canPrevEpisode = pathPos > 0;
  const canNextEpisode = !!current && !current.is_ending && (visibleChoices.length >= 1 || pathPos < path.length - 1);
  // Pantalla de final: al terminar el último clip (o en seguida si el episodio no tiene clips).
  const showEnd = !!current && atEnd && !showDecision && (episodeEnded || shots.length === 0);
  const endSeason = linear && current?.season_id ? seasons.find((s) => s.id === current.season_id) : undefined;
  const episodesCount = graph.nodes.length;
  const endingsCount = graph.nodes.filter((n) => n.is_ending).length;
  const nodeByCode = new Map(graph.nodes.map((n) => [n.code, n]));
  const toggleSound = () => {
    setSoundOn((s) => {
      const next = !s;
      const v = getActiveVideo();
      if (v) {
        v.muted = !next;
        if (next) void v.play().catch(() => {});
      }
      return next;
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <audio ref={audioRef} onEnded={onAudioEnded} className="hidden" />
      <div className="mx-auto flex min-h-full max-w-[1120px] flex-col px-8 py-6">
        {/* Cabecera: qué es esto y la acción de compartir */}
        <header className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">{graph.series.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {linear ? "Tu serie de principio a fin, como la verá el espectador." : "Tu film interactivo: elige en cada decisión y llega a uno de sus finales."}
            </p>
          </div>
          <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={exportShare} disabled={sharing} title="Crea un enlace para que otros vean la serie (no se genera nada nuevo)">
            {sharing ? <Loader2 className="animate-spin" /> : <Share2 />}
            {sharing ? "Creando enlace…" : share ? "Crear otro enlace" : "Compartir"}
          </Button>
        </header>

        {headerSlot && <div className="mt-5">{headerSlot}</div>}

        {(share || shareError) && (
          <Card className="mt-4 p-4">
            {shareError ? (
              <div className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 text-danger">{shareError}</span>
                <Button variant="ghost" size="sm" onClick={exportShare}>Reintentar</Button>
                <IconButton label="Cerrar" onClick={() => setShareError(null)}><X /></IconButton>
              </div>
            ) : share ? (
              <>
                {share.urls.length > 1 ? (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm font-medium text-foreground">Enlaces para compartir · uno por idioma</span>
                      <IconButton label="Cerrar" onClick={() => setShare(null)}><X /></IconButton>
                    </div>
                    <ul className="mt-2 space-y-2">
                      {share.urls.map((u) => (
                        <li key={u.url}>
                          <ShareLinkRow label={languageName(u.lang)} url={u.url} copied={copied === u.url} onCopy={() => copyLink(u.url)} />
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 text-sm font-medium text-foreground">Enlace para compartir</span>
                    <ShareLinkRow url={share.urls[0]?.url ?? share.url} copied={copied === (share.urls[0]?.url ?? share.url)} onCopy={() => copyLink(share.urls[0]?.url ?? share.url)} />
                    <IconButton label="Cerrar" onClick={() => setShare(null)}><X /></IconButton>
                  </div>
                )}
                {!share.isPublic && (
                  <p className="mt-2 text-xs text-warning">
                    {advanced ? "URL local (solo este entorno). Configura S3 para un enlace realmente compartible." : "Por ahora este enlace solo se abre en este equipo."}
                  </p>
                )}
                {share.warn.length > 0 && (
                  <p className="mt-2 text-xs text-warning">
                    Algunos episodios aún no tienen clips y se verán vacíos:{" "}
                    {share.warn.map((code) => {
                      const n = nodeByCode.get(code) ?? graph.nodes.find((x) => x.id === code);
                      return n ? playerLabel(n, seasons) : code;
                    }).join(", ")}.
                  </p>
                )}
              </>
            ) : null}
          </Card>
        )}

        <VarsStrip vars={vars} show={advanced && Object.keys(vars).length > 0 && !!currentId} />

        {/* Reproductor. En pantalla completa, este envoltorio es el que se amplía (fondo negro y el
            9:16 entero, sin recortar, con sus controles debajo). */}
        <div className="flex flex-1 flex-col items-center justify-center py-5">
          <div
            ref={containerRef}
            className={cn("flex flex-col items-center gap-4", isFullscreen && "h-screen w-screen justify-center bg-black py-4")}
          >
            <div
              className={cn(
                "relative flex aspect-[9/16] shrink-0 flex-col overflow-hidden bg-black",
                isFullscreen ? "h-[calc(100vh-6rem)] w-auto rounded-xl" : "rounded-2xl ring-1 ring-white/10 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.9)]",
              )}
              style={isFullscreen ? undefined : { width: `min(400px, calc((100vh - ${headerSlot ? 25.75 : 22}rem) * 9 / 16))`, minWidth: 260 }}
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
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-surface-2 to-black">
                      {currentShot.start_frame_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={currentShot.start_frame_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />
                      ) : null}
                      <div className="relative z-10 flex flex-col items-center gap-2 text-white/60">
                        <Loader2 className="size-6 animate-spin" />
                        <span className="text-xs">Este clip aún no está listo</span>
                      </div>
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
              ) : (
                <div className="absolute inset-0 bg-gradient-to-b from-surface-2 via-card to-black" />
              )}
              {/* Durante la reproducción: degradado para legibilidad del HUD/subtítulos */}
              {currentId && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/50" />}
              {/* Subtítulos de la pista elegida, sobre el vídeo */}
              {currentId && cues.length > 0 && !showDecision && !showEnd && <SubtitleOverlay cues={cues} getVideo={getActiveVideo} />}
              {/* Pantalla de inicio: velo SOLO abajo (donde va el texto); arriba transparente para ver la portada */}
              {!currentId && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/50 to-transparent" />}

              {/* Barra de progreso del episodio: un segmento por clip */}
              {currentId && shots.length > 0 && !showDecision && !showEnd && (
                <div className="absolute inset-x-0 top-0 z-10 flex gap-1 px-3 pt-3">
                  {shots.map((_, i) => (
                    <button
                      key={i}
                      onClick={() => { setShowDecision(false); setShotIdx(i); }}
                      title={montaged ? "Volver al principio del episodio" : `Ir al clip ${i + 1} de ${shots.length}`}
                      aria-label={montaged ? "Volver al principio del episodio" : `Ir al clip ${i + 1} de ${shots.length}`}
                      className="group relative -my-2 flex-1 cursor-pointer py-2"
                    >
                      <span className="block h-[3px] overflow-hidden rounded-full bg-white/25 transition group-hover:bg-white/50">
                        <span
                          className="block h-full rounded-full bg-white transition-[width] duration-150 ease-linear"
                          style={{ width: `${(i < shotIdx ? 1 : i === shotIdx ? shotProgress : 0) * 100}%` }}
                        />
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Rótulo del episodio y accesos rápidos (sonido, subtítulos, pantalla completa) */}
              {currentId && current && !showEnd && (
                <div className="absolute inset-x-0 top-0 z-10 flex items-start gap-3 px-4 pt-7">
                  <div className="min-w-0 flex-1 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                    <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-white/75">{playerLabel(current, seasons)}</div>
                    <div className="mt-0.5 truncate text-sm font-semibold text-white">{episodeTitle(current)}</div>
                    {!montaged && (
                      <div className="mt-1 inline-flex rounded-full bg-black/50 px-2 py-0.5 text-[11px] text-white/80 backdrop-blur-sm">
                        Vista previa · episodio sin montar
                      </div>
                    )}
                    {montaged && lang && !dubbed && (
                      <div className="mt-1 inline-flex rounded-full bg-black/50 px-2 py-0.5 text-[11px] text-white/80 backdrop-blur-sm">
                        Sin doblar al {languageName(lang).toLowerCase()} ·{" "}
                        {subLang === lang ? `original con subtítulos en ${languageName(lang).toLowerCase()}` : "en versión original"}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {/* Con montaje, los subtítulos se eligen en la barra de controles (pista por idioma). */}
                    {!montaged && (
                      <HudButton label={showSubs ? "Ocultar subtítulos" : "Mostrar subtítulos"} onClick={() => setShowSubs((s) => !s)}>
                        {showSubs ? <Captions /> : <CaptionsOff />}
                      </HudButton>
                    )}
                    <HudButton label={soundOn ? "Silenciar" : "Activar sonido"} onClick={toggleSound}>
                      {soundOn ? <Volume2 /> : <VolumeX />}
                    </HudButton>
                  </div>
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
                  className="absolute right-3 top-20 z-10 h-28 w-20 rounded-lg border border-white/20 object-cover shadow-xl"
                />
              )}

              {/* Overlay de decisión (PAUSA TOTAL) */}
              {showDecision && current && (
                <div className="absolute inset-0 z-20 flex flex-col justify-end bg-gradient-to-t from-black via-black/80 to-black/20 p-5 animate-in fade-in duration-300">
                  <div className="text-center text-[11px] font-medium uppercase tracking-[0.14em] text-primary">Tú decides</div>
                  {current.decision_prompt && (
                    <p className="mt-2 text-balance text-center text-base font-semibold leading-snug text-white drop-shadow">
                      {current.decision_prompt}
                    </p>
                  )}
                  <div className="mt-4 space-y-2">
                    {visibleChoices.map((c, i) => (
                      <button
                        key={c.id}
                        onClick={() => choose(c.to_node_id, c.effect, c.id)}
                        className="group flex w-full items-center gap-3 rounded-xl bg-white/10 px-3 py-3 text-left text-sm font-medium text-white ring-1 ring-white/15 backdrop-blur-md transition hover:bg-white/20 hover:ring-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-semibold text-white/90 transition group-hover:bg-primary group-hover:text-primary-foreground">
                          {String.fromCharCode(65 + i)}
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">{c.label}</span>
                        <ChevronRight className="size-4 shrink-0 text-white/50 transition group-hover:translate-x-0.5 group-hover:text-primary" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Pantalla de final */}
              {showEnd && current && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 p-6 text-center backdrop-blur-sm animate-in fade-in duration-500">
                  <span className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary ring-1 ring-primary/30">
                    <Flag className="size-5" />
                  </span>
                  <div className="mt-4 text-[11px] font-medium uppercase tracking-[0.14em] text-white/60">
                    {linear ? (endSeason ? `Fin de la ${seasonNoun(endSeason.kind, true)} ${endSeason.number}` : "Fin") : "Has llegado a un final"}
                  </div>
                  <div className="mt-2 text-balance text-xl font-semibold leading-tight text-white">
                    {current.ending_label?.trim() || (linear ? episodeTitle(current) : "Fin del camino")}
                  </div>
                  {!linear && endingsCount > 1 && (
                    <p className="mt-2 text-sm text-white/60">Esta historia tiene {endingsCount} finales. Vuelve a empezar y elige otro camino.</p>
                  )}
                  <div className="mt-6 flex flex-col items-center gap-2">
                    <button
                      onClick={start}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <RotateCcw className="size-4" /> Volver a empezar
                    </button>
                    {!linear && onViewChange && (
                      <button
                        onClick={() => onViewChange("episodes")}
                        className="inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm text-white/75 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Waypoints className="size-4" /> Ver el mapa de la historia
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="relative flex flex-1 flex-col p-5">
                {!currentId ? (
                  <div className="flex flex-1 flex-col items-center justify-end pb-3 text-center">
                    <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                      {formatLabel(graph.series.format)} · {episodesCount} {episodesCount === 1 ? "episodio" : "episodios"}
                    </div>
                    <h2 className="mt-2 text-balance text-2xl font-semibold leading-tight tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">{graph.series.title}</h2>
                    {graph.series.logline && <p className="mt-2 line-clamp-4 max-w-[92%] text-sm leading-relaxed text-white/85 drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)]">{graph.series.logline}</p>}
                    <button
                      onClick={start}
                      className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-black/40 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Play className="size-4 fill-current" /> {linear ? "Ver desde el principio" : "Empezar"}
                    </button>
                    {languages.length > 0 && (
                      <div role="radiogroup" aria-label="Idioma" className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
                        {[null, ...languages].map((code) => {
                          const on = code === lang;
                          return (
                            <button
                              key={code ?? "original"}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              onClick={() => changeLang(code)}
                              className={cn(
                                "inline-flex h-7 items-center rounded-full px-3 text-xs font-medium ring-1 backdrop-blur-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                on ? "bg-white text-black ring-white" : "bg-black/45 text-white/85 ring-white/15 hover:bg-black/65 hover:text-white",
                              )}
                            >
                              {languageName(code ?? originalLang)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex-1" />
                    {/* Subtítulo de la línea actual */}
                    {showSubs && !montaged && !showDecision && !showEnd && (
                      <div className="mb-1 min-h-[3.5rem]">
                        {activeLine ? (
                          <div className="rounded-xl bg-black/60 px-3 py-2 text-center backdrop-blur-sm">
                            <div className="mb-0.5 text-[11px] font-medium uppercase tracking-[0.14em] text-primary/90">
                              {activeLine.kind === "narration" ? "Narrador" : activeLine.speaker || "Personaje"}
                            </div>
                            <div className={`text-[15px] leading-snug text-white ${activeLine.kind === "narration" ? "italic text-white/90" : ""}`}>
                              {activeLine.text}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Controles del reproductor (debajo del vídeo; también en pantalla completa) */}
            {currentId && (
              <div className="relative z-10 flex items-center gap-1 rounded-full border border-border bg-card/80 p-1 shadow-lg backdrop-blur">
                <IconButton label="Episodio anterior" onClick={prevEpisode} disabled={!canPrevEpisode} className="size-9 rounded-full">
                  <SkipBack />
                </IconButton>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={showDecision || showEnd}
                  title={paused ? "Reproducir" : "Pausa"}
                  aria-label={paused ? "Reproducir" : "Pausa"}
                  className="inline-flex size-10 items-center justify-center rounded-full bg-foreground text-background transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                >
                  {paused ? <Play className="ml-0.5 size-4 fill-current" /> : <Pause className="size-4 fill-current" />}
                </button>
                <IconButton label={visibleChoices.length >= 2 && !current?.is_ending ? "Ir a la decisión" : "Episodio siguiente"} onClick={nextEpisode} disabled={!canNextEpisode} className="size-9 rounded-full">
                  <SkipForward />
                </IconButton>
                <span className="mx-1 h-5 w-px bg-border" />
                <IconButton label="Volver a empezar" onClick={start} className="size-9 rounded-full">
                  <RotateCcw />
                </IconButton>
                {languages.length > 0 && (
                  <div className="relative">
                    <ControlChip
                      open={menu === "audio"}
                      active={!!lang}
                      label={`Audio: ${languageName(lang ?? originalLang)}`}
                      onClick={() => setMenu((m) => (m === "audio" ? null : "audio"))}
                    >
                      <Languages />
                      {languageShort(lang ?? originalLang)}
                    </ControlChip>
                    {menu === "audio" && (
                      <PopMenu
                        title="Audio"
                        onClose={() => setMenu(null)}
                        onPick={(key) => changeLang(key === "original" ? null : key)}
                        items={[null, ...languages].map((code) => ({
                          key: code ?? "original",
                          label: languageName(code ?? originalLang),
                          hint: !code ? "Versión original" : current && !dubOutput(current, code) ? "Este episodio aún no está doblado" : undefined,
                          on: code === lang,
                        }))}
                      />
                    )}
                  </div>
                )}
                {subOffer.length > 0 && (
                  <div className="relative">
                    <ControlChip
                      open={menu === "subs"}
                      active={!!subLang}
                      label={subLang ? `Subtítulos: ${languageName(subLang)}` : "Subtítulos: no"}
                      onClick={() => setMenu((m) => (m === "subs" ? null : "subs"))}
                    >
                      {subLang ? <Captions /> : <CaptionsOff />}
                      {subLang ? languageShort(subLang) : null}
                    </ControlChip>
                    {menu === "subs" && (
                      <PopMenu
                        title="Subtítulos"
                        onClose={() => setMenu(null)}
                        onPick={(key) => { setSubChoice(key); setMenu(null); }}
                        items={[
                          { key: "off", label: "No", on: !subLang },
                          ...subOffer.map((code) => ({
                            key: code,
                            label: languageName(code),
                            hint: code === videoLang && code !== (lang ?? originalLang) ? "El idioma de lo que se oye" : undefined,
                            on: code === subLang,
                          })),
                        ]}
                      />
                    )}
                  </div>
                )}
                {advanced && audible.length > 0 && (
                  <IconButton label={playIdx >= 0 ? "Parar las voces" : "Escuchar las voces"} onClick={() => (playIdx >= 0 ? stopAudio() : playAudioFrom(0))} className="size-9 rounded-full">
                    {playIdx >= 0 ? <Pause /> : <Volume2 />}
                  </IconButton>
                )}
                <IconButton label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"} onClick={toggleFullscreen} className="size-9 rounded-full">
                  {isFullscreen ? <Minimize2 /> : <Maximize2 />}
                </IconButton>
              </div>
            )}
          </div>
        </div>

        {/* Tu recorrido: los episodios vistos en este pase, en orden (clic → su página en Episodios) */}
        {currentId && path.length > 0 && (
          <nav aria-label="Tu recorrido" className="mx-auto flex max-w-full flex-wrap items-center justify-center gap-1 pb-2">
            <span className="mr-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Tu recorrido</span>
            {path.map((id, i) => {
              const n = graph.nodes.find((x) => x.id === id);
              const isCurrent = i === pathPos;
              const handleClick = () => {
                if (onNodeSelect) onNodeSelect(id);
                if (onViewChange) onViewChange("episodes");
              };
              return (
                <span key={i} className="inline-flex items-center gap-1">
                  {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground/50" />}
                  <button
                    onClick={handleClick}
                    title={n ? `${playerLabel(n, seasons)} · ${episodeTitle(n)}` : undefined}
                    className={cn(
                      "inline-flex h-7 max-w-[12rem] items-center rounded-full border px-3 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isCurrent ? "!border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      i > pathPos && "opacity-50",
                    )}
                  >
                    <span className="truncate">{n ? playerLabel(n, seasons) : ""}</span>
                  </button>
                </span>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

interface ShareUrl {
  lang: string;
  locale: string;
  url: string;
}

/** Un enlace para compartir: campo de solo lectura, Copiar y abrir en otra pestaña. */
function ShareLinkRow({ label, url, copied, onCopy }: { label?: string; url: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {label && <span className="w-24 shrink-0 truncate text-sm text-muted-foreground">{label}</span>}
      <input
        readOnly
        value={url}
        aria-label={label ? `Enlace en ${label.toLowerCase()}` : "Enlace para compartir"}
        onFocus={(e) => e.currentTarget.select()}
        className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background/60 px-3 text-sm text-foreground/90 outline-none focus:ring-2 focus:ring-ring"
      />
      <Button variant={label ? "outline" : "default"} size="sm" className="h-9 shrink-0" onClick={onCopy}>
        {copied ? <Check /> : <Copy />} {copied ? "Copiado" : "Copiar"}
      </Button>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        title="Abrir en una pestaña nueva"
        aria-label="Abrir en una pestaña nueva"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="size-4" />
      </a>
    </div>
  );
}

/** Botón de la barra de controles con su código de idioma («FR»). */
function ControlChip({ open, active, label, onClick, children }: { open: boolean; active: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="menu"
      aria-expanded={open}
      title={label}
      aria-label={label}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold tabular-nums text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
        (open || active) && "text-foreground",
        open && "bg-accent",
      )}
    >
      {children}
    </button>
  );
}

interface PopMenuItem {
  key: string;
  label: string;
  hint?: string;
  on: boolean;
}

/** Menú de la barra de controles (Audio / Subtítulos): una opción marcada; Esc o clic fuera lo cierran. */
function PopMenu({ title, items, onPick, onClose }: { title: string; items: PopMenuItem[]; onPick: (key: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // El reproductor se repinta varias veces por segundo: el efecto va una sola vez (sin robar el foco).
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    ref.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={title}
      className="absolute bottom-full left-1/2 z-30 mb-2 w-60 -translate-x-1/2 rounded-lg border border-border bg-popover p-1 shadow-xl animate-in fade-in zoom-in-95 duration-100"
    >
      <div className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{title}</div>
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="menuitemradio"
          aria-checked={it.on}
          onClick={() => onPick(it.key)}
          className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">{it.label}</span>
            {it.hint && <span className="block truncate text-xs text-muted-foreground">{it.hint}</span>}
          </span>
          {it.on && <Check className="size-4 shrink-0 text-primary" />}
        </button>
      ))}
    </div>
  );
}

/** Variables de la partida en curso (solo Avanzado: depurar las decisiones). */
function VarsStrip({ vars, show }: { vars: Vars; show: boolean }) {
  if (!show) return null;
  return (
    <div className="mt-4 flex flex-wrap justify-center gap-2">
      {Object.entries(vars).map(([k, val]) => (
        <span key={k} className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-card/60 px-2.5 text-xs tabular-nums">
          <code className="font-mono text-primary">{k}</code> = {val}
        </span>
      ))}
    </div>
  );

}

/** Wrapper que conecta PlayerViewCore con el store global del estudio.
 * Usado desde el estudio (mantiene compatibilidad con la implementación anterior). */
export function PlayerView({ headerSlot, lang, onLangChange }: Pick<PlayerViewCoreProps, "headerSlot" | "lang" | "onLangChange"> = {}) {
  const graph = useStudio((s) => s.graph);
  const setView = useStudio((s) => s.setView);
  const selectNode = useStudio((s) => s.selectNode);

  if (!graph) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="aspect-[9/16] w-[320px] animate-pulse rounded-2xl bg-muted/40" />
      </div>
    );
  }

  return (
    <PlayerViewCore
      graph={graph}
      onNodeSelect={selectNode}
      onViewChange={setView}
      headerSlot={headerSlot}
      lang={lang}
      onLangChange={onLangChange}
    />
  );
}
