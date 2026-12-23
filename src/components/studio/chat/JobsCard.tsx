"use client";
import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { isActiveJobStatus, type Job } from "@/lib/types";
import type { JobsPart } from "@/lib/store";

/**
 * Tarjeta de seguimiento de los jobs que acaba de encolar el paso anterior. A diferencia de
 * `StepGroup` (foto fija del resultado de la tool), esta se actualiza sola: lee `jobs`/`batches`
 * del store, que el polling global (`useJobsPolling`, cada ~2-20s) mantiene al día. Por eso
 * sobrevive a recargar la página igual en vivo que restaurada del historial (ver `jobs-marker.ts`).
 */
function JobIcon({ status }: { status: Job["status"] }) {
  if (status === "done") return <Check className="size-3.5 text-primary" />;
  if (status === "failed" || status === "canceled") return <TriangleAlert className="size-3.5 text-destructive" />;
  return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />;
}

function JobRow({ job }: { job: Job }) {
  return (
    <div className="flex items-start gap-2 py-1 text-[12.5px]">
      <span className="mt-0.5 shrink-0">
        <JobIcon status={job.status} />
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn("text-muted-foreground", (job.status === "failed" || job.status === "canceled") && "text-destructive")}>
          {job.label ?? job.id}
        </span>
        {job.status === "failed" && job.error && <div className="mt-0.5 text-[11px] text-destructive/80">{job.error}</div>}
      </div>
      {job.status === "done" && job.cost_real_usd != null && (
        <span className="shrink-0 text-[10.5px] text-muted-foreground/70">${job.cost_real_usd.toFixed(3)}</span>
      )}
    </div>
  );
}

export function JobsCard({ part }: { part: JobsPart }) {
  const [expanded, setExpanded] = useState(false);
  const allJobs = useStudio((s) => s.jobs);
  const allBatches = useStudio((s) => s.batches);

  const idSet = new Set(part.job_ids);
  const jobs = allJobs.filter((j) => idSet.has(j.id) || (part.batch_id && j.batch_id === part.batch_id));
  const batch = part.batch_id ? allBatches.find((b) => b.id === part.batch_id) : undefined;

  // Mientras el polling no haya traído todavía estos jobs (recién encolados), no hay nada que pintar:
  // el `step` de la tool ya muestra el mensaje de "encolado".
  if (jobs.length === 0 && !batch) return null;

  const done = jobs.filter((j) => j.status === "done").length;
  const failed = jobs.filter((j) => j.status === "failed" || j.status === "canceled").length;
  const active = jobs.filter((j) => isActiveJobStatus(j.status)).length;
  const total = jobs.length || batch?.total_jobs || 0;
  const allTerminal = active === 0;
  const hasError = failed > 0;
  // Muestras de voz terminadas: reproductor siempre visible en la tarjeta, sin depender de que el
  // Director escriba el enlace `[Voz de …](url)` en su texto (a veces salta directo a las opciones).
  const audioDone = jobs.filter((j) => j.kind === "audio" && j.status === "done" && !!j.result_url && /^https?:\/\//i.test(j.result_url));
  // Portada terminada: igual que las voces, la vista previa sale en la tarjeta aunque el Director
  // salte directo a «¿qué te parece?» sin escribir `![…](url)`.
  const coverDone = jobs.filter(
    (j) => j.kind === "image" && j.target?.entity === "cover" && j.status === "done" && !!j.result_url && /^https?:\/\//i.test(j.result_url),
  );

  const summary = batch
    ? `${batch.label}: ${batch.done_jobs} de ${batch.total_jobs}${batch.failed_jobs ? ` · ${batch.failed_jobs} fallido(s)` : ""}`
    : `${done} de ${total} hecho(s)${failed ? ` · ${failed} fallido(s)` : ""}${active ? ` · ${active} en marcha` : ""}`;

  return (
    <div className={cn("my-1 rounded-lg border px-2.5", hasError ? "border-destructive/40 bg-destructive/5" : "border-border/50 bg-muted/20")}>
      <button
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-1.5 py-1.5 text-left text-[12px] text-muted-foreground hover:text-foreground"
        aria-expanded={expanded}
      >
        {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {allTerminal ? (
          hasError ? <TriangleAlert className="size-3.5 text-destructive" /> : <Check className="size-3.5 text-primary" />
        ) : (
          <Loader2 className="size-3.5 animate-spin" />
        )}
        <span>{summary}</span>
      </button>
      {expanded && jobs.length > 0 && <div className="pb-1">{jobs.map((j) => <JobRow key={j.id} job={j} />)}</div>}
      {audioDone.length > 0 && (
        <div className="space-y-1.5 pb-2">
          {audioDone.map((j) => (
            <div key={j.id} className="flex flex-wrap items-center gap-2">
              <audio controls preload="metadata" src={j.result_url!} className="h-9 max-w-full" />
              <a href={j.result_url!} target="_blank" rel="noreferrer" className="text-[11px] text-primary underline underline-offset-2 hover:opacity-80">
                {j.label ?? "Audio"} · abrir
              </a>
            </div>
          ))}
        </div>
      )}
      {coverDone.length > 0 && (
        <div className="flex flex-wrap gap-2 pb-2">
          {coverDone.map((j) => (
            <a key={j.id} href={j.result_url!} target="_blank" rel="noreferrer" title="Abrir la portada en grande" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen remota del CDN */}
              <img src={j.result_url!} alt={j.label ?? "Portada"} loading="lazy" className="max-h-80 w-auto rounded-md border border-border/60 object-contain" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
