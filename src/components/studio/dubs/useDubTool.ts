"use client";
/**
 * Llamadas a las herramientas del doblaje desde la interfaz (las mismas que usa el Director):
 *
 *  - con coste o confirmación (`create_dub`, `generate_dub_voices`, `prepare_dub_sfx`, `assemble_episode`,
 *    `delete_dub`): `useStudio().runTool`, que comprueba con `dry_run`, enseña el diálogo de coste y
 *    reintenta con el `input_patch` elegido;
 *  - gratis y sin confirmación (`update_dub_line`, `get_dub_status`): la llamada directa, sin `dry_run`
 *    (una edición de texto no debe quedarse en «lo que haría»), y después se recarga la serie.
 *
 * Nunca lanza: un fallo de red o una herramienta que aún no existe vuelven como `status: "error"`.
 */
import { useCallback } from "react";
import { useStudio } from "@/lib/store";
import { runTool as runToolRaw, type ToolOutcome } from "@/lib/tools-client";

export function useDubTool() {
  const runTool = useStudio((s) => s.runTool);

  const confirmed = useCallback(
    async (name: string, input: Record<string, unknown>): Promise<ToolOutcome> => {
      try {
        return await runTool(name, input);
      } catch {
        return { status: "error", code: "network", message: "No se ha podido conectar con el estudio." };
      }
    },
    [runTool],
  );

  const direct = useCallback(async (name: string, input: Record<string, unknown>, { reload = true }: { reload?: boolean } = {}): Promise<ToolOutcome> => {
    const { seriesId, reloadGraph } = useStudio.getState();
    if (!seriesId) return { status: "error", message: "No hay proyecto activo." };
    let out: ToolOutcome;
    try {
      out = await runToolRaw(seriesId, name, input);
    } catch {
      return { status: "error", code: "network", message: "No se ha podido conectar con el estudio." };
    }
    if (reload && out.status === "ok") {
      await reloadGraph();
      if ((out.data as { job_ids?: unknown[] } | undefined)?.job_ids?.length) useStudio.setState((s) => ({ jobsNudge: s.jobsNudge + 1 }));
    }
    return out;
  }, []);

  return { confirmed, direct };
}
