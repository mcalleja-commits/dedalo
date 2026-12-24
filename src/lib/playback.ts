/**
 * Qué se reproduce de cada episodio al «Ver» la serie (estudio y enlace compartido).
 *
 * Con un montaje final (`montage.output.mode === "final"`), el episodio es ESE vídeo: lleva voces,
 * música, rótulos y subtítulos. Sin montaje, se encadenan los clips sueltos, como vista previa.
 * El animático no cuenta como montaje final.
 */
import type { Shot, StoryNode } from "./types";

export interface PlaybackSegment {
  id: string;
  /** Vídeo del segmento (null = hueco: se muestra el póster unos segundos y se sigue). */
  clip_video_url: string | null;
  /** Póster o fotograma de reserva. */
  start_frame_url: string | null;
}

export interface EpisodePlayback {
  /** "montage" = el montaje final del episodio; "clips" = los clips sueltos encadenados. */
  source: "montage" | "clips";
  segments: PlaybackSegment[];
}

/** URL del montaje final del episodio, o null si no hay (o solo hay animático). */
export function finalMontageUrl(node: Pick<StoryNode, "montage"> | null | undefined): string | null {
  const out = node?.montage?.output;
  if (!out || out.mode !== "final") return null;
  const url = out.url?.trim();
  return url ? url : null;
}

/** Segmentos a reproducir para un episodio. `shots` puede venir sin ordenar ni filtrar. */
export function episodePlayback(node: StoryNode, shots: Shot[]): EpisodePlayback {
  const own = shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const montage = finalMontageUrl(node);
  if (montage) {
    const poster = own.find((s) => s.start_frame_url)?.start_frame_url ?? node.frame_image_url ?? null;
    return { source: "montage", segments: [{ id: `montage:${node.id}`, clip_video_url: montage, start_frame_url: poster }] };
  }
  return {
    source: "clips",
    segments: own.map((s) => ({ id: s.id, clip_video_url: s.clip_video_url ?? null, start_frame_url: s.start_frame_url ?? null })),
  };
}
