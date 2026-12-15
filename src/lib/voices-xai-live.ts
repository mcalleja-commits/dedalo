/**
 * Catálogo VIVO de voces de Grok (xAI TTS): la lista fresca de Vulcano (`model/getVoices`, ver
 * `listVulcanoVoices` en `providers/vulcano.ts`) cruzada con nuestro análisis acústico estático
 * (`voices-xai.ts`: sexo, tono, ritmo… y la muestra grabada en `public/voices/xai/es-ES`). Vulcano solo
 * da id + nombre (sin sexo ni muestras), así que el análisis sigue siendo nuestro.
 *
 * - Voces de Vulcano que tenemos analizadas → `voices` (entradas del catálogo estático, con previewUrl).
 * - Voces de Vulcano que NO tenemos analizadas → `unclassified` (sin sexo: nunca entran en las listas
 *   filtradas por sexo; se enseñan aparte, sin muestra).
 * - Voces del estático que Vulcano ya no devuelve → se descartan (xAI las retiró).
 * - Si Vulcano falla o tarda más de 5 s → catálogo estático (`source: "static"`), cacheado poco tiempo
 *   para reintentar pronto. Con éxito se cachea 6 h en `globalThis` (sobrevive al HMR).
 *
 * `mergeXaiCatalog` es pura (se prueba en `scripts/r2v-tests/xai-voices-live.test.ts`); la red solo se
 * toca en el fetcher por defecto, que se importa de forma perezosa.
 */
import { XAI_VOICES, type XaiVoiceEntry } from "./voices-xai";

export interface XaiRemoteVoice {
  id: string;
  name: string;
}

export interface XaiUnclassifiedVoice {
  voice_id: string;
  name: string;
}

export interface XaiLiveCatalog {
  voices: XaiVoiceEntry[];
  unclassified: XaiUnclassifiedVoice[];
  source: "vulcano" | "static";
}

/** Forma serializable para la API (`/api/voices/xai`): las clasificadas van por id (el cliente las
 * rehidrata con `findXaiVoice`, que trae `previewUrl`, una función que no viaja en JSON). */
export interface XaiCatalogApiResponse {
  voice_ids: string[];
  unclassified: XaiUnclassifiedVoice[];
  source: "vulcano" | "static";
}

const OK_TTL_MS = 6 * 60 * 60 * 1000;
const FALLBACK_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

declare global {
  var __dedaloXaiVoicesCache: { catalog: XaiLiveCatalog; expiresAt: number } | undefined;
  var __dedaloXaiVoicesRetiredLogged: boolean | undefined;
}

/** Cruza la lista de Vulcano con el análisis estático (pura). */
export function mergeXaiCatalog(
  remote: XaiRemoteVoice[],
  known: XaiVoiceEntry[] = XAI_VOICES,
): { voices: XaiVoiceEntry[]; unclassified: XaiUnclassifiedVoice[]; retired: string[] } {
  const byId = new Map(known.map((v) => [v.voice_id, v]));
  const remoteIds = new Set(remote.map((r) => r.id));
  const voices: XaiVoiceEntry[] = [];
  const unclassified: XaiUnclassifiedVoice[] = [];
  for (const r of remote) {
    const entry = byId.get(r.id);
    if (entry) voices.push(entry);
    else unclassified.push({ voice_id: r.id, name: r.name || r.id });
  }
  const retired = known.filter((v) => !remoteIds.has(v.voice_id)).map((v) => v.voice_id);
  return { voices, unclassified, retired };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout tras ${ms / 1000}s`)), ms)),
  ]);
}

async function defaultFetcher(): Promise<XaiRemoteVoice[]> {
  const { listVulcanoVoices } = await import("./providers/vulcano");
  return listVulcanoVoices("grok");
}

/** Catálogo vivo (con caché). `opts.fetcher`/`opts.noCache` existen para los tests. */
export async function getXaiVoicesLive(opts: { fetcher?: () => Promise<XaiRemoteVoice[]>; noCache?: boolean } = {}): Promise<XaiLiveCatalog> {
  const cached = globalThis.__dedaloXaiVoicesCache;
  if (!opts.noCache && cached && cached.expiresAt > Date.now()) return cached.catalog;

  let catalog: XaiLiveCatalog;
  let ttl = OK_TTL_MS;
  try {
    const remote = await withTimeout((opts.fetcher ?? defaultFetcher)(), FETCH_TIMEOUT_MS);
    if (remote.length === 0) throw new Error("lista vacía");
    const merged = mergeXaiCatalog(remote);
    if (merged.retired.length > 0 && !globalThis.__dedaloXaiVoicesRetiredLogged) {
      globalThis.__dedaloXaiVoicesRetiredLogged = true;
      console.warn(`[voices-xai-live] xAI ya no ofrece: ${merged.retired.join(", ")} (se ocultan)`);
    }
    if (merged.unclassified.length > 0) {
      console.warn(`[voices-xai-live] voces nuevas sin analizar: ${merged.unclassified.map((v) => v.voice_id).join(", ")}`);
    }
    catalog = { voices: merged.voices, unclassified: merged.unclassified, source: "vulcano" };
  } catch (e) {
    console.warn(`[voices-xai-live] Vulcano no dio el catálogo (${(e as Error).message}); uso el estático`);
    catalog = { voices: XAI_VOICES, unclassified: [], source: "static" };
    ttl = FALLBACK_TTL_MS;
  }
  if (!opts.noCache) globalThis.__dedaloXaiVoicesCache = { catalog, expiresAt: Date.now() + ttl };
  return catalog;
}

export function toApiCatalog(c: XaiLiveCatalog): XaiCatalogApiResponse {
  return { voice_ids: c.voices.map((v) => v.voice_id), unclassified: c.unclassified, source: c.source };
}
