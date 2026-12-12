"use client";
import { useEffect } from "react";
import { useStudio } from "./store";

/**
 * Hook que vigila la cola de jobs del proyecto activo.
 * Mientras haya una serie activa, cada ~4s comprueba si hay jobs `pending`/`running`;
 * si los hay, dispara el tick y refresca el grafo para traer los assets generados.
 *
 * El intervalo se mantiene vivo mientras exista `seriesId` (no se auto-cancela al
 * quedarse sin jobs): así, un job encolado más tarde se recoge en el siguiente tick.
 *
 * Uso: móntalo en StudioClient.tsx con `useJobsPolling()`.
 */
export function useJobsPolling() {
  const seriesId = useStudio((s) => s.seriesId);
  const reloadGraph = useStudio((s) => s.reloadGraph);
  const setJobs = useStudio((s) => s.setJobs);

  useEffect(() => {
    if (!seriesId) return;
    let cancelled = false;
    let inFlight = false; // evita sondeos solapados (ticks/persistencias duplicados)
    let initialized = false; // el primer sondeo solo fija el estado base, sin disparar refresco
    const prevStatus = new Map<string, string>(); // id de job → último estado visto

    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const checkRes = await fetch(`/api/jobs?seriesId=${seriesId}`, { cache: "no-store" });
        if (!checkRes.ok) return;

        const { jobs } = (await checkRes.json()) as { jobs: import("@/lib/types").Job[] };
        if (cancelled) return;
        setJobs(jobs); // expone la cola al UI (overlays "Procesando…")

        // ¿Algún job pasó a terminal (done/failed) desde el último sondeo? Gracias al orden del tick
        // (persistir antes de marcar "done"), que un job esté "done" implica que su asset ya está escrito.
        let justFinished = false;
        for (const j of jobs) {
          const prev = prevStatus.get(j.id);
          if (initialized && prev && prev !== j.status && (j.status === "done" || j.status === "failed")) {
            justFinished = true;
          }
          prevStatus.set(j.id, j.status);
        }
        initialized = true;

        const hasActiveJobs = jobs.some((j) => j.status === "pending" || j.status === "running");

        if (hasActiveJobs) {
          // Envía seriesId en el body para que el tick procese solo este proyecto
          await fetch("/api/jobs/tick", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ seriesId }),
          });
          if (!cancelled) await reloadGraph();
        } else if (justFinished) {
          // La cola acaba de drenar: refresca para traer el asset recién generado (p. ej. el clip de vídeo)
          // sin que el usuario tenga que recargar la página.
          if (!cancelled) await reloadGraph();
        }
      } catch (error) {
        console.error("[useJobsPolling] Error:", error);
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const interval = setInterval(() => void poll(), 4000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [seriesId, reloadGraph, setJobs]);
}
