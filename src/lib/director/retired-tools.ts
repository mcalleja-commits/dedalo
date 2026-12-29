/**
 * Tools retiradas del Director. Sin dependencias (lo usan `tools.ts`, `runner.ts` y los tests).
 */

/**
 * Tools retiradas → qué usar en su lugar. El modelo a veces repite una tool antigua porque la ve en
 * el historial de la conversación (turnos anteriores a su retirada); con esta pista se corrige solo
 * en el mismo turno en vez de quedarse en el error.
 */
export const RETIRED_TOOLS: Record<string, string> = {
  // QA retirado el 29-12-2026 (se rehará más adelante).
  review_shots: "ya no existe: el QA de la escena se retiró. Antes de generar solo se comprueban los bloqueos de envío (hojas, voces, fotogramas).",
  review_scene_continuity: "ya no existe: el QA de la escena se retiró.",
  review_take: "ya no existe: la revisión de tomas se retiró. Revisa el clip con el usuario.",
  generate_character_voice:
    "ya no existe. Usa design_character_voice (devuelve 3 muestras temporales, gratis y sin confirmar coste) " +
    "y, cuando el usuario elija, choose_character_voice (la sube a S3 de forma permanente).",
};

/**
 * Borra del historial las llamadas a tools RETIRADAS (`RETIRED_TOOLS`): si el modelo las ve en turnos
 * anteriores, las imita aunque ya no estén en el catálogo. Cada `tool_use` retirado pasa a ser una nota
 * de texto y su `tool_result` se descarta (sin dejar mensajes vacíos).
 */
export function forgetRetiredTools<Msg extends { role: string; content: unknown }>(msgs: Msg[]): Msg[] {
  const retiredIds = new Set<string>();
  const out: Msg[] = [];
  for (const m of msgs) {
    if (!Array.isArray(m.content)) {
      out.push(m);
      continue;
    }
    const blocks = m.content as Array<Record<string, unknown>>;
    if (m.role === "assistant") {
      const mapped = blocks.map((b) => {
        if (b?.type !== "tool_use" || !RETIRED_TOOLS[b.name as string]) return b;
        retiredIds.add(b.id as string);
        return { type: "text", text: `(Aquí se usó la herramienta antigua ${b.name as string}, que ${RETIRED_TOOLS[b.name as string]})` };
      });
      out.push({ ...m, content: mapped });
      continue;
    }
    const kept = blocks.filter((b) => !(b?.type === "tool_result" && retiredIds.has(b.tool_use_id as string)));
    if (kept.length === blocks.length) out.push(m);
    else if (kept.length > 0) out.push({ ...m, content: kept });
    // Si se queda vacío se omite: el siguiente mensaje de usuario se fusiona después (mergeConsecutiveUserMessages)
    // y dos de asistente seguidos se resuelven abajo.
  }
  return mergeConsecutiveAssistantMessages(out);
}

/** Une dos mensajes de asistente seguidos (quedan así al omitir un tool_result de tool retirada). */
function mergeConsecutiveAssistantMessages<Msg extends { role: string; content: unknown }>(msgs: Msg[]): Msg[] {
  const toBlocks = (c: unknown): unknown[] => (Array.isArray(c) ? c : [{ type: "text", text: String(c ?? "") }]);
  const out: Msg[] = [];
  for (const m of msgs) {
    const prev = out[out.length - 1];
    if (prev && prev.role === "assistant" && m.role === "assistant") {
      out[out.length - 1] = { ...prev, content: [...toBlocks(prev.content), ...toBlocks(m.content)] } as Msg;
    } else {
      out.push(m);
    }
  }
  return out;
}
