"use client";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { formatUsd } from "@/lib/ui-copy";
import { Badge, type Tone } from "@/components/ui/primitives";
import type { Shot, TakeReview } from "@/lib/types";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

const VERDICT: Record<TakeReview["verdict"], { label: string; tone: Tone; icon: React.ReactNode }> = {
  ok: { label: "Aprobada", tone: "success", icon: <CheckCircle2 /> },
  retake: { label: "Rechazada", tone: "danger", icon: <XCircle /> },
  accept_with_notes: { label: "Aceptable con advertencias", tone: "warning", icon: <AlertTriangle /> },
};

/**
 * Continuidad y revisión del clip (Avanzado): cortes escondidos en el clip actual, los estados de
 * continuidad con los que empieza el plano y la última revisión de toma (veredicto, hallazgos con su
 * segundo y diagnóstico). No pinta nada si no hay ninguno.
 */
export function ShotContinuityPanel({ shot }: { shot: Shot }) {
  const { continuity_states, take_reviews, clip_cut_check } = shot;
  const lastReview = take_reviews?.length ? take_reviews[take_reviews.length - 1] : null;
  // Cortes escondidos del clip ACTUAL (la comprobación de un clip anterior no cuenta).
  const cuts = clip_cut_check && clip_cut_check.clip_url === shot.clip_video_url ? clip_cut_check.cuts_at : [];

  if (!continuity_states?.length && !lastReview && cuts.length === 0) return null;
  const v = lastReview ? VERDICT[lastReview.verdict] : null;

  return (
    <div className="space-y-5 border-t border-border pt-5 text-sm">
      {cuts.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0">
            <div className="font-medium">Posible corte escondido a los {cuts.map((c) => `${c.toFixed(1).replace(".", ",")} s`).join(", ")}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              La imagen salta de golpe en un solo fotograma: el modelo pudo cortar y recomponer la escena. Revísalo; si es un corte, recorta el clip en el montaje o rehazlo.
            </p>
          </div>
        </div>
      )}

      {continuity_states && continuity_states.length > 0 && (
        <section className="space-y-2">
          <span className={overline}>Estado al empezar</span>
          <dl className="space-y-1.5">
            {continuity_states.map((s, i) => (
              <div key={i} className="grid grid-cols-[120px_minmax(0,1fr)] gap-3">
                <dt className="truncate font-mono text-xs text-primary" title={`@${s.ref}`}>
                  @{s.ref}
                </dt>
                <dd className="text-muted-foreground">{s.state}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {lastReview && v && (
        <section className="space-y-3 rounded-lg border border-border bg-surface-2/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Revisión de la toma {lastReview.attempt} de 3</span>
            <Badge tone={v.tone}>
              {v.icon}
              {v.label}
            </Badge>
          </div>

          {lastReview.findings?.length > 0 && (
            <div className="space-y-1.5">
              {lastReview.findings.map((f, i) => (
                <div key={i} className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${f.severity === "blocker" ? "border-danger/30 bg-danger/10" : "border-warning/30 bg-warning/10"}`}>
                  <AlertTriangle className={`mt-0.5 size-3.5 shrink-0 ${f.severity === "blocker" ? "text-danger" : "text-warning"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="text-foreground">{f.message}</div>
                    {f.at_seconds != null && <div className="mt-0.5 tabular-nums text-muted-foreground">A los {f.at_seconds.toFixed(1).replace(".", ",")} s</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {lastReview.diagnosis && (
            <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs">
              <div className="font-medium text-foreground">Diagnóstico (3.º intento fallido)</div>
              <p className="mt-1 text-muted-foreground">{lastReview.diagnosis}</p>
            </div>
          )}

          <div className="text-xs tabular-nums text-muted-foreground">
            Revisado el {new Date(lastReview.checked_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
            {lastReview.cost_usd != null && ` · ${formatUsd(lastReview.cost_usd)}`}
          </div>
        </section>
      )}
    </div>
  );
}
