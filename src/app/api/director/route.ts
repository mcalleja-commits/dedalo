import { runDirector } from "@/lib/director/runner";
import { getActor } from "@/lib/auth/session";
import { runWithActor } from "@/lib/auth/actor-context";
import { createRun, finishRun, findActiveRun, streamRun } from "@/lib/director/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Arranca un turno del Director. El run se ejecuta DESACOPLADO de esta petición (vive en el hub),
 * así que si el cliente navega fuera y vuelve, el run sigue y se puede reenganchar con GET.
 */
export async function POST(req: Request) {
  const { sessionId, seriesId, text } = (await req.json()) as {
    sessionId?: string | null;
    seriesId?: string | null;
    text?: string;
  };

  if (!text || !text.trim()) {
    return new Response(JSON.stringify({ error: "texto vacío" }), { status: 400 });
  }

  const run = createRun({ sessionId, seriesId });

  // Resolvemos el actor ANTES de desacoplar, para conservar el contexto de auditoría en el run.
  const actor = await getActor();
  // Detached: NO pasamos req.signal (la desconexión del cliente no aborta el run), sino
  // run.controller.signal (solo POST /api/director/cancel lo aborta).
  void runWithActor(actor, async () => {
    try {
      await runDirector({ runId: run.id, sessionId, seriesId, userText: text, emit: run.emit, signal: run.controller.signal });
    } catch (e) {
      run.emit({ type: "error", message: (e as Error).message });
      run.emit({ type: "done", seriesId: run.seriesId });
    } finally {
      finishRun(run);
    }
  });

  // Este cliente hace streaming del run recién creado (reproduce buffer + en vivo).
  return streamRun(run);
}

/**
 * Reattach: al volver a un proyecto, el cliente pregunta si hay un run en curso para su
 * sessionId/seriesId. Si lo hay, devolvemos su stream SSE (con el buffer ya emitido); si no, 204.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId");
  const seriesId = url.searchParams.get("seriesId");

  const run = findActiveRun({ sessionId, seriesId });
  if (!run) return new Response(null, { status: 204 });

  return streamRun(run);
}
