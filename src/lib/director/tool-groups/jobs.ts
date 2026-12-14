/**
 * Seguimiento y control de trabajos (jobs/lotes) para el Director: `wait_for_jobs` (esperar
 * activamente a que terminen, con progreso), `get_jobs_status` (foto fija para responder "¿cómo
 * va?") y `cancel_jobs` (pararlos: sin confirmación, nunca cuesta dinero). Ver
 * `skills/micro-series/references/13-seguimiento-trabajos.md` para el método completo (cuándo
 * esperar, cuándo solo informar, y cuándo cancelar).
 */
import { z } from "zod";
import type { Job, JobBatch } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import { def, needSeries, type ToolDef } from "./shared";

const MAX_WAIT_SECONDS = 150;
const POLL_MS = 2000;

interface JobProgress {
  id: string;
  label: string | null;
  status: Job["status"];
  cost_real_usd: number | null;
  result_url: string | null;
  error: string | null;
}

function toProgress(j: Job): JobProgress {
  return { id: j.id, label: j.label ?? null, status: j.status, cost_real_usd: j.cost_real_usd ?? null, result_url: j.result_url ?? null, error: j.error ?? null };
}

function summarize(jobs: Job[]): { done: number; failed: number; active: number; total: number; cost_real_usd: number } {
  const done = jobs.filter((j) => j.status === "done").length;
  const failed = jobs.filter((j) => j.status === "failed" || j.status === "canceled").length;
  const active = jobs.filter((j) => isActiveJobStatus(j.status)).length;
  const cost_real_usd = jobs.reduce((s, j) => s + (j.cost_real_usd ?? 0), 0);
  return { done, failed, active, total: jobs.length, cost_real_usd };
}

export const JOBS_TOOLS: ToolDef[] = [
  def({
    name: "wait_for_jobs",
    description:
      "Espera a que terminen uno o varios jobs (p. ej. varios retratos lanzados a la vez) o todo un " +
      "lote (`batch_id`), hasta `max_seconds` (máx. 150). Para imágenes de elementos: espera SIEMPRE " +
      "con esta tool antes de enseñar el resultado (nunca termines el turno diciendo \"se está " +
      "generando\" si son imágenes). Para lotes largos (episodios): llámala en rondas de hasta 150s " +
      "cada una e informa de un resumen breve tras cada ronda; si al terminar la ronda siguen " +
      "trabajos activos, puedes llamarla otra vez. Devuelve, por job: estado, URL o error, coste real.",
    schema: z.object({
      job_ids: z.array(z.string()).optional().describe("ids de job concretos a esperar"),
      batch_id: z.string().optional().describe("esperar a TODOS los jobs de este lote"),
      max_seconds: z.number().min(1).max(MAX_WAIT_SECONDS).describe("tope de espera en segundos (máx. 150)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { getEngine } = await import("@/lib/jobs/engine");
      getEngine().kick();

      let targetIds = i.job_ids ?? [];
      if (i.batch_id) {
        const batchJobs = await ctx.repo.listJobsByBatch(i.batch_id);
        targetIds = [...new Set([...targetIds, ...batchJobs.map((j) => j.id)])];
      }
      if (targetIds.length === 0) return "No se indicaron job_ids ni batch_id: nada que esperar.";

      const deadline = Date.now() + Math.min(i.max_seconds, MAX_WAIT_SECONDS) * 1000;
      let jobs: Job[] = [];
      for (;;) {
        jobs = (await Promise.all(targetIds.map((id) => ctx.repo.getJob(id)))).filter((j): j is Job => !!j);
        const allTerminal = jobs.length === targetIds.length && jobs.every((j) => !isActiveJobStatus(j.status));
        if (allTerminal) break;
        if (ctx.signal?.aborted) break;
        if (Date.now() >= deadline) break;
        ctx.emit({ type: "patch", seriesId: sid }); // mantiene vivo el stream y refresca la UI mientras se espera
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }

      const stats = summarize(jobs);
      const stillActive = jobs.filter((j) => isActiveJobStatus(j.status)).map((j) => j.label ?? j.id);
      const lines = jobs.map((j) => {
        const p = toProgress(j);
        if (p.status === "done") return `- ${p.label ?? p.id}: hecho${p.result_url ? ` (${p.result_url})` : ""}${p.cost_real_usd != null ? ` · $${p.cost_real_usd.toFixed(3)}` : ""}`;
        if (p.status === "failed" || p.status === "canceled") return `- ${p.label ?? p.id}: FALLÓ — ${p.error ?? "sin motivo"}`;
        return `- ${p.label ?? p.id}: ${p.status}`;
      });

      const timedOut = stillActive.length > 0;
      const header = timedOut
        ? `⏱️ Tope de espera alcanzado: ${stats.done} de ${stats.total} hechos, ${stats.failed} fallido(s), siguen en marcha: ${stillActive.join(", ")}.`
        : `✅ Terminado: ${stats.done} de ${stats.total} hechos, ${stats.failed} fallido(s). Coste real: $${stats.cost_real_usd.toFixed(3)}.`;

      return [header, ...lines].join("\n");
    },
  }),

  def({
    name: "get_jobs_status",
    description:
      "Foto fija de lotes/jobs activos y recientes, para responder '¿cómo va?' SIN esperar. Pásale " +
      "`batch_id` para un lote concreto, `node_code` para los jobs de un episodio, o nada para un " +
      "resumen de toda la serie (lotes activos + acciones directas activas + lo terminado reciente).",
    schema: z.object({
      batch_id: z.string().optional(),
      node_code: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);

      if (i.batch_id) {
        const batch = await ctx.repo.getJobBatch(i.batch_id);
        if (!batch) return `No existe el lote ${i.batch_id}.`;
        const jobs = await ctx.repo.listJobsByBatch(i.batch_id);
        return describeBatch(batch, jobs);
      }

      if (i.node_code) {
        const node = await ctx.repo.getNodeByCode(sid, i.node_code);
        if (!node) return `No existe el episodio ${i.node_code}.`;
        const shots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
        const shotIds = new Set(shots.map((s) => s.id));
        const jobs = (await ctx.repo.listJobs(sid)).filter((j) => j.node_id === node.id || (j.shot_id && shotIds.has(j.shot_id)));
        if (jobs.length === 0) return `${i.node_code}: no hay jobs registrados todavía.`;
        const stats = summarize(jobs);
        return `${i.node_code}: ${stats.done} de ${stats.total} hechos, ${stats.active} en marcha, ${stats.failed} fallido(s). Coste real: $${stats.cost_real_usd.toFixed(3)}.`;
      }

      const batches = (await ctx.repo.listJobBatches(sid)).filter((b) => b.status === "active");
      const allJobs = await ctx.repo.listJobs(sid);
      const directActive = allJobs.filter((j) => !j.batch_id && isActiveJobStatus(j.status));
      if (batches.length === 0 && directActive.length === 0) return "No hay nada en marcha ahora mismo.";

      const parts: string[] = [];
      for (const b of batches) {
        const jobs = allJobs.filter((j) => j.batch_id === b.id);
        parts.push(describeBatch(b, jobs));
      }
      if (directActive.length) {
        parts.push(`Acciones directas en marcha: ${directActive.map((j) => j.label ?? j.id).join(", ")}.`);
      }
      return parts.join("\n");
    },
  }),

  def({
    name: "cancel_jobs",
    description:
      "Para/cancela trabajos de la serie activa. SIN confirmación: cancelar nunca cuesta dinero, llámala " +
      "de inmediato en cuanto el usuario pida parar, cancelar, o diga que no lance la producción (incluso a " +
      "mitad de otra cosa). Sin parámetros, cancela TODO lo activo de la serie (lotes + acciones directas). " +
      "Con `batch_ids`, solo esos lotes. Con `job_ids`, solo esos jobs sueltos (los que no estén `queued` " +
      "se ignoran: ya están en el proveedor o terminados, y eso no se puede parar). Lo que ya esté " +
      "`submitting`/`running`/`persisting` en el proveedor TERMINA igual (no se puede abortar a mitad): se " +
      "guarda su resultado y su coste real cuando acabe.",
    schema: z.object({
      batch_ids: z.array(z.string()).optional().describe("ids de lote concretos a cancelar"),
      job_ids: z.array(z.string()).optional().describe("ids de job concretos a cancelar (solo si siguen en cola)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { getEngine } = await import("@/lib/jobs/engine");
      const engine = getEngine();

      let batchIds = i.batch_ids ?? [];
      let jobIds = i.job_ids ?? [];
      const scopeAll = batchIds.length === 0 && jobIds.length === 0;
      if (scopeAll) {
        batchIds = (await ctx.repo.listJobBatches(sid)).filter((b) => b.status === "active").map((b) => b.id);
        jobIds = (await ctx.repo.listJobs(sid)).filter((j) => !j.batch_id && isActiveJobStatus(j.status)).map((j) => j.id);
      }
      if (batchIds.length === 0 && jobIds.length === 0) return "No hay nada activo en esta serie que cancelar.";

      for (const batchId of batchIds) await engine.cancelBatch(batchId);
      if (jobIds.length) await engine.cancelJobs(jobIds);

      // Estado final del alcance tocado, para el resumen: todos los jobs de los lotes cancelados + los
      // jobs sueltos pedidos (cancelados o no, para poder avisar de los que siguen en marcha).
      const batchJobs = (await Promise.all(batchIds.map((id) => ctx.repo.listJobsByBatch(id)))).flat();
      const directJobs = (await Promise.all(jobIds.map((id) => ctx.repo.getJob(id)))).filter((j): j is Job => !!j);
      const touched = [...batchJobs, ...directJobs.filter((j) => !batchJobs.some((b) => b.id === j.id))];

      const canceledNow = touched.filter((j) => j.status === "canceled").length;
      const stillAtProvider = touched.filter((j) => j.status === "submitting" || j.status === "running" || j.status === "persisting");
      const costReal = touched.reduce((s, j) => s + (j.cost_real_usd ?? 0), 0);

      const lines = [
        `🛑 Cancelado(s) ${canceledNow} job(s)${batchIds.length ? ` de ${batchIds.length} lote(s)` : ""}.`,
      ];
      if (stillAtProvider.length) {
        lines.push(
          `Ya estaban en el proveedor y no se pueden parar: ${stillAtProvider.map((j) => j.label ?? j.id).join(", ")} (terminarán y se guardarán igual).`,
        );
      }
      lines.push(`Coste real gastado hasta ahora en lo tocado: $${costReal.toFixed(3)}.`);
      return lines.join(" ");
    },
  }),
];

function describeBatch(batch: JobBatch, jobs: Job[]): string {
  const generating = jobs.filter((j) => j.status === "submitting" || j.status === "running" || j.status === "persisting").length;
  const queued = jobs.filter((j) => j.status === "queued").length;
  return (
    `${batch.label}: ${batch.done_jobs} de ${batch.total_jobs} job(s) hechos · ${generating} generando · ${queued} en cola` +
    `${batch.failed_jobs ? ` · ${batch.failed_jobs} fallido(s)/bloqueado(s)` : ""} · $${batch.cost_real_usd.toFixed(3)} gastados (real) · estado del lote: ${batch.status}.`
  );
}
