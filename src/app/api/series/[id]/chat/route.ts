import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reconstruye el HILO DEL CHAT (burbujas) de la sesión más reciente de una serie, para
 * restaurarlo al volver al proyecto (el store se vacía al navegar). Empareja cada `tool_use`
 * del asistente con su `tool_result` (el mensaje de usuario siguiente) para recuperar el
 * resumen y el ok/error de cada herramienta, igual que se ve en vivo.
 */

interface RestoredTool {
  id: string;
  name: string;
  input: Record<string, unknown>;
  ok: boolean;
  summary: string;
  timestamp: number;
}
interface RestoredLine {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  text: string;
  ok?: boolean;
  tools?: RestoredTool[];
  toolsStartTime?: number;
  toolsEndTime?: number;
}

function resultText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return (c as Array<Record<string, unknown>>).map((b) => (b.text as string) ?? "").join("");
  return "";
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();

  const sessions = await repo.listSessions(id);
  const session = sessions[sessions.length - 1]; // la más reciente (listSessions va ascendente)
  if (!session) return Response.json({ sessionId: null, lines: [] });

  const msgs = await repo.listMessages(session.id);
  const lines: RestoredLine[] = [];
  // Para rellenar summary/ok de cada tool cuando llegue su tool_result en el siguiente mensaje.
  let pending: { tools: RestoredTool[]; byId: Map<string, RestoredTool> } | null = null;

  let n = 0;
  const lid = () => `h${session.id}_${n++}`;

  for (const m of msgs) {
    const at = new Date(m.created_at).getTime() || Date.now();
    const content = m.content;

    if (m.role === "user") {
      if (typeof content === "string") {
        lines.push({ id: lid(), role: "user", text: content });
        pending = null;
      } else if (Array.isArray(content)) {
        const blocks = content as Array<Record<string, unknown>>;
        const results = blocks.filter((b) => b.type === "tool_result");
        if (results.length > 0 && pending) {
          // Son los resultados de las tools del asistente anterior: rellénalas.
          for (const r of results) {
            const tool = pending.byId.get(r.tool_use_id as string);
            if (tool) {
              tool.summary = resultText(r.content);
              tool.ok = !r.is_error;
            }
          }
        } else {
          // Mensaje de usuario no-textual que no son resultados: vuélcalo como texto si lo hay.
          const txt = blocks.map((b) => (b.type === "text" ? (b.text as string) ?? "" : "")).join("");
          if (txt) lines.push({ id: lid(), role: "user", text: txt });
          pending = null;
        }
      }
      continue;
    }

    // Asistente
    if (typeof content === "string") {
      lines.push({ id: lid(), role: "assistant", text: content });
      pending = null;
      continue;
    }
    if (!Array.isArray(content)) continue;

    const blocks = content as Array<Record<string, unknown>>;
    const text = blocks.filter((b) => b.type === "text").map((b) => (b.text as string) ?? "").join("");
    const toolUseBlocks = blocks.filter((b) => b.type === "tool_use");
    const byId = new Map<string, RestoredTool>();
    const tools: RestoredTool[] = toolUseBlocks.map((b) => {
      const tool: RestoredTool = {
        id: lid(),
        name: (b.name as string) ?? "tool",
        input: (b.input as Record<string, unknown>) ?? {},
        ok: true,
        summary: "",
        timestamp: at,
      };
      byId.set(b.id as string, tool);
      return tool;
    });

    // Omite líneas totalmente vacías (p. ej. turnos que solo tenían thinking).
    if (!text && tools.length === 0) {
      pending = null;
      continue;
    }

    const line: RestoredLine = { id: lid(), role: "assistant", text };
    if (tools.length > 0) {
      line.tools = tools;
      line.toolsStartTime = at;
      line.toolsEndTime = at; // histórico → cronómetro congelado (bloque "Trabajó")
      pending = { tools, byId };
    } else {
      pending = null;
    }
    lines.push(line);
  }

  return Response.json({ sessionId: session.id, lines });
}
