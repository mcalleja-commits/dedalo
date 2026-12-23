/**
 * Anclas de rótulos, música y ambientes a sus planos (22-12-2026).
 *
 * Esos tramos se guardaban con segundos fijos. Al cambiar un recorte o una velocidad, todo lo que va
 * detrás se desplaza, pero ellos no: en el E1, al poner el plano 5 a 0,8× (+1,5 s), «BREVAL · ESA MISMA
 * NOCHE» salía 1,5 s antes de su escena y la música y el ambiente cambiaban antes del corte.
 *
 * Al construir el montaje cada tramo apunta al corte más cercano a su inicio (`start_anchor`: desfase desde
 * el INICIO de ese plano, negativo si entra antes) y, la música y los ambientes, al más cercano a su final
 * (`end_anchor`: desfase desde el FINAL de ese plano). Antes de cada render, y al tocar los clips, se recalculan los segundos con
 * `clipSpans`. Los rótulos conservan su duración, sin pasar del final de su plano.
 * Subtítulos y narración no van aquí: los coloca `voice-sync` con la voz real.
 */
import type { EpisodeMontage, MontageAnchor } from "@/lib/types";
import { clipSpans } from "./voice-sync";

const EPS = 1e-6;
const round = (x: number) => Math.round(x * 100) / 100;

/** Índice del plano cuyo corte (inicio o final) queda más cerca de `t`: un preludio musical que entra 1,5 s
 * antes del corte se ancla a la escena que anuncia (desfase negativo), no al plano anterior. */
function nearest(spans: ReturnType<typeof clipSpans>, t: number, edge: "from" | "to"): number {
  let best = 0;
  for (let i = 1; i < spans.length; i++) if (Math.abs(spans[i][edge] - t) < Math.abs(spans[best][edge] - t) - EPS) best = i;
  return best;
}

/** Pone las anclas a partir de los segundos ACTUALES (los del timeline recién construido). */
export function anchorItems(montage: EpisodeMontage): EpisodeMontage {
  const spans = clipSpans(montage);
  if (!spans.length) return montage;
  const startOf = (from: number): MontageAnchor => {
    const i = nearest(spans, from, "from");
    return { shot_id: montage.clips[i].shot_id, offset: round(from - spans[i].from) };
  };
  const endOf = (to: number): MontageAnchor => {
    const i = nearest(spans, to, "to");
    return { shot_id: montage.clips[i].shot_id, offset: round(to - spans[i].to) };
  };
  return {
    ...montage,
    titles: montage.titles.map((t) => ({ ...t, start_anchor: startOf(t.from) })),
    music: montage.music.map((m) => ({ ...m, start_anchor: startOf(m.from), end_anchor: endOf(m.to) })),
    ambience: montage.ambience.map((a) => ({ ...a, start_anchor: startOf(a.from), end_anchor: endOf(a.to) })),
  };
}

/** Recalcula los segundos de los tramos anclados con la duración real de los planos (recortes y velocidad). */
export function retimeAnchored(montage: EpisodeMontage): EpisodeMontage {
  const spans = clipSpans(montage);
  if (!spans.length) return montage;
  const total = spans[spans.length - 1].to;
  const spanOf = (a?: MontageAnchor | null) => {
    if (!a) return null;
    const i = montage.clips.findIndex((c) => c.shot_id === a.shot_id);
    return i >= 0 ? spans[i] : null;
  };
  const clamp = (x: number) => Math.min(total, Math.max(0, x));

  const titles = montage.titles.map((t) => {
    const s = spanOf(t.start_anchor);
    if (!s) return t;
    const from = clamp(s.from + t.start_anchor!.offset);
    // Misma duración, sin pasar del final de su plano (si el plano se acortó; mínimo 1 s en pantalla).
    const to = Math.min(from + (t.to - t.from), Math.max(s.to, from + 1), total);
    return { ...t, from: round(from), to: round(to) };
  });
  const span2 = <T extends { from: number; to: number; start_anchor?: MontageAnchor | null; end_anchor?: MontageAnchor | null }>(x: T): T => {
    const s = spanOf(x.start_anchor);
    const e = spanOf(x.end_anchor);
    if (!s || !e) return x;
    const from = clamp(s.from + x.start_anchor!.offset);
    const to = clamp(e.to + x.end_anchor!.offset);
    return to > from ? { ...x, from: round(from), to: round(to) } : x;
  };
  return { ...montage, titles, music: montage.music.map(span2), ambience: montage.ambience.map(span2) };
}
