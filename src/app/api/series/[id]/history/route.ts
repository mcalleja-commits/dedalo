import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Historial de generación: los turnos del Director (texto + tool_use con sus inputs = los "prompts"). */

interface HistoryTool {
  name: string;
  input: unknown;
}
interface HistoryTurn {
  id: string;
  role: string;
  at: string;
  text: string;
  thinking: string;
  tools: HistoryTool[];
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();

  const sessions = await repo.listSessions(id);
  const turns: HistoryTurn[] = [];

  for (const s of sessions) {
    const msgs = await repo.listMessages(s.id);
    for (const m of msgs) turns.push(normalize(m.id, m.role, m.created_at, m.content));
  }

  return Response.json({ sessions: sessions.length, turns });
}

function normalize(id: string, role: string, at: string, content: unknown): HistoryTurn {
  const out: HistoryTurn = { id, role, at, text: "", thinking: "", tools: [] };
  if (typeof content === "string") {
    out.text = content;
    return out;
  }
  if (!Array.isArray(content)) {
    out.text = typeof content === "object" ? JSON.stringify(content) : String(content ?? "");
    return out;
  }
  for (const block of content as Array<Record<string, unknown>>) {
    const t = block.type;
    if (t === "text") out.text += (block.text as string) ?? "";
    else if (t === "thinking") out.thinking += (block.thinking as string) ?? "";
    else if (t === "tool_use") out.tools.push({ name: (block.name as string) ?? "tool", input: block.input ?? {} });
    else if (t === "tool_result") {
      const c = block.content;
      const txt = typeof c === "string" ? c : Array.isArray(c) ? (c as Array<Record<string, unknown>>).map((b) => b.text ?? "").join("") : "";
      if (txt) out.text += `↳ ${txt}`;
    }
  }
  return out;
}
