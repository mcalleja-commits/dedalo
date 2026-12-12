/** Eventos SSE que el endpoint del Director emite al navegador. */
export type DirectorEvent =
  | { type: "session"; sessionId: string; seriesId: string | null }
  | { type: "delta"; text: string }
  | { type: "thinking" }
  | { type: "tool"; name: string; input: Record<string, unknown>; ok: boolean; summary: string; durationMs?: number }
  | { type: "patch"; seriesId: string } // el grafo/serie cambió → la UI refresca
  | { type: "options"; question: string; options: { label: string; description?: string }[] }
  | { type: "cost"; usd: number }
  | { type: "done"; seriesId: string | null }
  | { type: "error"; message: string };
