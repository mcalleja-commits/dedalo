/**
 * Gestión de contexto del historial de una sesión (puede acumular cientos de mensajes, incluidos
 * resultados de tool completos). Dos mecanismos, pensados para no mover el prefijo cacheado más de
 * lo necesario (ver `llm.ts`, `cache_control`):
 *
 *  1) **Turnos antiguos** (fuera de la ventana "reciente"): sus `tool_result` largos se acortan a un
 *     resumen corto. Es determinista — mismo turno, mismo recorte siempre — así que no cambia nada
 *     en el prefijo cacheado entre llamadas mientras no cambie el propio historial.
 *  2) Si aun así se **supera el presupuesto**, se eliminan turnos completos más antiguos, en un paso
 *     grueso (de golpe hasta bajar a ~60% del presupuesto), en vez de ir recortando mensaje a mensaje.
 *     Así el corte ocurre pocas veces y el prefijo cacheado se mantiene estable la mayor parte del
 *     tiempo.
 *
 * Regla dura: nunca se tocan los bloques del asistente (pueden llevar `thinking`, que debe
 * preservarse byte a byte). Solo se eliminan mensajes enteros o se acorta el contenido de
 * `tool_result` dentro de mensajes de usuario. Los pares `tool_use`/`tool_result` se tratan como una
 * unidad (se agrupan por "turno": ver `groupTurns`), así que nunca se parte uno a medias.
 */

export type HistoryMsg = { role: "user" | "assistant"; content: unknown };

const DEFAULT_BUDGET_CHARS = Number(process.env.DEDALO_HISTORY_BUDGET_CHARS ?? 220_000);
const DEFAULT_RECENT_TURNS = Number(process.env.DEDALO_HISTORY_RECENT_TURNS ?? 4);
const TOOL_RESULT_SUMMARY_MAX = 220;
const DROP_TARGET_RATIO = 0.6;

/** Un turno nuevo empieza en un mensaje de usuario que no es (solo) respuesta de tools. */
function isTurnStart(m: HistoryMsg): boolean {
  if (m.role !== "user") return false;
  if (typeof m.content === "string") return true;
  if (!Array.isArray(m.content)) return true;
  const blocks = m.content as Array<Record<string, unknown>>;
  return !blocks.some((b) => b?.type === "tool_result");
}

function sizeOf(m: HistoryMsg): number {
  try {
    return JSON.stringify(m.content).length;
  } catch {
    return 0;
  }
}

/** Agrupa los mensajes en turnos: cada turno = [mensaje de usuario real, …réplicas de asistente/tools]. */
function groupTurns(messages: HistoryMsg[]): HistoryMsg[][] {
  const turns: HistoryMsg[][] = [];
  for (const m of messages) {
    if (turns.length === 0 || isTurnStart(m)) turns.push([m]);
    else turns[turns.length - 1].push(m);
  }
  return turns;
}

/** Acorta los `tool_result` largos de un mensaje de usuario a un resumen corto. No muta el original. */
function shortenToolResults(m: HistoryMsg): HistoryMsg {
  if (m.role !== "user" || !Array.isArray(m.content)) return m;
  let changed = false;
  const content = (m.content as Array<Record<string, unknown>>).map((b) => {
    if (b?.type !== "tool_result" || typeof b.content !== "string" || b.content.length <= TOOL_RESULT_SUMMARY_MAX) {
      return b;
    }
    changed = true;
    return { ...b, content: `${(b.content as string).slice(0, TOOL_RESULT_SUMMARY_MAX)} …[resultado truncado para ahorrar contexto]` };
  });
  return changed ? { ...m, content } : m;
}

/**
 * Recorta el historial antes de enviarlo al LLM: acorta tool_results antiguos y, si aun así se pasa
 * del presupuesto, elimina turnos completos más antiguos (paso grueso, hasta ~60%). Devuelve un
 * array nuevo (no muta `messages` ni sus mensajes).
 */
export function trimHistory(
  messages: HistoryMsg[],
  budgetChars: number = DEFAULT_BUDGET_CHARS,
  recentTurns: number = DEFAULT_RECENT_TURNS,
): HistoryMsg[] {
  if (messages.length === 0) return messages;
  const turns = groupTurns(messages);
  const oldCount = Math.max(0, turns.length - recentTurns);

  // 1) Acorta tool_results largos en los turnos no recientes.
  for (let i = 0; i < oldCount; i++) {
    turns[i] = turns[i].map(shortenToolResults);
  }

  // 2) Si se supera el presupuesto, elimina turnos antiguos completos hasta bajar a ~60%.
  let total = turns.reduce((sum, t) => sum + t.reduce((s, m) => s + sizeOf(m), 0), 0);
  if (total > budgetChars && oldCount > 0) {
    const target = budgetChars * DROP_TARGET_RATIO;
    let dropped = 0;
    while (dropped < oldCount && total > target) {
      total -= turns[dropped].reduce((s, m) => s + sizeOf(m), 0);
      dropped++;
    }
    if (dropped > 0) {
      console.log(`[director] historial recortado: ${dropped} turno(s) antiguo(s) eliminado(s) (presupuesto ${budgetChars} chars)`);
      turns.splice(0, dropped);
    }
  }

  return turns.flat();
}
