import { cancelRun } from "@/lib/director/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Para un run del Director en marcha. El hub aborta el `AbortController` del run; el runner lo
 * comprueba antes de cada llamada al LLM y entre tools, y emite `cancelled` seguido de `done`.
 * Acepta `runId` (preferido) y/o `sessionId`/`seriesId` como alternativa si el cliente no lo tiene.
 */
export async function POST(req: Request) {
  const { runId, sessionId, seriesId } = (await req.json().catch(() => ({}))) as {
    runId?: string | null;
    sessionId?: string | null;
    seriesId?: string | null;
  };

  if (!runId && !sessionId && !seriesId) {
    return Response.json({ error: "falta runId, sessionId o seriesId" }, { status: 400 });
  }

  const cancelled = cancelRun({ runId, sessionId, seriesId });
  return Response.json({ cancelled });
}
