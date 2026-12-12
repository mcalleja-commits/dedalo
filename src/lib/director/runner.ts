/**
 * Bucle del Director: historia → LLM (streaming) → ejecutar tools → repetir hasta end_turn.
 * Emite eventos SSE (DirectorEvent) al navegador y persiste la conversación en el Repo.
 */
import { getRepo } from "@/lib/repo";
import { getLlm } from "./llm";
import { TOOLS, TOOLS_BY_NAME, type ToolContext } from "./tools";
import { DIRECTOR_SYSTEM } from "./prompt";
import { buildSystemPrompt } from "./skills";
import type { DirectorEvent } from "./events";
import type { SeriesType } from "@/lib/types";

interface RunArgs {
  sessionId?: string | null;
  seriesId?: string | null;
  userText: string;
  initialType?: string | null;
  emit: (ev: DirectorEvent) => void;
  signal?: AbortSignal;
}

const MAX_ITERS = 8;

type Msg = { role: "user" | "assistant"; content: unknown };

/**
 * Garantiza que cada bloque `tool_use` de un mensaje del asistente tenga su `tool_result`
 * en el mensaje inmediatamente siguiente. Si un turno quedó interrumpido (el usuario escribió
 * otra cosa en vez de elegir una opción, o se cortó el stream), el historial guardado tiene un
 * `tool_use` colgado → la API de Anthropic devuelve 400. Aquí inyectamos los `tool_result`
 * sintéticos que falten, para que el prompt del usuario se procese igualmente.
 */
function sanitizeHistory(msgs: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    out.push(m);
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;

    const toolUseIds = (m.content as Array<Record<string, unknown>>)
      .filter((b) => b?.type === "tool_use")
      .map((b) => b.id as string);
    if (toolUseIds.length === 0) continue;

    const next = msgs[i + 1];
    const nextResults =
      next && next.role === "user" && Array.isArray(next.content)
        ? (next.content as Array<Record<string, unknown>>).filter((b) => b?.type === "tool_result")
        : [];
    const covered = new Set(nextResults.map((b) => b.tool_use_id as string));
    const missing = toolUseIds.filter((id) => !covered.has(id));
    if (missing.length === 0) continue;

    const synthetic = missing.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "(sin resultado: el turno se interrumpió y el usuario continuó con otra cosa)",
    }));

    if (nextResults.length > 0) {
      // Fusiona con los tool_result existentes del siguiente mensaje y consúmelo.
      out.push({ role: "user", content: [...synthetic, ...(next.content as unknown[])] });
      i++;
    } else {
      // No hay mensaje de resultados: inserta uno sintético justo después del asistente.
      out.push({ role: "user", content: synthetic });
    }
  }
  return out;
}

export async function runDirector({ sessionId, seriesId, userText, initialType, emit, signal }: RunArgs): Promise<void> {
  const repo = getRepo();
  const llm = getLlm();

  // Sesión
  let session = sessionId ? await repo.getSession(sessionId) : null;
  if (!session) session = await repo.createSession({ series_id: seriesId ?? null, title: "Sesión del estudio" });
  emit({ type: "session", sessionId: session.id, seriesId: seriesId ?? session.series_id ?? null });

  // Historial → formato Anthropic. Lo saneamos para que no haya `tool_use` sin su `tool_result`
  // (turnos interrumpidos): así un mensaje del usuario que no responde a unas opciones no revienta.
  const prior = await repo.listMessages(session.id);
  const messages: Msg[] = sanitizeHistory(
    prior.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content as unknown,
    })),
  );

  // Nuevo mensaje del usuario
  messages.push({ role: "user", content: userText });
  await repo.appendMessage(session.id, "user", userText);

  const ctx: ToolContext = {
    repo,
    state: { seriesId: seriesId ?? session.series_id ?? null, initialType: initialType ?? null },
    emit,
  };

  let totalCost = 0;

  // Construye el system prompt componible según el tipo del proyecto activo
  let systemPrompt = DIRECTOR_SYSTEM;
  if (ctx.state.seriesId) {
    const graph = await repo.getGraph(ctx.state.seriesId);
    if (graph) {
      // Inyecta tipo (skill) + datos de la serie (género, tono, logline…) para que el Director
      // quede anclado a la obra aunque retome la serie en una sesión nueva.
      systemPrompt = buildSystemPrompt(DIRECTOR_SYSTEM, graph.series.type ?? (ctx.state.initialType as SeriesType), graph.series);
    }
  }

  try {
    for (let iter = 0; iter < MAX_ITERS; iter++) {
      if (signal?.aborted) break;

      const result = await llm.streamTurn({
        system: systemPrompt,
        messages,
        tools: TOOLS,
        onText: (t) => emit({ type: "delta", text: t }),
        signal,
      });

      totalCost += result.costUsd;

      // Guarda el turno del asistente (bloques crudos: preserva thinking para continuidad)
      messages.push({ role: "assistant", content: result.content });
      await repo.appendMessage(session.id, "assistant", result.content);

      if (result.toolCalls.length === 0) break;

      // Ejecuta las tools y responde con tool_result
      const toolResults: Array<Record<string, unknown>> = [];
      for (const call of result.toolCalls) {
        const tool = TOOLS_BY_NAME[call.name];
        emit({ type: "thinking" });
        let summary = "";
        let ok = true;
        const t0 = Date.now();
        try {
          if (!tool) throw new Error(`herramienta desconocida: ${call.name}`);
          summary = await tool.run(call.input, ctx);
        } catch (e) {
          ok = false;
          summary = `Error: ${(e as Error).message}`;
        }
        const durationMs = Date.now() - t0;
        console.log(`[director] tool ${call.name} → ${ok ? "ok" : "ERROR"} en ${(durationMs / 1000).toFixed(1)}s`);
        emit({ type: "tool", name: call.name, input: call.input, ok, summary, durationMs });
        toolResults.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: summary,
          ...(ok ? {} : { is_error: true }),
        });
      }

      const toolMsg = { role: "user" as const, content: toolResults };
      messages.push(toolMsg);
      await repo.appendMessage(session.id, "user", toolResults);
    }

    if (totalCost > 0) {
      await repo.addSessionCost(session.id, totalCost);
      emit({ type: "cost", usd: totalCost });
    }
    emit({ type: "done", seriesId: ctx.state.seriesId });
  } catch (e) {
    emit({ type: "error", message: (e as Error).message });
    emit({ type: "done", seriesId: ctx.state.seriesId });
  }
}
