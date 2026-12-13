import { getRepo } from "@/lib/repo";
import { buildStylePickerOptions } from "@/lib/director/tool-groups/visual-style";
import { findActiveRun } from "@/lib/director/hub";
import { buildChatTurns } from "@/lib/director/chat-reconstruct";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Devuelve el hilo del chat (protocolo v2) de la sesión más reciente de una serie, para restaurarlo
 * al volver al proyecto. La reconstrucción en sí vive en `@/lib/director/chat-reconstruct` (pura y
 * testable); esta ruta solo trae los datos del Repo y resuelve si hay un run en vivo.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();

  const sessions = await repo.listSessions(id);
  const session = sessions[sessions.length - 1]; // la más reciente (listSessions va ascendente)
  if (!session) return Response.json({ sessionId: null, turns: [] });

  const msgs = await repo.listMessages(session.id);
  // Si el Director sigue trabajando AHORA MISMO en esta sesión (mismo proceso, hub en memoria), el
  // cliente va a reenganchar el stream en vivo justo después de esta llamada (`resumeIfActive`): no
  // marques el turno colgado como "interrumpido", se va a sobrescribir con el estado real.
  const liveRun = !!findActiveRun({ sessionId: session.id, seriesId: id });

  const turns = await buildChatTurns(session.id, msgs, {
    liveRun,
    resolveStylePicker: buildStylePickerOptions,
  });

  return Response.json({ sessionId: session.id, turns });
}
