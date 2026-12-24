"use client";
/**
 * Capacidades de los proveedores (modelos, duraciones, precios), cargadas UNA vez por sesión y
 * compartidas por la página del episodio y el editor del clip (antes cada plano hacía su propia petición).
 */
import { useEffect, useState } from "react";
import { estimateShotCost, type AllProviderCaps } from "@/lib/production";
import type { SeriesGraph, Shot } from "@/lib/types";
import { clipReady } from "./episode-utils";

let cache: AllProviderCaps | null = null;
let inflight: Promise<AllProviderCaps | null> | null = null;

function loadCaps(): Promise<AllProviderCaps | null> {
  if (cache) return Promise.resolve(cache);
  inflight ??= fetch("/api/providers/capabilities")
    .then((res) => res.json() as Promise<AllProviderCaps>)
    .then((c) => (cache = c))
    .catch((err) => {
      console.error("Error loading provider capabilities:", err);
      inflight = null;
      return null;
    });
  return inflight;
}

export function useProviderCaps(): AllProviderCaps | null {
  const [caps, setCaps] = useState<AllProviderCaps | null>(cache);
  useEffect(() => {
    if (cache) return;
    let alive = true;
    void loadCaps().then((c) => alive && setCaps(c));
    return () => {
      alive = false;
    };
  }, []);
  return caps;
}

export interface EpisodeCost {
  /** Lo que falta por generar (clips sin hacer o desfasados). */
  pending: number;
  /** Lo ya gastado en clips hechos. */
  spent: number;
  total: number;
  /** Clips cuyo modelo no tiene precio conocido. */
  unknown: number;
  pendingCount: number;
  rows: { shot: Shot; idx: number; done: boolean; cost: number | null; provider: string; model: string }[];
}

/** Coste del episodio con el mismo estimador que el servidor (`estimateShotCost`). */
export function episodeCost(shots: Shot[], graph: SeriesGraph, caps: AllProviderCaps | null): EpisodeCost {
  let pending = 0;
  let spent = 0;
  let unknown = 0;
  let pendingCount = 0;
  const rows = shots.map((shot, idx) => {
    const est = estimateShotCost(shot, graph, caps);
    const done = clipReady(shot);
    if (done) spent += est.cost_usd ?? 0;
    else {
      pendingCount++;
      if (est.cost_usd != null) pending += est.cost_usd;
      else unknown++;
    }
    return { shot, idx, done, cost: est.cost_usd ?? null, provider: est.effective.provider, model: est.effective.model || "" };
  });
  return { pending, spent, total: pending + spent, unknown, pendingCount, rows };
}
