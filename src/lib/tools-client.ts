/**
 * Helper cliente para ejecutar, desde la UI, la MISMA tool del Director (`POST
 * /api/series/[id]/tools/[name]`, ver esa ruta). Dos funciones puras (sin React):
 *
 *  - `runTool`: una llamada cruda, devuelve el `ToolOutcome` tal cual.
 *  - `runToolWithConfirm`: el flujo de dos pasos completo — comprueba con `dry_run:true`, y si la
 *    tool pide confirmación (coste, avisos, elegir entre varias opciones), llama a `askOptions` para
 *    que la UI muestre el diálogo; con la opción elegida, reintenta con su `input_patch` fusionado
 *    sobre el input anterior (así los pasos intermedios — p. ej. elegir cómo resolver una cadena
 *    incompleta — no necesitan repetir los campos que ya se habían fijado). Se corta si el usuario
 *    cancela el diálogo (`askOptions` devuelve null).
 *
 * Lo reutiliza `src/lib/store.ts` (acción `runTool` del store, con el diálogo conectado) y lo
 * reutilizará la fase B para personajes/localizaciones/objetos.
 */

/** Resultado estructurado de una tool (mismo contrato que `ToolOutcome` en `tool-groups/shared.ts`). */
export interface ToolOutcome {
  status: "ok" | "needs_confirmation" | "blocked" | "error";
  code?: string;
  message: string;
  cost_usd?: number;
  warnings?: string[];
  options?: { id: string; label: string; description?: string; input_patch: Record<string, unknown> }[];
  data?: unknown;
}

/** Una llamada cruda a la tool vía HTTP. No gasta por sí sola: depende de lo que lleve `input`. */
export async function runTool(seriesId: string, name: string, input: Record<string, unknown>): Promise<ToolOutcome> {
  const res = await fetch(`/api/series/${seriesId}/tools/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as ToolOutcome;
}

export interface ToolOptionsRequest {
  message: string;
  cost_usd?: number;
  warnings?: string[];
  options: { id: string; label: string; description?: string }[];
}

/**
 * Flujo de dos pasos: comprueba (`dry_run:true`) y, mientras la tool pida confirmación, pregunta a la
 * UI con `askOptions` y reintenta con la opción elegida fusionada sobre el input. Devuelve el
 * `ToolOutcome` final ("ok"/"blocked"/"error", o un "error" si el usuario cancela el diálogo).
 */
export async function runToolWithConfirm(
  seriesId: string,
  name: string,
  input: Record<string, unknown>,
  askOptions: (req: ToolOptionsRequest) => Promise<string | null>,
): Promise<ToolOutcome> {
  let current: Record<string, unknown> = { ...input, dry_run: true };
  for (let i = 0; i < 10; i++) {
    const outcome = await runTool(seriesId, name, current);
    if (outcome.status !== "needs_confirmation") return outcome;

    const options = outcome.options ?? [];
    if (options.length === 0) return outcome; // nada que elegir: se lo devolvemos tal cual al llamador

    const chosenId = await askOptions({ message: outcome.message, cost_usd: outcome.cost_usd, warnings: outcome.warnings, options });
    if (!chosenId) return { status: "error", code: "cancelled", message: "Cancelado por el usuario." };

    const chosen = options.find((o) => o.id === chosenId);
    if (!chosen) return { status: "error", message: "Opción no reconocida." };
    // «No» (u otra opción que no cambia nada): repetir la comprobación daría el mismo diálogo otra vez.
    if (Object.keys(chosen.input_patch ?? {}).length === 0) return { status: "error", code: "cancelled", message: "Cancelado por el usuario." };
    current = { ...current, ...chosen.input_patch };
  }
  return { status: "error", message: "Demasiadas confirmaciones encadenadas; inténtalo de nuevo." };
}
