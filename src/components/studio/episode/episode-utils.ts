/**
 * Funciones puras de la página del episodio: nombres en vez de @alias, la frase humana de cada clip,
 * el vídeo final, el número de episodio y el estado (clip y episodio) en palabras.
 */
import { isActiveJobStatus, type Job, type SeriesGraph, type Shot, type StoryNode } from "@/lib/types";
import { readingOrder } from "@/lib/seasons";
import type { Tone } from "@/components/ui/primitives";

/** alias (minúsculas) → nombre visible, de personajes, localizaciones y objetos. */
export function aliasNames(graph: SeriesGraph): Record<string, string> {
  return Object.fromEntries(
    [...graph.characters, ...graph.locations, ...graph.props]
      .filter((e) => e.alias)
      .map((e) => [e.alias!.toLowerCase(), e.name]),
  );
}

/** Cambia cada `@alias` por su nombre (o quita la @ si no se conoce). */
export function humanize(text: string, names: Record<string, string>): string {
  return text.replace(/@([\w-]+)/g, (_, a: string) => names[a.toLowerCase()] ?? (a === "narrador" ? "Narrador" : a.replace(/[_-]+/g, " ")));
}

/** Planos del episodio en orden. */
export function nodeShots(graph: SeriesGraph, nodeId: string): Shot[] {
  return graph.shots.filter((s) => s.node_id === nodeId).sort((a, b) => a.order_index - b.order_index);
}

/**
 * Lo que pasa en el clip en una frase de castellano: los beats del guion que cubre; si no, su línea de
 * tiempo; y si tampoco, la descripción. Siempre sin @alias.
 */
export function clipLine(shot: Shot, node: StoryNode, names: Record<string, string>): string {
  const beats = (node.script_doc?.scenes ?? []).flatMap((sc) => sc.beats);
  const fromBeats = (shot.beat_ids ?? [])
    .map((id) => beats.find((b) => b.id === id)?.action?.trim())
    .filter((x): x is string => !!x);
  if (fromBeats.length) return humanize(fromBeats.join(" "), names);
  const fromTimeline = (shot.timeline ?? []).map((b) => b.action.trim()).filter(Boolean);
  if (fromTimeline.length) return humanize(fromTimeline.join(" "), names);
  return humanize(shot.description?.trim() ?? "", names);
}

/** Vídeo final del episodio (último montaje). */
export function finalVideo(node: StoryNode): { url: string; duration: number | null; animatic: boolean; builtAt: string | null } | null {
  const out = node.montage?.output;
  if (out?.url) return { url: out.url, duration: out.duration_seconds ?? null, animatic: out.mode === "animatic", builtAt: out.built_at ?? null };
  if (node.clip_video_url) return { url: node.clip_video_url, duration: null, animatic: false, builtAt: null };
  return null;
}

/** Número del episodio para el usuario: el de su temporada o, si no, su posición en el orden de lectura. */
export function episodeNumber(node: StoryNode, graph: SeriesGraph): number {
  const season = node.season_id ? graph.seasons.find((s) => s.id === node.season_id) : undefined;
  if (season?.kind === "season" && node.episode_number) return node.episode_number;
  const idx = readingOrder(graph.nodes, graph.choices).findIndex((n) => n.id === node.id);
  return idx >= 0 ? idx + 1 : 1;
}

/** «Episodio 3 · Título» para selectores (sin códigos). */
export function episodeOptionLabel(n: StoryNode, graph: SeriesGraph, advanced: boolean): string {
  const t = n.title || n.ending_label || "Sin título";
  return advanced ? `${n.code} · ${t}` : `Episodio ${episodeNumber(n, graph)} · ${t}`;
}

/** ¿El clip está hecho y al día? */
export function clipReady(s: Shot): boolean {
  return !!s.clip_video_url && !s.clip_stale;
}

/** Trabajo de imagen/vídeo en marcha del plano, si lo hay. */
export function activeShotJob(jobs: Job[], shotId: string): Job | undefined {
  return jobs.find((j) => isActiveJobStatus(j.status) && j.shot_id === shotId);
}

/** Último intento (por creación) fallido y sin nada en marcha. */
export function failedShotJob(jobs: Job[], shotId: string): Job | null {
  if (activeShotJob(jobs, shotId)) return null;
  const last = jobs
    .filter((j) => j.shot_id === shotId && (j.kind === "video" || j.kind === "image"))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  return last?.status === "failed" ? last : null;
}

export interface ClipState {
  label: string;
  tone: Tone;
  pulse?: boolean;
}

/** Estado del clip en palabras (Sencillo): mira primero si se está generando o ha fallado. */
export function clipState(s: Shot, jobs: Job[]): ClipState {
  const active = activeShotJob(jobs, s.id);
  if (active) return { label: active.status === "queued" ? "En espera" : "Se está generando", tone: "info", pulse: true };
  if (failedShotJob(jobs, s.id)) return { label: "Ha fallado", tone: "danger" };
  if (s.clip_video_url && s.clip_stale) return { label: "Hay que rehacerlo", tone: "warning" };
  if (s.clip_video_url) return { label: "Listo", tone: "success" };
  if (s.status === "failed") return { label: "Ha fallado", tone: "danger" };
  return { label: "Pendiente", tone: "neutral" };
}

/** ¿El montaje usa clips que ya se han rehecho? Entonces hay que volver a montar. */
export function montageOutdated(node: StoryNode, shots: Shot[]): boolean {
  const m = node.montage;
  if (!m?.output) return false;
  return m.clips.some((c) => {
    const s = shots.find((x) => x.id === c.shot_id);
    return !!s && !!c.src_url && !!s.clip_video_url && c.src_url !== s.clip_video_url;
  });
}

/** Estado del episodio en palabras. */
export function episodeState(node: StoryNode, shots: Shot[], jobs: Job[]): ClipState {
  if (shots.some((s) => activeShotJob(jobs, s.id))) return { label: "Se está generando", tone: "info", pulse: true };
  if (shots.length === 0) return node.script_doc || node.script ? { label: "En guion", tone: "info" } : { label: "Borrador", tone: "neutral" };
  const ready = shots.filter(clipReady).length;
  if (ready < shots.length) return { label: "En producción", tone: "warning" };
  const fv = finalVideo(node);
  if (!fv) return { label: "Por montar", tone: "info" };
  if (montageOutdated(node, shots)) return { label: "Hay que volver a montar", tone: "warning" };
  return { label: "Terminado", tone: "success" };
}
