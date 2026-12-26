/**
 * Turno automático del Director cuando un lote de producción termina (decisión 3 del seguimiento de
 * trabajos): si el usuario tiene el chat abierto, el Director informa del resultado sin que haga
 * falta preguntar. Se dispara desde el motor de jobs (`src/lib/jobs/engine.ts`, `onBatchCompleted`).
 *
 * Simplificación deliberada: si el Director YA está en un turno para esta serie (p. ej. siguiendo
 * este mismo lote con `wait_for_jobs`), no se encola nada aquí — ese turno ya lo contará, o si no lo
 * hace, el bloque "Trabajos lanzados por ti" del PRÓXIMO turno (`runner.ts`) actúa de red de
 * seguridad. Así se evita duplicar avisos sin necesitar una cola de eventos pendientes por serie.
 */
import { getRepo } from "@/lib/repo";
import type { JobBatch } from "@/lib/types";
import { createRun, finishRun, findActiveRun } from "./hub";
import { runDirector } from "./runner";
import { runWithActor } from "@/lib/auth/actor-context";
import { markBatchJobsReported } from "./jobs-report";

const SYSTEM_ACTOR = { login: "sistema", correo: "sistema@dedalo.local", nombre: "Motor de producción" };

/** Prefijo que marca un mensaje de usuario como evento oculto (no se pinta como burbuja del usuario). */
export const HIDDEN_EVENT_PREFIX = "[evento]";

function batchSummaryText(batch: JobBatch, cutWarnings: string[] = [], takeReports: string[] = []): string {
  const estado = batch.status === "done" ? "terminó" : batch.status === "failed" ? "terminó con fallos" : "se canceló";
  return (
    `${HIDDEN_EVENT_PREFIX} El lote "${batch.label}" ${estado}: ${batch.done_jobs} de ${batch.total_jobs} job(s) hechos` +
    `${batch.failed_jobs ? `, ${batch.failed_jobs} fallido(s)/bloqueado(s)` : ""}, coste real ~$${batch.cost_real_usd.toFixed(3)}. ` +
    (cutWarnings.length
      ? `Posibles cortes escondidos (la imagen salta de golpe en un fotograma; el modelo pudo cortar y recomponer la escena): ${cutWarnings.join("; ")}. ` +
        "Díselo al usuario con el segundo exacto y propón recortar el clip en el montaje o rehacerlo. "
      : "") +
    (takeReports.length
      ? `Revisión de toma contra el storyboard (automática):\n\n${takeReports.join("\n\n")}\n\n` +
        "Enséñale al usuario estos informes tal cual (✔/✘) y, si alguno sale RECHAZADO, propón repetir solo ese plano con su coste (nunca por tu cuenta). "
      : "") +
    `Cuéntaselo al usuario (si son imágenes de elementos, enséñaselas y pide aprobación) y sigue con el siguiente paso pendiente.`
  );
}

/** Se llama cuando un `JobBatch` ACTIVO acaba de quedar terminal. No lanza nunca (motor desacoplado). */
export async function scheduleAutoEvent(seriesId: string, batch: JobBatch): Promise<void> {
  try {
    if (findActiveRun({ seriesId })) return; // el propio turno en marcha ya lo está siguiendo

    const repo = getRepo();
    const sessions = await repo.listSessions(seriesId);
    const session = sessions[sessions.length - 1];
    if (!session) return; // sin sesión de chat todavía: nadie a quien avisar

    // Marca ya los jobs del lote como reportados: este mensaje oculto los cuenta, así que el bloque
    // "Trabajos lanzados por ti" del propio turno (`runner.ts`) no los repite.
    await markBatchJobsReported(repo, batch.id);

    // Clips de este lote con un posible corte escondido (`clip_cut_check`, lo escribe el motor al persistir).
    const shots = await repo.listShots(seriesId).catch(() => []);
    const cutWarnings = shots
      .filter((s) => s.clip_cut_check && s.clip_cut_check.clip_url === s.clip_video_url && s.clip_cut_check.cuts_at.length > 0 && s.clip_cut_check.checked_at >= batch.created_at)
      .map((s) => `plano #${s.order_index + 1} a los ${s.clip_cut_check!.cuts_at.map((c) => `${c} s`).join(", ")}`);
    // Storyboard visual: informe punto por punto de las tomas revisadas en este lote (las de siempre no van aquí).
    const { takeReviewReport } = await import("@/lib/clip-qa");
    const takeReports = shots
      .filter((s) => s.clip_video_url)
      .sort((a, b) => a.order_index - b.order_index)
      .map((s) => ({ s, r: (s.take_reviews ?? []).filter((r) => r.clip_url === s.clip_video_url).pop() }))
      .filter(({ r }) => r?.checklist?.length && r.checked_at >= batch.created_at)
      .map(({ s, r }) => takeReviewReport(r!, s));
    const text = batchSummaryText(batch, cutWarnings, takeReports);
    const run = createRun({ sessionId: session.id, seriesId });
    await runWithActor(SYSTEM_ACTOR, async () => {
      try {
        await runDirector({ runId: run.id, sessionId: session.id, seriesId, userText: text, emit: run.emit, signal: run.controller.signal });
      } catch (e) {
        run.emit({ type: "error", message: (e as Error).message });
        run.emit({ type: "done", seriesId: run.seriesId });
      } finally {
        finishRun(run);
      }
    });
  } catch (e) {
    console.error(`[jobs] no se pudo avisar al Director del lote ${batch.id}:`, e);
  }
}
