/**
 * Continuidad entre clips: de dónde parte un clip y qué fotograma real del anterior va como referencia.
 *
 * - Un "continue" parte del «así termina» que el planificador escribió en el clip anterior
 *   (`Shot.last_frame_context`), ver `startStateFor`.
 * - Un corte en la misma escena puede llevar el último fotograma real del anterior como referencia
 *   (`cutContinuityFrame`).
 *
 * La comprobación con un modelo de visión del fotograma real contra el guion se retiró el 29-12-2026 junto
 * con el resto del QA (se rehará más adelante).
 */
import type { SeriesGraph, Shot } from "@/lib/types";

/** Plano anterior de la misma escena (por `order_index`), o null si es el primero. */
export function previousShotInNode(shot: Shot, shots: Shot[]): Shot | null {
  const siblings = shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
  const idx = siblings.findIndex((s) => s.id === shot.id);
  return idx > 0 ? siblings[idx - 1] : null;
}

/**
 * Plano anterior cuyo ESTADO hereda este plano tras un CORTE: el de la misma escena, o el de otra escena
 * en el mismo lugar (el decorado sigue: cráteres, grietas, destrozos, objetos). null si es "continue"
 * (eso lo cubre la comprobación normal), el primero, o el anterior está en otro lugar. Caso real: E2 de
 * «Puño de Tormenta» (23-12-2026), el clip 13 acababa con el suelo del ring entero y el 14, con un corte
 * a otra escena en la misma arena, abría con un cráter que no se había formado.
 */
export function previousForStateAfterCut(shot: Shot, graph: Pick<SeriesGraph, "shots" | "nodes">): { prev: Shot; newScene: boolean } | null {
  if ((shot.transition ?? "continue") === "continue") return null;
  const prev = previousShotInNode(shot, graph.shots);
  if (!prev) return null;
  if (shot.scene_id && prev.scene_id === shot.scene_id) return { prev, newScene: false };
  const node = graph.nodes.find((n) => n.id === shot.node_id);
  const loc = (s: Shot) => s.location_id ?? node?.location_id ?? null;
  return loc(shot) && loc(prev) === loc(shot) ? { prev, newScene: true } : null;
}

export interface StartState {
  text: string;
  /** "observed" = visto en el fotograma real del anterior; "planned" = el «así termina» del planificador. */
  source: "observed" | "planned";
}

/**
 * Estado con el que EMPIEZA un plano "continue": el «así termina» previsto del anterior. null en un
 * corte, en el primer plano o si el anterior no lo tiene.
 */
export function startStateFor(shot: Shot, graph: Pick<SeriesGraph, "shots">): StartState | null {
  if ((shot.transition ?? "continue") !== "continue") return null;
  const prev = previousShotInNode(shot, graph.shots);
  if (!prev) return null;
  const planned = prev.last_frame_context?.trim();
  return planned ? { text: planned, source: "planned" } : null;
}

/** Saca el primer objeto JSON del texto (tolera vallas de código o texto alrededor). */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    // JSON casi válido (una comilla sin escapar, un texto cortado): rescata los dos campos a mano.
    const str = (re: RegExp) => text.match(re)?.[1]?.replace(/\\"/g, '"').trim() ?? null;
    const observed =
      str(/"observed_state"\s*:\s*"([\s\S]*?)"\s*,\s*"conflicts"/) ?? str(/"observed_state"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (!observed) return null;
    const list = text.match(/"conflicts"\s*:\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const conflicts = Array.from(list.matchAll(/"((?:[^"\\]|\\.)*)"/g)).map((m) => m[1].replace(/\\"/g, '"').trim());
    return { observed_state: observed, conflicts };
  }
}

/**
 * ¿Va el fotograma real del anterior como referencia en los cortes de la misma escena? Por defecto SÍ (la
 * prueba A/B del 24-12-2026 lo validó: 12 de 14 cortes mejor). Solo `continuity_frame: "off"` lo apaga, y
 * aun así los planos de `continuity_frame_shot_ids` lo llevan.
 */
export function continuityFrameOn(ps: SeriesGraph["series"]["production_settings"] | null | undefined, shotId: string): boolean {
  return ps?.continuity_frame !== "off" || (ps?.continuity_frame_shot_ids ?? []).includes(shotId);
}

/**
 * Fotograma REAL del plano anterior que va como referencia de continuidad en un CORTE dentro de la misma
 * escena (no en un "continue": ahí ya va como primer fotograma). Ver `continuityFrameOn`.
 */
export function cutContinuityFrame(shot: Shot, graph: Pick<SeriesGraph, "shots" | "nodes" | "series">): { prev: Shot; url: string } | null {
  if ((shot.transition ?? "continue") === "continue") return null;
  if (!continuityFrameOn(graph.series.production_settings, shot.id)) return null;
  const after = previousForStateAfterCut(shot, graph);
  if (!after || after.newScene || !after.prev.last_frame_url) return null;
  return { prev: after.prev, url: after.prev.last_frame_url };
}
