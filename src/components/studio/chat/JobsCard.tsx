"use client";
import { useEffect, useState, type ButtonHTMLAttributes } from "react";
import { Check, ChevronDown, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatUsd, jobStatusLabel } from "@/lib/ui-copy";
import { isActiveJobStatus, type Job, type JobKind } from "@/lib/types";
import type { JobsPart } from "@/lib/store";
import { humanizeLabel } from "./labels";

/**
 * Tarjeta de seguimiento de los trabajos que acaba de lanzar el paso anterior. A diferencia de
 * `StepGroup` (foto fija del resultado de la tool), esta se actualiza sola: lee `jobs`/`batches`
 * del store, que el polling global (`useJobsPolling`, cada ~2-20s) mantiene al día. Por eso
 * sobrevive a recargar la página igual en vivo que restaurada del historial (ver `jobs-marker.ts`).
 * En Sencillo: etiquetas en castellano llano, sin ids, sin errores crudos ni costes por trabajo.
 */
const KIND_LABEL: Record<JobKind, string> = {
  image: "Imagen",
  video: "Clip",
  audio: "Audio",
  merge: "Montaje",
  music: "Música",
  sfx: "Sonido",
  narration: "Narración",
};

/**
 * Historial: el polling del estudio solo trae los trabajos activos o recientes, así que las tarjetas
 * de turnos antiguos se quedarían vacías al recargar. Para esas, una sola lectura (GET /api/jobs,
 * solo lectura) por serie, compartida por todas las tarjetas. Lo vivo del store siempre manda.
 */
const historyCache = new Map<string, Promise<Job[]>>();
function loadHistory(seriesId: string): Promise<Job[]> {
  let p = historyCache.get(seriesId);
  if (!p) {
    p = fetch(`/api/jobs?seriesId=${encodeURIComponent(seriesId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ jobs?: Job[] }>) : { jobs: [] }))
      .then((d) => d.jobs ?? [])
      .catch(() => {
        historyCache.delete(seriesId);
        return [];
      });
    historyCache.set(seriesId, p);
  }
  return p;
}

function useHistoryJobs(part: JobsPart, needed: boolean): Job[] {
  const seriesId = useStudio((s) => s.seriesId);
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => {
    if (!needed || !seriesId) return;
    let alive = true;
    const ids = new Set(part.job_ids);
    void loadHistory(seriesId).then((all) => {
      if (alive) setJobs(all.filter((j) => ids.has(j.id) || (!!part.batch_id && j.batch_id === part.batch_id)));
    });
    return () => {
      alive = false;
    };
  }, [needed, seriesId, part.job_ids, part.batch_id]);
  return jobs;
}

/** Cabecera de la tarjeta: botón si se puede desplegar; si no, una fila normal. */
function Header({ expandable, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { expandable: boolean }) {
  if (expandable) return <button type="button" {...props}>{children}</button>;
  return (
    <div className={props.className} aria-label={props["aria-label"]} role="status">
      {children}
    </div>
  );
}

const isFailed = (j: Job) => j.status === "failed" || j.status === "canceled";

function JobIcon({ status }: { status: Job["status"] }) {
  if (status === "done") return <Check className="size-3.5 text-success" />;
  if (status === "failed" || status === "canceled") return <TriangleAlert className="size-3.5 text-danger" />;
  return <Loader2 className="size-3.5 animate-spin text-primary" />;
}

function JobRow({ job, advanced }: { job: Job; advanced: boolean }) {
  const label = job.label ? (advanced ? job.label : humanizeLabel(job.label)) : advanced ? job.id : KIND_LABEL[job.kind] ?? "Trabajo";
  const failed = isFailed(job);
  return (
    <li className="flex items-start gap-2 py-1 text-xs leading-5">
      <span className="mt-[3px] shrink-0">
        <JobIcon status={job.status} />
      </span>
      <div className="min-w-0 flex-1">
        <span className={cn("break-words", failed ? "text-danger" : "text-muted-foreground")}>{label}</span>
        {!advanced && failed && <span className="text-muted-foreground"> · {job.status === "canceled" ? "Cancelado" : "Ha fallado"}</span>}
        {advanced && failed && job.error && <div className="mt-0.5 break-words text-[11px] leading-snug text-danger/80">{job.error}</div>}
      </div>
      {advanced && (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">
          {job.status === "done" && job.cost_real_usd != null ? formatUsd(job.cost_real_usd) : jobStatusLabel(job.status)}
        </span>
      )}
    </li>
  );
}

export function JobsCard({ part }: { part: JobsPart }) {
  const advanced = useAdvanced();
  const [expanded, setExpanded] = useState(false);
  const allJobs = useStudio((s) => s.jobs);
  const allBatches = useStudio((s) => s.batches);

  const idSet = new Set(part.job_ids);
  const live = allJobs.filter((j) => idSet.has(j.id) || (part.batch_id && j.batch_id === part.batch_id));
  const batch = part.batch_id ? allBatches.find((b) => b.id === part.batch_id) : undefined;
  const history = useHistoryJobs(part, live.length === 0 && !batch);
  const jobs = [...(live.length ? live : history)].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));

  // Mientras el polling no haya traído todavía estos trabajos (recién lanzados), no hay nada que pintar:
  // el paso de la tool ya dice que se han puesto en marcha.
  if (jobs.length === 0 && !batch) return null;

  const failed = batch && jobs.length === 0 ? batch.failed_jobs : jobs.filter(isFailed).length;
  const done = batch && jobs.length === 0 ? batch.done_jobs : jobs.filter((j) => j.status === "done").length;
  const active = jobs.filter((j) => isActiveJobStatus(j.status)).length;
  const total = Math.max(jobs.length, batch?.total_jobs ?? 0);
  const allTerminal = jobs.length > 0 ? active === 0 : batch ? done + failed >= batch.total_jobs : true;
  const pct = total ? Math.round(((done + failed) / total) * 100) : 0;
  const cost = batch ? batch.cost_real_usd : jobs.reduce((s, j) => s + (j.cost_real_usd ?? 0), 0);

  // Muestras de voz terminadas: reproductor siempre visible en la tarjeta, sin depender de que el
  // Director escriba el enlace `[Voz de …](url)` en su texto (a veces salta directo a las opciones).
  const audioDone = jobs.filter((j) => j.kind === "audio" && j.status === "done" && !!j.result_url && /^https?:\/\//i.test(j.result_url));
  // Portada terminada: igual que las voces, la vista previa sale en la tarjeta aunque el Director
  // salte directo a «¿qué te parece?» sin escribir `![…](url)`.
  const coverDone = jobs.filter(
    (j) => j.kind === "image" && j.target?.entity === "cover" && j.status === "done" && !!j.result_url && /^https?:\/\//i.test(j.result_url),
  );

  const single = total === 1 ? jobs[0] : undefined;
  const title = batch
    ? advanced
      ? batch.label
      : humanizeLabel(batch.label)
    : single
      ? single.label
        ? advanced
          ? single.label
          : humanizeLabel(single.label)
        : KIND_LABEL[single.kind] ?? "Trabajo"
      : `${total} trabajos`;
  const state = !allTerminal
    ? `${done} de ${total} listos`
    : failed === 0
      ? total === 1
        ? "Listo"
        : `${total} listos`
      : failed === total
        ? "Ha fallado"
        : `${done} de ${total} listos`;

  // Un solo trabajo en Sencillo: la cabecera ya lo dice todo, no hay detalle que desplegar.
  const expandable = advanced || total > 1;

  return (
    <div className={cn("overflow-hidden rounded-lg border bg-card/40", failed > 0 && allTerminal ? "border-danger/30" : "border-border/70")}>
      <Header
        expandable={expandable}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs transition-colors enabled:hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-expanded={expandable ? expanded : undefined}
        aria-label={`${title}: ${state}.${expandable ? ` ${expanded ? "Ocultar" : "Ver"} el detalle` : ""}`}
      >
        <span className="shrink-0">
          {!allTerminal ? (
            <Loader2 className="size-3.5 animate-spin text-primary" />
          ) : failed > 0 ? (
            <TriangleAlert className="size-3.5 text-danger" />
          ) : (
            <Check className="size-3.5 text-success" />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title}</span>
        <span className={cn("shrink-0 tabular-nums", failed > 0 && allTerminal ? "text-danger" : "text-muted-foreground")}>
          {state}
          {failed > 0 && failed < total ? ` · ${failed} ${failed === 1 ? "ha fallado" : "han fallado"}` : ""}
        </span>
        {expandable && <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />}
      </Header>
      {!allTerminal && (
        <div className="mx-2.5 mb-2 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${Math.max(pct, 4)}%` }} />
        </div>
      )}
      {expandable && expanded && (
        <div className="border-t border-border/60 px-2.5 pb-1.5 pt-1">
          {jobs.length > 0 ? (
            <ul>{jobs.map((j) => <JobRow key={j.id} job={j} advanced={advanced} />)}</ul>
          ) : (
            <p className="py-1 text-xs text-muted-foreground">Cargando el detalle…</p>
          )}
          {advanced && cost > 0 && (
            <div className="mt-1 flex justify-between border-t border-border/60 pt-1.5 text-[11px] text-muted-foreground">
              <span>Coste real</span>
              <span className="tabular-nums">{formatUsd(cost)}</span>
            </div>
          )}
        </div>
      )}
      {audioDone.length > 0 && (
        <div className="space-y-2 border-t border-border/60 px-2.5 py-2">
          {audioDone.map((j) => (
            <div key={j.id} className="min-w-0">
              <div className="mb-1 truncate text-xs text-muted-foreground">{j.label ? (advanced ? j.label : humanizeLabel(j.label)) : "Audio"}</div>
              <audio controls preload="metadata" src={j.result_url!} className="h-9 w-full" />
            </div>
          ))}
        </div>
      )}
      {coverDone.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-border/60 p-2.5">
          {coverDone.map((j) => (
            <a
              key={j.id}
              href={j.result_url!}
              target="_blank"
              rel="noreferrer"
              title="Abrir la portada en grande"
              className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen remota del CDN */}
              <img src={j.result_url!} alt={j.label ?? "Portada"} loading="lazy" className="max-h-80 w-auto max-w-full rounded-md border border-border object-contain" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
