/**
 * Textos de la interfaz que se repiten en varias pantallas: estados, formatos y unidades, en
 * castellano y sin tecnicismos. Ver docs/ui/design-system.md → «Lenguaje».
 */
import type { JobStatus, SeriesStatus, Shot } from "./types";
import type { Tone } from "@/components/ui/primitives";

export const SERIES_STATUS: Record<SeriesStatus, { label: string; tone: Tone }> = {
  draft: { label: "Borrador", tone: "neutral" },
  writing: { label: "En guion", tone: "info" },
  producing: { label: "En producción", tone: "warning" },
  ready: { label: "Lista", tone: "success" },
  published: { label: "Publicada", tone: "primary" },
};

export const SHOT_STATUS: Record<Shot["status"], { label: string; tone: Tone }> = {
  planned: { label: "Pendiente", tone: "neutral" },
  framing: { label: "Preparando", tone: "info" },
  animating: { label: "Rodando", tone: "info" },
  done: { label: "Listo", tone: "success" },
  failed: { label: "Ha fallado", tone: "danger" },
};

export function jobStatusLabel(status: JobStatus): string {
  switch (status) {
    case "queued":
      return "En cola";
    case "done":
      return "Terminado";
    case "failed":
      return "Ha fallado";
    case "canceled":
      return "Cancelado";
    default:
      return "En curso";
  }
}

/** 9.4 → «9 s»; 75 → «1:15». */
export function formatSeconds(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const s = Math.round(sec);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 1.234 → «1,23 $» (formato español). */
export function formatUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}
