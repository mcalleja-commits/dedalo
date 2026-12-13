"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, TriangleAlert, X } from "lucide-react";
import { cn, usd } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { isActiveJobStatus, type Job, type JobBatch, type JobStatus } from "@/lib/types";
import { jobDurationSecs, fmtSecs } from "@/lib/jobTime";

/**
 * Panel de producción: jobs/lotes en marcha o recién terminados, visible desde cualquier pestaña del
 * estudio (montado una vez en `StudioClient`, en la cabecera). Lee `jobs`/`batches` del store, que
 * mantiene al día `useJobsPolling` — por eso se ve igual recién recargada la página que en vivo.
 *
 * Mismo criterio de "reciente" que `/api/series/[id]/jobs/changes` (5 min): un lote/acción que acaba
 * de terminar se sigue viendo un rato antes de desaparecer del indicador.
 */
const RECENT_MS = 5 * 60_000;

const STATUS_LABEL: Record<JobStatus, string> = {
  queued: "en cola",
  submitting: "enviando",
  running: "generando",
  persisting: "guardando",
  done: "hecho",
  failed: "fallido",
  canceled: "cancelado",
};

/** Fuerza un re-render cada segundo mientras `active` sea true, para que el tiempo transcurrido se vea en vivo. */
function useLiveTick(active: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
}

function elapsedLabel(job: Job): string {
  const secs = isActiveJobStatus(job.status)
    ? Math.max(0, Math.round((Date.now() - new Date(job.created_at).getTime()) / 1000))
    : (jobDurationSecs(job) ?? 0);
  return fmtSecs(secs);
}

function JobRow({ job }: { job: Job }) {
  const failed = job.status === "failed" || job.status === "canceled";
  return (
    <div className="flex items-start gap-2 py-1 text-[12px]">
      {isActiveJobStatus(job.status) ? (
        <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-muted-foreground" />
      ) : failed ? (
        <TriangleAlert className="mt-0.5 size-3 shrink-0 text-destructive" />
      ) : (
        <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary/70" />
      )}
      <div className="min-w-0 flex-1">
        <span className={cn("text-muted-foreground", failed && "text-destructive")}>{job.label ?? job.id}</span>
        <span className="ml-1.5 text-[10.5px] text-muted-foreground/70">
          {STATUS_LABEL[job.status]} · {elapsedLabel(job)}
        </span>
        {failed && job.error && <div className="mt-0.5 text-[11px] text-destructive/80">{job.error}</div>}
      </div>
      {job.cost_real_usd != null && <span className="shrink-0 text-[10.5px] text-muted-foreground/70">${job.cost_real_usd.toFixed(3)}</span>}
    </div>
  );
}

function BatchCard({ batch, jobs, onCancel, canceling }: { batch: JobBatch; jobs: Job[]; onCancel: (b: JobBatch) => void; canceling: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const jobsInBatch = jobs.filter((j) => j.batch_id === batch.id);
  const generating = jobsInBatch.filter((j) => j.status === "submitting" || j.status === "running" || j.status === "persisting").length;
  const queued = jobsInBatch.filter((j) => j.status === "queued").length;
  const summary =
    `${batch.done_jobs} de ${batch.total_jobs} clips` +
    (generating ? ` · ${generating} generando` : "") +
    (queued ? ` · ${queued} en cola` : "") +
    (batch.failed_jobs ? ` · ${batch.failed_jobs} fallido${batch.failed_jobs > 1 ? "s" : ""}` : "");

  return (
    <div className={cn("rounded-lg border px-2.5 py-1.5", batch.failed_jobs > 0 ? "border-destructive/40 bg-destructive/5" : "border-border/50 bg-muted/20")}>
      <div className="flex items-center gap-1.5">
        <button onClick={() => setExpanded((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
          {batch.status === "active" ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : batch.failed_jobs > 0 ? <TriangleAlert className="size-3.5 shrink-0 text-destructive" /> : <span className="size-1.5 shrink-0 rounded-full bg-primary/70" />}
          <span className="truncate text-[12.5px] font-medium">{batch.label}</span>
        </button>
        {batch.status === "active" && (
          <button
            onClick={() => onCancel(batch)}
            disabled={canceling}
            className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground transition hover:border-destructive/50 hover:text-destructive disabled:opacity-50"
          >
            {canceling ? "Cancelando…" : "Cancelar lote"}
          </button>
        )}
      </div>
      <div className="mt-0.5 flex items-center justify-between pl-[18px] text-[11px] text-muted-foreground">
        <span>{summary}</span>
        <span>
          ${batch.cost_real_usd.toFixed(2)} gastado · {usd(batch.cost_estimated_usd)} estimado
        </span>
      </div>
      {expanded && jobsInBatch.length > 0 && <div className="mt-1 border-t border-border/40 pl-[18px] pt-1">{jobsInBatch.map((j) => <JobRow key={j.id} job={j} />)}</div>}
    </div>
  );
}

export function ProductionQueuePanel() {
  const seriesId = useStudio((s) => s.seriesId);
  const allJobs = useStudio((s) => s.jobs);
  const allBatches = useStudio((s) => s.batches);
  const askConfirm = useStudio((s) => s.askConfirm);
  const applyJobsDelta = useStudio((s) => s.applyJobsDelta);

  const [open, setOpen] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useLiveTick(open);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      // No cerrar si el clic cae en el modal de confirmación (`askConfirm`), que vive fuera de
      // `rootRef`: si no, cancelar un lote cerraría el panel a mitad de la confirmación.
      if (useStudio.getState().confirmState) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const now = Date.now();
  const directJobs = allJobs.filter((j) => !j.batch_id);
  const activeDirect = directJobs.filter((j) => isActiveJobStatus(j.status));
  const recentDirect = directJobs.filter((j) => !isActiveJobStatus(j.status) && now - new Date(j.updated_at).getTime() < RECENT_MS);
  const directToShow = [...activeDirect, ...recentDirect].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

  const activeBatches = allBatches.filter((b) => b.status === "active");
  const recentBatches = allBatches.filter((b) => b.status !== "active" && now - new Date(b.updated_at).getTime() < RECENT_MS);
  const batchesToShow = [...activeBatches, ...recentBatches];

  if (batchesToShow.length === 0 && directToShow.length === 0) return null;

  const totalCount = batchesToShow.reduce((a, b) => a + b.total_jobs, 0) + directToShow.length;
  const doneCount =
    batchesToShow.reduce((a, b) => a + b.done_jobs + b.failed_jobs, 0) + directToShow.filter((j) => !isActiveJobStatus(j.status)).length;
  const anyActive = activeBatches.length > 0 || activeDirect.length > 0;
  const anyFailed = batchesToShow.some((b) => b.failed_jobs > 0) || directToShow.some((j) => j.status === "failed" || j.status === "canceled");

  async function handleCancel(batch: JobBatch) {
    const ok = await askConfirm({
      title: "Cancelar lote",
      message: `¿Cancelar "${batch.label}"? Lo que ya se haya enviado al proveedor terminará y se guardará; solo se cancela lo que aún no ha empezado.`,
      confirmLabel: "Cancelar lote",
    });
    if (!ok) return;
    setCancelingId(batch.id);
    setError(null);
    try {
      const res = await fetch(`/api/series/${seriesId}/jobs/batches/${batch.id}/cancel`, { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      const { batch: updated } = (await res.json()) as { batch: JobBatch };
      applyJobsDelta([], [updated]);
    } catch {
      setError("No se pudo cancelar el lote.");
    } finally {
      setCancelingId(null);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-xs text-muted-foreground transition hover:bg-card hover:text-foreground"
      >
        <span className={cn("size-1.5 rounded-full", anyActive ? "animate-pulse bg-primary" : anyFailed ? "bg-destructive" : "bg-muted-foreground/50")} />
        Producción: <b className="text-foreground">{doneCount}/{totalCount}</b>
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[380px] max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-background p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-semibold text-foreground">Producción</span>
            <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          </div>

          {error && <div className="mb-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-[11px] text-destructive">{error}</div>}

          <div className="space-y-2">
            {batchesToShow.map((b) => (
              <BatchCard key={b.id} batch={b} jobs={allJobs} onCancel={handleCancel} canceling={cancelingId === b.id} />
            ))}
            {directToShow.map((j) => (
              <div key={j.id} className="rounded-lg border border-border/50 bg-muted/20 px-2.5 py-1">
                <JobRow job={j} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
