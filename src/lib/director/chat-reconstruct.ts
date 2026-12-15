/**
 * Reconstruye el HILO DEL CHAT (protocolo v2, `ChatTurn[]` de `./events`) a partir de los mensajes
 * crudos guardados (formato Anthropic), para restaurarlo al volver al proyecto con la misma
 * presentación que en vivo: texto en fragmentos de párrafo, pasos (tools) con su etiqueta final y
 * detalle, tarjetas de jobs (ver `./jobs-marker.ts`) y opciones como su propia parte. El
 * razonamiento (`thinking`) y el JSON crudo de las tools nunca se exponen.
 *
 * Separado de la ruta HTTP (`api/series/[id]/chat/route.ts`) para poder testearlo con mensajes
 * sintéticos, sin tocar el Repo real (ver `references/13-seguimiento-trabajos.md` y los tests del
 * motor de jobs: nunca se debe depender de la base de datos real para esto).
 */
import { doneLabel, stepDetail } from "./step-labels";
import type { ChatPart, ChatTurn } from "./events";
import { extractJobsMarker } from "./jobs-marker";
import { HIDDEN_EVENT_PREFIX } from "./auto-events";
import { parseVoiceDesignLinks, voicePickOptions } from "@/lib/voice-design";

/** Mismo contrato que `ChatMessage` del Repo, pero sin importarlo: así se puede testear con
 * mensajes sintéticos sin depender del tipo exacto del Repo (y admite "system" para los tests). */
export interface ChatMessageLike {
  role: string;
  content: unknown;
  created_at?: string;
}

function resultText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return (c as Array<Record<string, unknown>>).map((b) => (b.text as string) ?? "").join("");
  return "";
}

export interface BuildChatTurnsOpts {
  /** true si el Director sigue trabajando AHORA MISMO en esta sesión (hub en memoria): no marca el
   * turno colgado como "interrumpido", el cliente va a reenganchar el stream en vivo justo después. */
  liveRun: boolean;
  /** Resuelve las opciones de `show_visual_style_picker` (inyectado para poder testear sin Repo). */
  resolveStylePicker: (input: { question?: string; recommended_ids?: string[] }) => Promise<{
    question: string;
    options: { label: string; description?: string; image_url?: string }[];
  } | null>;
}

export async function buildChatTurns(sessionId: string, msgs: ChatMessageLike[], opts: BuildChatTurnsOpts): Promise<ChatTurn[]> {
  const turns: ChatTurn[] = [];
  let n = 0;
  const tid = () => `t${sessionId}_${n++}`;

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const content = m.content;

    if (m.role === "user") {
      if (typeof content === "string") {
        // Mensaje oculto del aviso automático de lote (`auto-events.ts`): nunca se pinta como burbuja
        // del usuario. Se marca con una línea discreta; la respuesta del Director sí se muestra.
        if (content.startsWith(HIDDEN_EVENT_PREFIX)) {
          turns.push({ id: tid(), role: "system", ok: true, text: "Aviso automático", created_at: m.created_at });
          continue;
        }
        turns.push({ id: tid(), role: "user", text: content, created_at: m.created_at });
        continue;
      }
      if (Array.isArray(content)) {
        const blocks = content as Array<Record<string, unknown>>;
        // Los mensajes de solo tool_result ya se usan para rellenar los steps del turno anterior.
        if (blocks.some((b) => b?.type === "tool_result")) continue;
        const txt = blocks.map((b) => (b.type === "text" ? (b.text as string) ?? "" : "")).join("");
        if (txt) turns.push({ id: tid(), role: "user", text: txt, created_at: m.created_at });
      }
      continue;
    }

    // Asistente
    if (typeof content === "string") {
      if (content.trim()) turns.push({ id: tid(), role: "assistant", parts: [{ kind: "text", text: content }], created_at: m.created_at });
      continue;
    }
    if (!Array.isArray(content)) continue;
    const blocks = content as Array<Record<string, unknown>>;

    // Resultados de las tools de ESTE mensaje: vienen en el mensaje de usuario inmediatamente siguiente.
    const next = msgs[i + 1];
    const results =
      next && next.role === "user" && Array.isArray(next.content)
        ? (next.content as Array<Record<string, unknown>>).filter((b) => b?.type === "tool_result")
        : [];
    const resultById = new Map(results.map((r) => [r.tool_use_id as string, r]));

    // Último mensaje de TODO el historial + sin que haya un run en vivo: si queda un `tool_use` sin su
    // `tool_result`, el servidor se reinició (o se cayó) a media tarea. Guarda esto, no "éxito silencioso".
    const isLastMsg = i === msgs.length - 1;
    const interruptedHere = isLastMsg && !opts.liveRun;
    let hadInterrupted = false;

    const parts: ChatPart[] = [];
    for (const b of blocks) {
      if (b.type === "text" && b.text) {
        parts.push({ kind: "text", text: b.text as string });
      } else if (b.type === "tool_use") {
        const toolName = (b.name as string) ?? "tool";
        const input = (b.input as Record<string, unknown>) ?? {};
        if (toolName === "present_options" && typeof input.question === "string" && Array.isArray(input.options)) {
          parts.push({
            kind: "options",
            question: input.question as string,
            options: input.options as { label: string; description?: string; image_url?: string }[],
          });
          continue;
        }
        if (toolName === "show_visual_style_picker") {
          const picker = await opts.resolveStylePicker(input as { question?: string; recommended_ids?: string[] }).catch(() => null);
          if (picker && picker.options.length >= 2) parts.push({ kind: "options", ...picker });
          continue;
        }
        const result = resultById.get(b.id as string);
        const unresolved = !result && interruptedHere;
        if (unresolved) hadInterrupted = true;
        const ok = unresolved ? false : result ? !result.is_error : true;
        const rawSummary = unresolved ? "interrumpido: el servidor se reinició" : result ? resultText(result.content) : "";
        const { text: summary, jobs } = extractJobsMarker(rawSummary);
        const stepId = (b.id as string) ?? tid();
        parts.push({ kind: "step", id: stepId, label: unresolved ? "Interrumpido" : doneLabel(toolName, input, ok), ok, detail: stepDetail(toolName, summary, ok) });
        if (jobs) parts.push({ kind: "jobs", id: stepId, job_ids: jobs.job_ids, batch_id: jobs.batch_id });
        // Muestras de voz: la tool emitió en vivo su tarjeta (reproductor + «Elegir»); se repinta igual.
        if ((toolName === "design_character_voice" || toolName === "show_voice_samples") && ok) {
          const parsed = parseVoiceDesignLinks(summary);
          if (parsed) parts.push({ kind: "options", ...voicePickOptions(parsed.name, parsed.urls) });
        }
      }
      // "thinking" / "redacted_thinking": se omiten, nunca se mandan al cliente.
    }
    if (parts.length === 0) continue;
    // Un run del Director son varios mensajes de asistente (uno por ronda de tools). En vivo se pintan
    // como UN turno, así que aquí también: si el turno anterior es del asistente, se concatena. Así las
    // opciones pendientes del último run siguen activas al recargar.
    const prev = turns[turns.length - 1];
    if (prev && prev.role === "assistant" && prev.parts) {
      prev.parts.push(...parts);
    } else {
      turns.push({ id: tid(), role: "assistant", parts, created_at: m.created_at });
    }
    if (hadInterrupted) {
      turns.push({ id: tid(), role: "system", ok: false, text: "El Director se interrumpió; escríbele para continuar.", created_at: m.created_at });
    }
  }

  return turns;
}
