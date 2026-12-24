/**
 * Tipos compartidos del motor de jobs: los "puertos" que inyecta `engine.ts` (producción usa los
 * reales de `@/lib/providers`/`@/lib/storage`/etc.; las pruebas inyectan dobles deterministas con
 * retardos configurables, sin tocar proveedores reales).
 */
import type { Repo } from "@/lib/repo";
import type { VideoProvider, ImageProvider, AudioProvider } from "@/lib/providers/types";
import type { JobBatch } from "@/lib/types";
import type { AssetFolder } from "@/lib/storage";

export interface ProviderGetters {
  // `modelId`: modelo EFECTIVO del plano (ver `resolveEffectiveProduction` en `production.ts`), solo
  // relevante para vídeo R2V (`src/lib/r2v/registry.ts`); lo usa `jobs/submit.ts` en el envío real
  // para elegir el transporte (xai_direct/imagerouter/wiro_direct/vulcano_wiro). El resto de
  // llamadores (p. ej. `jobs/poll.ts`) lo omiten y el gating de siempre no cambia.
  getVideoProvider: (preferred?: string, modelId?: string) => Promise<VideoProvider>;
  getImageProvider: (preferred?: string, modelId?: string) => Promise<ImageProvider>;
  getAudioProvider: (preferred?: string, modelId?: string) => Promise<AudioProvider>;
}

export interface PersistDeps {
  persistAsset: (url: string, opts: { projectId: string; folder: AssetFolder; filename?: string }) => Promise<string>;
  extractLastFrame: (clipUrl: string, projectId: string) => Promise<string | null>;
  /** Cortes escondidos del clip (segundos; null = sin comprobar). Opcional: los tests lo omiten. */
  detectHiddenCuts?: (clipUrl: string) => Promise<number[] | null>;
  /** Revisión automática de la toma recién guardada (clip-qa.ts); nunca lanza. */
  autoReviewTake?: (repo: Repo, seriesId: string, shotId: string) => Promise<unknown>;
  applyContinuity: (repo: Repo, seriesId: string, nodeId: string) => Promise<unknown>;
  mergeClipsWithFFmpeg: (clipUrls: string[], opts: { projectId: string; filename: string }) => Promise<string>;
}

export type BatchCompletionHook = (batch: JobBatch) => void | Promise<void>;

export interface JobsEngineDeps extends ProviderGetters, PersistDeps {
  repo: Repo;
  /** Se invoca cuando un lote ACTIVO acaba de quedar terminal (una sola vez por lote). */
  onBatchCompleted?: BatchCompletionHook;
  /** Cada cuánto corre el bucle mientras haya trabajo (ms). Por defecto 1200ms. */
  tickIntervalMs?: number;
}
