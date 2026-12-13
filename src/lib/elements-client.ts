/**
 * Helper cliente de "Completar con IA" (`POST /api/series/[id]/elements/complete`, ver esa ruta y
 * `lib/director/elements-complete.ts`). Devuelve la ficha propuesta SIN guardarla: quien lo llama
 * decide si la aplica (vía `useStudio().runTool`) o la descarta.
 */
export type CompleteEntity = "character" | "location" | "prop";

export interface CompleteElementResult {
  proposal?: Record<string, unknown>;
  error?: string;
}

export async function completeElement(
  seriesId: string,
  entity: CompleteEntity,
  description: string,
  elementId?: string,
): Promise<CompleteElementResult> {
  const res = await fetch(`/api/series/${seriesId}/elements/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entity, description, ...(elementId ? { element_id: elementId } : {}) }),
  });
  return (await res.json()) as CompleteElementResult;
}
