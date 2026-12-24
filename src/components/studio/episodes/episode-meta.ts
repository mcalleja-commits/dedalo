/**
 * Datos derivados de un episodio para las tarjetas (rejilla y mapa): póster, duración, estado de
 * producción en palabras y si hay algo generándose. Funciones puras, sin estado.
 */
import type { Job, Season, SeriesGraph, Shot, StoryNode } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import type { Tone } from "@/components/ui/primitives";
import { episodeLabel } from "@/lib/seasons";

export interface EpisodeMeta {
  node: StoryNode;
  shots: Shot[];
  /** Vídeo para el póster (primer clip o montaje final); se muestra su primer fotograma. */
  posterVideo: string | null;
  /** Imagen para el póster (primer fotograma de un clip o de la escena). */
  posterImage: string | null;
  /** Sin póster: la localización del episodio, para el fondo atenuado del hueco. */
  backdrop: string | null;
  /** Segundos: los del montaje si existe; si no, la suma de los clips planificados. */
  seconds: number | null;
  clipsDone: number;
  clipsTotal: number;
  montaged: boolean;
  running: boolean;
  status: { label: string; tone: Tone };
}

function sortedShots(graph: Pick<SeriesGraph, "shots">, nodeId: string): Shot[] {
  return graph.shots.filter((s) => s.node_id === nodeId).sort((a, b) => a.order_index - b.order_index);
}

export function episodeMeta(node: StoryNode, graph: Pick<SeriesGraph, "shots" | "locations">, jobs: Job[]): EpisodeMeta {
  const shots = sortedShots(graph, node.id);
  const shotIds = new Set(shots.map((s) => s.id));
  const output = node.montage?.output ?? null;
  const finalUrl = output?.url && output.mode === "final" ? output.url : null;
  const firstClip = shots.find((s) => s.clip_video_url)?.clip_video_url ?? null;
  const firstFrame = shots.find((s) => s.start_frame_url)?.start_frame_url ?? node.frame_image_url ?? null;
  const backdrop = node.location_id ? graph.locations.find((l) => l.id === node.location_id)?.image_url ?? null : null;
  const clipsDone = shots.filter((s) => s.clip_video_url).length;
  const montaged = !!finalUrl || !!node.clip_video_url;
  const running = jobs.some(
    (j) => (j.node_id === node.id || (!!j.shot_id && shotIds.has(j.shot_id))) && isActiveJobStatus(j.status),
  );
  const planned = shots.reduce((t, s) => t + (Number(s.duration_seconds) || 0), 0);
  const seconds = output?.duration_seconds ? Number(output.duration_seconds) : planned > 0 ? planned : null;

  let status: EpisodeMeta["status"];
  if (running) status = { label: "Se está generando", tone: "info" };
  else if (montaged) status = { label: "Montado", tone: "success" };
  else if (shots.length === 0) status = { label: "Sin clips", tone: "neutral" };
  else if (clipsDone === shots.length) status = { label: "Clips listos", tone: "primary" };
  else status = { label: `Clips ${clipsDone}/${shots.length}`, tone: clipsDone > 0 ? "warning" : "neutral" };

  return {
    node,
    shots,
    // El primer clip antes que el montaje: el montaje suele abrir con un fundido desde negro.
    posterVideo: firstClip ?? finalUrl ?? node.clip_video_url ?? null,
    posterImage: firstFrame ?? null,
    backdrop,
    seconds,
    clipsDone,
    clipsTotal: shots.length,
    montaged,
    running,
    status,
  };
}

/**
 * Nombre del episodio para la interfaz. Sencillo: «Episodio 3» (o «Final» en un film interactivo);
 * Avanzado: la etiqueta técnica («T1·E3», «E4A», «FINAL_B»).
 */
export function episodeName(node: StoryNode, seasons: Season[], advanced: boolean, index?: number): string {
  if (advanced) return episodeLabel(node, seasons);
  if (node.episode_number) return `Episodio ${node.episode_number}`;
  if (node.is_ending) return "Final";
  // Códigos del grafo interactivo: E3 → «Episodio 3», E4A → «Episodio 4A» (dos ramas del mismo punto).
  const m = /^(?:T\d+\s*[·.-]?\s*)?E(\d+)([A-Za-z]?)$/i.exec(node.code.trim());
  if (m) return `Episodio ${m[1]}${m[2].toUpperCase()}`;
  if (typeof index === "number") return `Episodio ${index + 1}`;
  return "Episodio";
}

/** Título visible del episodio (o del final), nunca vacío. */
export function episodeTitle(node: StoryNode): string {
  return node.title?.trim() || node.ending_label?.trim() || "Sin título";
}
