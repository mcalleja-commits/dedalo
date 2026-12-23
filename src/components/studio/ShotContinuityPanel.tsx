"use client";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type { Shot } from "@/lib/types";

interface ShotContinuityPanelProps {
  shot: Shot;
}

/**
 * Panel pequeño y localizado que muestra:
 * - Los continuity_states del plano (estados iniciales).
 * - La última TakeReview (si existe): veredicto, número de toma, hallazgos con su segundo y diagnóstico.
 */
export function ShotContinuityPanel({ shot }: ShotContinuityPanelProps) {
  const { continuity_states, take_reviews, clip_cut_check } = shot;
  const lastReview = take_reviews?.length ? take_reviews[take_reviews.length - 1] : null;
  // Cortes escondidos del clip ACTUAL (la comprobación de un clip anterior no cuenta).
  const cuts = clip_cut_check && clip_cut_check.clip_url === shot.clip_video_url ? clip_cut_check.cuts_at : [];

  // Si no hay ni estados ni revisión ni cortes, no mostramos nada.
  if (!continuity_states?.length && !lastReview && cuts.length === 0) return null;

  return (
    <div className="space-y-2 border-t border-border/40 pt-2 text-[10px]">
      {cuts.length > 0 && (
        <div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-amber-300">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <div>
            <div className="font-semibold">
              Posible corte escondido a los {cuts.map((c) => `${c.toFixed(1)} s`).join(", ")}
            </div>
            <div className="text-muted-foreground">
              La imagen salta de golpe en un solo fotograma: el modelo pudo cortar y recomponer la escena. Revísalo; si es un corte, recorta el clip en el montaje o rehazlo.
            </div>
          </div>
        </div>
      )}
      {/* Estados de continuidad */}
      {continuity_states && continuity_states.length > 0 && (
        <div className="rounded-md border border-border/60 bg-card/40 p-2">
          <div className="mb-1 font-semibold text-foreground/80">Estados de continuidad</div>
          <div className="space-y-0.5 text-muted-foreground">
            {continuity_states.map((s, i) => (
              <div key={i} className="flex gap-1.5">
                <span className="shrink-0 font-mono text-primary">@{s.ref}:</span>
                <span>{s.state}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Última TakeReview */}
      {lastReview && (
        <div className={`rounded-md border p-2 ${
          lastReview.verdict === "ok" ? "border-emerald-500/40 bg-emerald-500/5"
          : lastReview.verdict === "retake" ? "border-red-500/40 bg-red-500/5"
          : "border-amber-500/40 bg-amber-500/5"
        }`}>
          <div className="mb-1 flex items-center gap-2">
            {lastReview.verdict === "ok" && <CheckCircle2 className="size-3.5 text-emerald-400" />}
            {lastReview.verdict === "retake" && <XCircle className="size-3.5 text-red-400" />}
            {lastReview.verdict === "accept_with_notes" && <AlertTriangle className="size-3.5 text-amber-400" />}
            <span className="font-semibold text-foreground/80">
              Revisión de toma {lastReview.attempt} de 3
            </span>
          </div>
          <div className="mb-1 text-muted-foreground">
            Veredicto: <span className={
              lastReview.verdict === "ok" ? "text-emerald-400"
              : lastReview.verdict === "retake" ? "text-red-400"
              : "text-amber-400"
            }>
              {lastReview.verdict === "ok" ? "aprobada" : lastReview.verdict === "retake" ? "rechazada" : "aceptable con advertencias"}
            </span>
          </div>

          {lastReview.findings && lastReview.findings.length > 0 && (
            <div className="mt-1.5 space-y-1">
              <div className="font-semibold text-foreground/80">Hallazgos:</div>
              {lastReview.findings.map((f, i) => (
                <div key={i} className={`flex items-start gap-1.5 rounded px-1.5 py-1 ${
                  f.severity === "blocker" ? "bg-red-500/10 text-red-300" : "bg-amber-500/10 text-amber-300"
                }`}>
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                  <div className="flex-1">
                    <div>{f.message}</div>
                    {f.at_seconds != null && <div className="text-[9px] text-muted-foreground">a los {f.at_seconds.toFixed(1)} s</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {lastReview.diagnosis && (
            <div className="mt-1.5 rounded border border-red-500/40 bg-red-500/10 p-1.5 text-red-300">
              <div className="mb-0.5 font-semibold">Diagnóstico (3.º intento fallido):</div>
              <div className="text-[9px]">{lastReview.diagnosis}</div>
            </div>
          )}

          <div className="mt-1.5 text-[9px] text-muted-foreground">
            Revisado el {new Date(lastReview.checked_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
            {lastReview.cost_usd != null && ` · ${lastReview.cost_usd.toFixed(3)} $`}
          </div>
        </div>
      )}
    </div>
  );
}
