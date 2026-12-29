/**
 * Bloqueos de envío de un clip, antes de encolarlo (sin red ni LLM): solo lo que haría que el envío saliera
 * roto o no se pudiera hacer (falta una hoja o una voz, un alias que no existe, más voces de las que admite
 * el modelo, faltan los fotogramas de Start & end frame). Son los mismos bloqueos con los que el envío
 * falla el job sin llamar al proveedor; aquí se ven antes de enseñar el coste.
 *
 * El QA de la escena (revisión con LLM, avisos de estilo y de longitud) se retiró el 29-12-2026: se rehará
 * más adelante.
 */
import type { SeriesGraph, Shot } from "@/lib/types";
import { compileShot } from "@/lib/r2v/compiler";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { resolveEffectiveProduction } from "@/lib/production";
import { cutContinuityFrame, previousShotInNode, startStateFor } from "@/lib/continuity-check";
import { composesFromMemory, sceneMemoryFor } from "@/lib/scene-memory";

export interface ShotSendBlockers {
  shot_id: string;
  /** Posición del clip en su episodio (0-based). */
  order: number;
  blockers: string[];
}

export function shotSendBlockers(graph: SeriesGraph, shot: Shot): ShotSendBlockers {
  const out = { shot_id: shot.id, order: shot.order_index, blockers: [] as string[] };
  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
  const effective = resolveEffectiveProduction(shot, graph.series);
  const entry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
  if (!node || !entry || entry.transport === "legacy") return out;
  const lines = graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  const prev = (shot.transition ?? "continue") === "continue" && !composesFromMemory(graph, shot) ? previousShotInNode(shot, graph.shots) : null;
  const firstLast = shot.generation_mode === "first_last";
  const cutRef = firstLast || sceneMemoryFor(graph, shot) ? null : cutContinuityFrame(shot, graph);
  const compiled = compileShot({
    graph,
    node,
    shot,
    lines,
    modelId: entry.id,
    previousShotLastFrameUrl: prev?.last_frame_url ?? null,
    firstLast,
    startState: firstLast ? null : startStateFor(shot, graph),
    cutFrame: cutRef ? { url: cutRef.url, observed: null } : null,
  });
  out.blockers.push(...compiled.blockers);
  if (firstLast) {
    const start = shot.start_frame_url || prev?.last_frame_url || null;
    const missing = [!start ? "fotograma inicial" : null, !shot.end_frame_url ? "fotograma final" : null].filter(Boolean);
    if (missing.length) out.blockers.push(`Start & end frame: falta ${missing.join(" y ")}.`);
  }
  return out;
}

/** Texto para el Director: un bloque por clip con bloqueos. Vacío si no hay ninguno. */
export function sendBlockersText(results: ShotSendBlockers[], nodeCode: string): string {
  const bad = results.filter((r) => r.blockers.length > 0);
  if (!bad.length) return "";
  return (
    `Bloqueos de envío en ${nodeCode}:\n` +
    bad.map((r) => `- Clip #${r.order + 1}:\n${r.blockers.map((b) => `   - ${b}`).join("\n")}`).join("\n")
  );
}
