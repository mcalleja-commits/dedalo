"use client";
import { useEffect, useRef } from "react";
import { useStudio } from "./store";
import { isActiveJobStatus } from "./types";
import type { Job, JobBatch } from "./types";

/**
 * Hook que sigue los jobs/lotes del proyecto activo vía `GET /api/series/[id]/jobs/changes`
 * (motor de jobs en el SERVIDOR: `src/lib/jobs/engine.ts`; el navegador ya NO dispara ningún tick).
 *
 * - Sondea cada ~2s mientras haya algo activo (jobs/lotes no terminales); baja a ~20s si no hay nada
 *   (red de seguridad por si algo cambió sin que lo contemos, p. ej. otra pestaña).
 * - Aplica los deltas al store (`applyJobsDelta`, upsert por id) sin recargar la serie entera.
 * - Si algún job pasó a terminal desde el último sondeo, refresca el grafo UNA vez (para traer el
 *   asset recién generado en shots/personajes/localizaciones/portada/nodo) — es el único punto
 *   donde se recarga toda la serie; para todo lo demás basta con los jobs/lotes ya actualizados.
 */
const ACTIVE_INTERVAL_MS = 2000;
const IDLE_INTERVAL_MS = 20000;

export function useJobsPolling() {
  const seriesId = useStudio((s) => s.seriesId);
  const reloadGraph = useStudio((s) => s.reloadGraph);
  const applyJobsDelta = useStudio((s) => s.applyJobsDelta);
  // Cada tool que encola jobs desde la UI sube este contador: se sondea YA (ritmo rápido) en vez de
  // esperar al siguiente sondeo de reposo.
  const jobsNudge = useStudio((s) => s.jobsNudge);
  const pollNowRef = useRef<(() => void) | null>(null);

  const sinceRef = useRef<string | null>(null);
  const prevStatusRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!seriesId) return;
    let cancelled = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    sinceRef.current = null;
    prevStatusRef.current = new Map();

    const poll = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      let nextInterval = IDLE_INTERVAL_MS;
      try {
        const qs = sinceRef.current ? `?since=${encodeURIComponent(sinceRef.current)}` : "";
        const res = await fetch(`/api/series/${seriesId}/jobs/changes${qs}`, { cache: "no-store" });
        if (!res.ok) return;
        const { jobs, batches, now } = (await res.json()) as { jobs: Job[]; batches: JobBatch[]; now: string };
        if (cancelled) return;

        let justFinished = false;
        const firstPoll = sinceRef.current === null;
        for (const j of jobs) {
          const prev = prevStatusRef.current.get(j.id);
          if (prev && prev !== j.status && !isActiveJobStatus(j.status)) justFinished = true;
          // Job nuevo que ya llega terminado: empezó y acabó entre dos sondeos (una demo de música tarda
          // ~9 s y en reposo se sondea cada 20 s). Sin esto su resultado no aparecía hasta recargar.
          if (!prev && !firstPoll && !isActiveJobStatus(j.status)) justFinished = true;
          prevStatusRef.current.set(j.id, j.status);
        }

        applyJobsDelta(jobs, batches);
        sinceRef.current = now;

        const hasActive = jobs.some((j) => isActiveJobStatus(j.status)) || batches.some((b) => b.status === "active");
        if (hasActive) nextInterval = ACTIVE_INTERVAL_MS;
        if (justFinished && !cancelled) await reloadGraph();
      } catch (error) {
        console.error("[useJobsPolling] Error:", error);
      } finally {
        inFlight = false;
        if (!cancelled) timer = setTimeout(() => void poll(), nextInterval);
      }
    };

    pollNowRef.current = () => {
      if (timer) clearTimeout(timer);
      void poll();
    };
    void poll();
    return () => {
      cancelled = true;
      pollNowRef.current = null;
      if (timer) clearTimeout(timer);
    };
  }, [seriesId, reloadGraph, applyJobsDelta]);

  useEffect(() => {
    if (jobsNudge) pollNowRef.current?.();
  }, [jobsNudge]);
}
