"use client";
/**
 * Llamadas a las herramientas del storyboard visual desde la interfaz (las mismas que usa el Director, por
 * `POST /api/series/[id]/tools/[name]`):
 *
 *  - de pago (`generate_storyboard_masters`, `generate_storyboard_frames`): `useStudio().runTool`, que
 *    comprueba con `dry_run`, enseña el coste en el diálogo de confirmación y reintenta con la opción elegida.
 *    Si la tool contesta al `dry_run` con un «ok» y su coste, pero sin opciones, el diálogo se monta aquí y
 *    se repite con `user_confirmed_cost` y `estimated_cost_usd`.
 *  - gratis (`set_scene_setup`, `check_storyboard_state`, `approve_storyboard_images`, `redo_storyboard_image`,
 *    `update_shot`, `set_production_settings`): la llamada directa, sin `dry_run`, y después se recarga la serie.
 *
 * Nunca lanza: un fallo de red o una herramienta que aún no existe vuelven como `status: "error"`.
 */
import { useCallback } from "react";
import { useStudio } from "@/lib/store";
import { runTool as runToolRaw, type ToolOutcome } from "@/lib/tools-client";

const NETWORK: ToolOutcome = { status: "error", code: "network", message: "No se ha podido conectar con el estudio." };

export function useStoryboardTool() {
  const runTool = useStudio((s) => s.runTool);

  const paid = useCallback(
    async (name: string, input: Record<string, unknown>): Promise<ToolOutcome> => {
      let out: ToolOutcome;
      try {
        out = await runTool(name, input);
      } catch {
        return NETWORK;
      }
      const dryRun = (out.data as { dry_run?: boolean } | undefined)?.dry_run === true;
      if (out.status !== "ok" || !dryRun) return out;
      // La tool solo ha calculado el coste: se confirma aquí y se lanza de verdad.
      const { askToolOptions, seriesId, reloadGraph } = useStudio.getState();
      if (!seriesId) return { status: "error", message: "No hay proyecto activo." };
      const choice = await askToolOptions({
        message: out.message,
        cost_usd: out.cost_usd,
        warnings: out.warnings,
        options: [{ id: "go", label: "Generar" }],
      });
      if (choice !== "go") return { status: "error", code: "cancelled", message: "Cancelado por el usuario." };
      try {
        out = await runToolRaw(seriesId, name, { ...input, dry_run: false, user_confirmed_cost: true, estimated_cost_usd: out.cost_usd ?? 0 });
      } catch {
        return NETWORK;
      }
      await reloadGraph();
      if ((out.data as { job_ids?: unknown[] } | undefined)?.job_ids?.length) useStudio.setState((s) => ({ jobsNudge: s.jobsNudge + 1 }));
      return out;
    },
    [runTool],
  );

  const direct = useCallback(async (name: string, input: Record<string, unknown>): Promise<ToolOutcome> => {
    const { seriesId, reloadGraph } = useStudio.getState();
    if (!seriesId) return { status: "error", message: "No hay proyecto activo." };
    let out: ToolOutcome;
    try {
      out = await runToolRaw(seriesId, name, input);
    } catch {
      return NETWORK;
    }
    if (out.status === "ok") {
      await reloadGraph();
      if ((out.data as { job_ids?: unknown[] } | undefined)?.job_ids?.length) useStudio.setState((s) => ({ jobsNudge: s.jobsNudge + 1 }));
    }
    return out;
  }, []);

  return { paid, direct };
}

/** ¿La respuesta trae trabajos encolados (la tool ya ha lanzado la generación)? */
export function launchedJobs(out: ToolOutcome): boolean {
  return ((out.data as { job_ids?: unknown[] } | undefined)?.job_ids?.length ?? 0) > 0;
}
