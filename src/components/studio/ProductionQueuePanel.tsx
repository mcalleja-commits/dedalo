"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ListChecks, Loader2, TriangleAlert, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds, formatUsd, jobStatusLabel } from "@/lib/ui-copy";
import { humanJobLabel } from "@/lib/journey";
import { isActiveJobStatus, type Job, type JobBatch, type JobStatus } from "@/lib/types";
import { jobDurationSecs } from "@/lib/jobTime";
import { IconButton, StatusDot } from "@/components/ui/primitives";

/**
 * Trabajos de producción (cabecera del estudio): lo que se está generando y lo que acaba de terminar,
 * visible desde cualquier sección. Lee `jobs`/`batches` del store, que mantiene al día
 * `useJobsPolling` — por eso se ve igual recién recargada la página que en vivo.
 *
 * Mismo criterio de «reciente» que `/api/series/[id]/jobs/changes` (5 min): un lote/acción que acaba
 * de terminar se sigue viendo un rato antes de desaparecer.
 *
 * Sencillo: nombres humanos (`humanJobLabel`), estado en palabras y coste total. Avanzado: además la
 * etiqueta original, el estado interno del motor, el coste de cada trabajo y el error tal cual.
 */
const RECENT_MS = 5 * 60_000;

/** Estado interno del motor (solo Avanzado). */
const ENGINE_STATUS: Record<JobStatus, string> = {
  queued: "en cola",
  submitting: "enviando",
  running: "generando",
  persisting: "guardando",
  done: "hecho",
  failed: "fallido",
  canceled: "cancelado",
};

/**
 * Reloj para la interfaz: cada segundo mientras `live` (panel abierto o algo en marcha), para ver el
 * tiempo transcurrido en vivo; cada 30 s en reposo, para que lo «reciente» caduque solo.
 */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), live ? 1000 : 30_000);
    return () => clearInterval(id);
  }, [live]);
  return now;
}

/**
 * Tiempo de PROCESO del trabajo: desde que empezó (`started_at`), nunca el tiempo en cola. En cola, o
 * activo sin haber empezado aún, no hay tiempo (null → no se muestra).
 */
function elapsedSecs(job: Job, now: number): number | null {
  if (job.status === "queued") return null;
  if (isActiveJobStatus(job.status)) {
    return job.started_at ? Math.max(0, Math.round((now - new Date(job.started_at).getTime()) / 1000)) : null;
  }
  return jobDurationSecs(job);
}

const isFailed = (s: JobStatus) => s === "failed" || s === "canceled";

function JobIcon({ status }: { status: JobStatus }) {
  if (isActiveJobStatus(status)) return <Loader2 className={cn("size-4 shrink-0 animate-spin", status === "queued" ? "text-muted-foreground" : "text-primary")} />;
  if (isFailed(status)) return <TriangleAlert className="size-4 shrink-0 text-danger" />;
  return <Check className="size-4 shrink-0 text-success" />;
}

/**
 * «Reintentar» de un trabajo fallido: no relanza nada por su cuenta (gastaría sin confirmar); deja
 * escrito en el chat del Director el mensaje para repetirlo, y él confirma el coste.
 */
function useRetryInChat(): (job: Job) => void {
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const setChatCollapsed = useStudio((s) => s.setChatCollapsed);
  return (job) => {
    setChatCollapsed(false);
    setComposerDraft(`Vuelve a intentar «${humanJobLabel(job.label, job.kind)}», que ha fallado.`);
  };
}

function JobRow({ job, advanced, now }: { job: Job; advanced: boolean; now: number }) {
  const failed = isFailed(job.status);
  const retry = useRetryInChat();
  return (
    <div className="flex items-start gap-2.5 py-1.5">
      <span className="mt-px">
        <JobIcon status={job.status} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("truncate text-sm", failed ? "text-danger" : "text-foreground")} title={job.label ?? undefined}>
          {advanced ? (job.label ?? job.id) : humanJobLabel(job.label, job.kind)}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
          <span>{advanced ? ENGINE_STATUS[job.status] : jobStatusLabel(job.status)}</span>
          {(() => {
            const secs = elapsedSecs(job, now);
            return secs == null ? null : (
              <>
                <span aria-hidden>·</span>
                <span>{formatSeconds(secs)}</span>
              </>
            );
          })()}
          {advanced && (
            <>
              <span aria-hidden>·</span>
              <span>{job.kind}</span>
            </>
          )}
        </div>
        {failed && job.error && advanced && <div className="mt-1 line-clamp-3 text-xs text-danger/80">{job.error}</div>}
      </div>
      {job.status === "failed" && (
        <button
          type="button"
          onClick={() => retry(job)}
          title="Te dejo el mensaje escrito en el chat del Director"
          className="h-7 shrink-0 rounded-md border border-border px-2.5 text-xs font-medium text-foreground/90 transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Reintentar
        </button>
      )}
      {advanced && job.cost_real_usd != null && <span className="shrink-0 pt-px text-xs tabular-nums text-muted-foreground">{formatUsd(job.cost_real_usd)}</span>}
    </div>
  );
}

function BatchCard({
  batch,
  jobs,
  onCancel,
  canceling,
  advanced,
  now,
}: {
  batch: JobBatch;
  jobs: Job[];
  onCancel: (b: JobBatch) => void;
  canceling: boolean;
  advanced: boolean;
  now: number;
}) {
  const [expanded, setExpanded] = useState(false);
  // En el orden del lote: del clip 1 al último, el primer corte, la música y los ambientes, y el render final
  // (el store los trae del más nuevo al más viejo).
  const jobsInBatch = jobs
    .filter((j) => j.batch_id === batch.id)
    .sort(
      (a, b) =>
        (a.order_index ?? Number.MAX_SAFE_INTEGER) - (b.order_index ?? Number.MAX_SAFE_INTEGER) ||
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  const active = batch.status === "active";
  const generating = jobsInBatch.filter((j) => j.status === "submitting" || j.status === "running" || j.status === "persisting").length;
  const queued = jobsInBatch.filter((j) => j.status === "queued").length;
  const finished = batch.done_jobs + batch.failed_jobs;
  const pct = batch.total_jobs > 0 ? Math.round((finished / batch.total_jobs) * 100) : 0;
  const parts = [
    `${batch.done_jobs} de ${batch.total_jobs} listos`,
    generating ? `${generating} generándose` : null,
    queued ? `${queued} en cola` : null,
    batch.failed_jobs ? `${batch.failed_jobs} ${batch.failed_jobs === 1 ? "ha fallado" : "han fallado"}` : null,
  ].filter(Boolean);

  return (
    <div className={cn("rounded-lg border px-3 py-2.5", batch.failed_jobs > 0 ? "border-danger/30 bg-danger/5" : "border-border bg-card/60")}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {active ? <Loader2 className="size-4 shrink-0 animate-spin text-primary" /> : <JobIcon status={batch.failed_jobs > 0 ? "failed" : "done"} />}
          <span className="truncate text-sm font-medium text-foreground">{advanced ? batch.label : humanJobLabel(batch.label)}</span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />
        </button>
        {active && (
          <button
            type="button"
            onClick={() => onCancel(batch)}
            disabled={canceling}
            className="h-7 shrink-0 rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground transition hover:border-danger/40 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {canceling ? "Deteniendo…" : "Detener"}
          </button>
        )}
      </div>

      <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full rounded-full transition-[width]", batch.failed_jobs > 0 ? "bg-danger" : active ? "bg-primary" : "bg-success")} style={{ width: `${pct}%` }} />
      </div>

      <div className="mt-1.5 flex items-start justify-between gap-3 text-xs tabular-nums text-muted-foreground">
        <span className="min-w-0">{parts.join(" · ")}</span>
        <span className="shrink-0" title={`Estimado: ${formatUsd(batch.cost_estimated_usd)}`}>
          {formatUsd(batch.cost_real_usd)}
          {active && <span className="text-muted-foreground/70"> de {formatUsd(batch.cost_estimated_usd)}</span>}
        </span>
      </div>

      {expanded && jobsInBatch.length > 0 && (
        <div className="mt-2 max-h-64 overflow-y-auto border-t border-border pt-1">
          {jobsInBatch.map((j) => (
            <JobRow key={j.id} job={j} advanced={advanced} now={now} />
          ))}
        </div>
      )}
    </div>
  );
}

export function ProductionQueuePanel() {
  const seriesId = useStudio((s) => s.seriesId);
  const allJobs = useStudio((s) => s.jobs);
  const allBatches = useStudio((s) => s.batches);
  const askConfirm = useStudio((s) => s.askConfirm);
  const applyJobsDelta = useStudio((s) => s.applyJobsDelta);
  const advanced = useAdvanced();

  const [open, setOpen] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Hay algo en marcha según el store (sin depender del reloj): decide si el reloj va cada segundo.
  const live = open || allJobs.some((j) => isActiveJobStatus(j.status)) || allBatches.some((b) => b.status === "active");
  const now = useNow(live);
  const directJobs = allJobs.filter((j) => !j.batch_id);
  const activeDirect = directJobs.filter((j) => isActiveJobStatus(j.status));
  const recentDirect = directJobs.filter((j) => !isActiveJobStatus(j.status) && now - new Date(j.updated_at).getTime() < RECENT_MS);
  const directToShow = [...activeDirect, ...recentDirect].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

  const activeBatches = allBatches.filter((b) => b.status === "active");
  const recentBatches = allBatches.filter((b) => b.status !== "active" && now - new Date(b.updated_at).getTime() < RECENT_MS);
  const batchesToShow = [...activeBatches, ...recentBatches];

  const totalCount = batchesToShow.reduce((a, b) => a + b.total_jobs, 0) + directToShow.length;
  const doneCount =
    batchesToShow.reduce((a, b) => a + b.done_jobs + b.failed_jobs, 0) + directToShow.filter((j) => !isActiveJobStatus(j.status)).length;
  const anyActive = activeBatches.length > 0 || activeDirect.length > 0;
  const failedCount =
    batchesToShow.reduce((a, b) => a + b.failed_jobs, 0) + directToShow.filter((j) => isFailed(j.status)).length;
  const empty = totalCount === 0;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      // No cerrar si el clic cae en el modal de confirmación (`askConfirm`), que vive fuera de
      // `rootRef`: si no, detener un lote cerraría el panel a mitad de la confirmación.
      if (useStudio.getState().confirmState) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !useStudio.getState().confirmState) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!seriesId) return null;

  async function handleCancel(batch: JobBatch) {
    const ok = await askConfirm({
      title: "¿Detener esta producción?",
      message: `«${humanJobLabel(batch.label)}»: lo que ya se está generando terminará y se guardará; solo se detiene lo que aún no ha empezado.`,
      confirmLabel: "Detener",
      tone: "danger",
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
      setError("No se ha podido detener. Inténtalo de nuevo en unos segundos.");
    } finally {
      setCancelingId(null);
    }
  }

  const triggerLabel = anyActive ? (
    <>
      <StatusDot tone="primary" pulse />
      <span>Generando</span>
      <span className="tabular-nums text-muted-foreground">
        {doneCount}/{totalCount}
      </span>
    </>
  ) : failedCount > 0 ? (
    <>
      <StatusDot tone="danger" />
      <span>{failedCount === 1 ? "1 ha fallado" : `${failedCount} han fallado`}</span>
    </>
  ) : !empty ? (
    <>
      <StatusDot tone="success" />
      <span>Terminado</span>
    </>
  ) : (
    <>
      <ListChecks className="size-4 text-muted-foreground" />
      <span>Trabajos</span>
    </>
  );

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open ? "border-border bg-accent text-foreground" : "border-border text-foreground/90 hover:bg-accent hover:text-foreground",
        )}
      >
        {triggerLabel}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Trabajos en marcha"
          className="absolute right-0 top-full z-50 mt-2 flex max-h-[min(70vh,560px)] w-[400px] flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-2xl animate-in fade-in slide-in-from-top-1 duration-150"
        >
          <div className="flex shrink-0 items-start gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-foreground">Trabajos</div>
              <p className="mt-0.5 text-xs text-muted-foreground">Lo que se está generando y lo que ha terminado en los últimos minutos.</p>
            </div>
            <IconButton label="Cerrar" size="sm" onClick={() => setOpen(false)}>
              <X />
            </IconButton>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {error && <div className="mb-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</div>}

            {empty ? (
              <div className="flex flex-col items-center px-4 py-8 text-center">
                <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                  <ListChecks className="size-5" />
                </div>
                <div className="text-sm font-semibold text-foreground">No hay nada en marcha</div>
                <p className="mt-1 max-w-[280px] text-xs text-muted-foreground">
                  Cuando el Director cree imágenes, clips o música, verás aquí cómo avanzan.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {batchesToShow.map((b) => (
                  <BatchCard key={b.id} batch={b} jobs={allJobs} onCancel={handleCancel} canceling={cancelingId === b.id} advanced={advanced} now={now} />
                ))}
                {directToShow.length > 0 && (
                  <div className="rounded-lg border border-border bg-card/60 px-3 py-1">
                    {directToShow.map((j) => (
                      <JobRow key={j.id} job={j} advanced={advanced} now={now} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
