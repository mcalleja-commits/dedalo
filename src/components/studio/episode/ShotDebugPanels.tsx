"use client";
/** Avanzado · Continuidad (fotogramas, comprobación con el anterior, revisión de toma) y Envío (payloads). */
import { Link2 } from "lucide-react";
import { formatUsd } from "@/lib/ui-copy";
import { Badge } from "@/components/ui/primitives";
import type { Job, Shot } from "@/lib/types";
import { ShotContinuityPanel } from "../ShotContinuityPanel";
import { overline, PayloadBlock, type PreviewPayloadResult } from "./shot-parts";

function Frame({ url, label, title }: { url: string; label: string; title?: string }) {
  // En una pestaña nueva: la imagen ampliada del estudio queda por debajo de este panel.
  return (
    <a href={url} target="_blank" rel="noreferrer" title={title ?? label} className="group flex flex-col items-center gap-1.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
      <img src={url} alt={label} className="aspect-[9/16] w-20 rounded-lg border border-border object-cover transition group-hover:border-primary/50" />
      <span className="text-xs text-muted-foreground">{label}</span>
    </a>
  );
}

export function ShotContinuityTab({ shot, prevShot, transition }: { shot: Shot; prevShot: Shot | null; transition: "continue" | "cut" }) {
  const cc = shot.continuity_check;
  const hasAny = shot.start_frame_url || shot.last_frame_url || transition === "continue" || cc || shot.continuity_states?.length || shot.take_reviews?.length || shot.clip_cut_check;
  if (!hasAny) return <p className="text-sm text-muted-foreground">Sin datos de continuidad todavía: aparecen al generar el clip.</p>;
  return (
    <div className="space-y-6">
      {/* Fotograma inicial / final + encadenado con el anterior */}
      <section className="space-y-3">
        <span className={overline}>Fotogramas</span>
        <div className="flex items-center gap-4">
          {shot.start_frame_url && <Frame url={shot.start_frame_url} label="Inicial" />}
          {transition === "continue" ? (
            <Badge tone="info" title="Empieza en el último fotograma del plano anterior">
              <Link2 /> Encadenado con el anterior
            </Badge>
          ) : (
            <Badge>Corte de cámara</Badge>
          )}
          {shot.last_frame_url && <Frame url={shot.last_frame_url} label="Último" title="Último fotograma del clip generado (el inicio del siguiente si encadena)" />}
        </div>
      </section>

      {/* Comprobación de continuidad con el último fotograma REAL del anterior (bloquea si el guion lo contradice) */}
      {cc && (
        <section className="space-y-2 border-t border-border pt-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className={overline}>Comprobación con el clip anterior</span>
            <span className="text-xs text-muted-foreground">
              {prevShot?.last_frame_url && cc.frame_url !== prevShot.last_frame_url ? "De un fotograma anterior: se repetirá al generar" : "Con su último fotograma real"}
              {cc.cost_usd != null ? ` · ${formatUsd(cc.cost_usd)}` : ""}
            </span>
          </div>
          <p className="text-muted-foreground">
            Se ve: <span className="text-foreground">{cc.observed_state}</span>
          </p>
          {cc.conflicts.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-danger">
              {cc.conflicts.map((c, k) => (
                <li key={k}>{c}</li>
              ))}
              {cc.ignored && <li className="text-warning">Ignoradas: se genera igualmente.</li>}
            </ul>
          ) : (
            <p className="text-success">Sin contradicciones.</p>
          )}
        </section>
      )}

      <ShotContinuityPanel shot={shot} />
    </div>
  );
}

export function ShotSendTab({
  shot,
  preview,
  previewLoading,
  fetchPreview,
  lastDebugJob,
}: {
  shot: Shot;
  preview: PreviewPayloadResult | null;
  previewLoading: boolean;
  fetchPreview: () => void;
  lastDebugJob: Job | null;
}) {
  return (
    <div className="space-y-6">
      {shot.start_frame_url && (
        <section className="space-y-1.5">
          <span className={overline}>Fotograma generado</span>
          <a href={shot.start_frame_url} target="_blank" rel="noreferrer" className="block break-all font-mono text-xs text-primary underline decoration-dotted hover:opacity-80">
            {shot.start_frame_url}
          </a>
        </section>
      )}
      {/* (i) Lo que se enviaría AHORA con los ajustes locales (mismo camino que el envío, nunca cobra);
          (ii) el cuerpo del último envío real (`Job.request_debug.vulcano_request`). */}
      <PayloadBlock
        title="Se enviaría ahora (vista previa, nunca se cobra)"
        request={preview?.request ?? null}
        empty={
          !preview ? (
            <button type="button" onClick={fetchPreview} className="text-primary hover:underline">
              {previewLoading ? "Calculando…" : "Calcular"}
            </button>
          ) : preview.transport === "legacy" ? (
            "Este modelo va por el flujo antiguo: su cuerpo exacto se ve en «Último envío» al generar."
          ) : (
            "Este modelo no va por Vulcano (conexión directa)."
          )
        }
        note={preview?.blockers.length ? "Con los bloqueos de arriba no se enviaría." : null}
      />
      <PayloadBlock
        title="Último envío"
        request={(lastDebugJob?.request_debug?.vulcano_request as PreviewPayloadResult["request"]) ?? null}
        empty={lastDebugJob ? "El último envío es anterior a este registro: no guardó el cuerpo exacto. Se guardará en el próximo." : "Todavía no se ha enviado este plano."}
        note={null}
      />
    </div>
  );
}
