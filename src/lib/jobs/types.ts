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
  getVideoProvider: (preferred?: string) => Promise<VideoProvider>;
  getImageProvider: (preferred?: string) => Promise<ImageProvider>;
  getAudioProvider: (preferred?: string) => Promise<AudioProvider>;
}

export interface PersistDeps {
  persistAsset: (url: string, opts: { projectId: string; folder: AssetFolder; filename?: string }) => Promise<string>;
  extractLastFrame: (clipUrl: string, projectId: string) => Promise<string | null>;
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
