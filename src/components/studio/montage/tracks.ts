/**
 * Paleta ÚNICA de las pistas del montaje (línea de tiempo, listas de audio, leyendas). Solo tokens del
 * sistema de diseño; las clases van completas para que Tailwind las encuentre.
 */
import { Film, FileText, MessageSquare, Mic, Music, Volume2, AudioLines, Zap, type LucideIcon } from "lucide-react";

export type TrackId = "clips" | "titles" | "subtitles" | "voices" | "narration" | "ambience" | "dubSfx" | "music";

export interface TrackStyle {
  label: string;
  icon: LucideIcon;
  /** Bloque en la línea de tiempo (fondo, borde y texto). */
  block: string;
  /** Punto o barra de color (leyendas, listas). */
  dot: string;
  /** Texto/icono en el color de la pista. */
  text: string;
}

export const TRACKS: Record<TrackId, TrackStyle> = {
  clips: { label: "Clips", icon: Film, block: "border-border bg-surface-2 text-foreground", dot: "bg-foreground/70", text: "text-foreground" },
  titles: { label: "Rótulos", icon: FileText, block: "border-foreground/25 bg-foreground/10 text-foreground", dot: "bg-foreground/60", text: "text-foreground/80" },
  subtitles: { label: "Subtítulos", icon: MessageSquare, block: "border-success/40 bg-success/15 text-success", dot: "bg-success", text: "text-success" },
  voices: { label: "Voces", icon: AudioLines, block: "border-success/40 bg-success/15 text-success", dot: "bg-success", text: "text-success" },
  narration: { label: "Narración", icon: Mic, block: "border-warning/40 bg-warning/15 text-warning", dot: "bg-warning", text: "text-warning" },
  ambience: { label: "Ambiente", icon: Volume2, block: "border-info/40 bg-info/15 text-info", dot: "bg-info", text: "text-info" },
  /** Golpes del clip que sonaban bajo la voz original y el doblaje repone (`MontageAmbience.dub_only`). */
  dubSfx: { label: "Efectos", icon: Zap, block: "border-info/70 bg-info/30 text-info", dot: "bg-info", text: "text-info" },
  music: { label: "Música", icon: Music, block: "border-primary/45 bg-primary/15 text-primary", dot: "bg-primary", text: "text-primary" },
};
