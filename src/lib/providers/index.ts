/**
 * Router/registro de proveedores.
 *
 * Vulcano es una PASARELA, no un proveedor: enruta a proveedores reales (XAI Grok,
 * Google Veo, Wiro, OpenRouter, ImageRouter). En la UI esos son proveedores de nivel
 * superior; todos se ejecutan por el mismo adapter HTTP (VulcanoVideo/Image/Audio),
 * cambiando solo config.provider/model y, en routers, payload.router_model.
 *
 * Gating:
 *   - Buzzy: si hay credencial OAuth guardada en el repo (tokens válidos).
 *   - Vulcano (y sus sub-proveedores): si DEDALO_VULCANO_URL está configurada.
 *   - Mock: fallback sin gasto real.
 */

import type { VideoProvider, ImageProvider, AudioProvider } from "./types";
import { MockVideoProvider, MockImageProvider, MockAudioProvider } from "./mock";
import { BuzzyVideoProvider, BuzzyImageProvider, BuzzyAudioProvider, isBuzzyConnected } from "./buzzy";
import { VulcanoVideoProvider, VulcanoImageProvider, VulcanoAudioProvider } from "./vulcano";
import { getVulcanoCapabilities } from "@/lib/vulcano/catalog";
import { getJsonVideoCapabilities, getVideoModelSource } from "@/lib/models/video-source";
import { findR2VEntryByNativeModel, type R2VTransport } from "@/lib/r2v/registry";
import { XaiDirectVideoProvider } from "./xai-direct";
import { ImageRouterVideoProvider } from "./imagerouter";
import { WiroDirectVideoProvider } from "./wiro-direct";

/** Claves de proveedor que se ejecutan por el adapter Vulcano (pasarela). */
const VULCANO_KEYS = new Set(["vulcano", "grok", "gemini", "wiroai", "openrouter", "imagerouter"]);
function isVulcanoKey(p?: string): boolean {
  return !!p && VULCANO_KEYS.has(p);
}

export async function hasBuzzyAuth(): Promise<boolean> {
  try {
    return await isBuzzyConnected();
  } catch {
    return false;
  }
}

function hasVulcano(): boolean {
  // Vulcano es HTTP interno sin credenciales: se activa por la dirección interna (sin token).
  return Boolean(process.env.DEDALO_VULCANO_URL);
}

/**
 * Transporte R2V efectivo del modelo NATIVO `modelId` (el mismo valor que ya usa el resto de Dédalo,
 * p. ej. `resolveEffectiveProduction(...).model`; NO la clave lógica propia de `R2V_REGISTRY` — ver
 * `findR2VEntryByNativeModel` en `src/lib/r2v/registry.ts`). `null` si no tiene entrada en el registro
 * (modelo normal de Vulcano, sin soporte R2V: cae al gating de siempre).
 */
function r2vTransportFor(modelId?: string, provider?: string): Exclude<R2VTransport, "legacy"> | null {
  if (!modelId) return null;
  // Con el proveedor (router) se distingue p. ej. Seedance 2.5 de OpenRouter del de ImageRouter.
  const entry = findR2VEntryByNativeModel({ provider: provider ?? null, model: modelId });
  if (!entry || entry.transport === "legacy") return null;
  return entry.transport;
}

/**
 * Obtiene el proveedor de vídeo configurado. `modelId` (el modelo EFECTIVO del plano, ver
 * `resolveEffectiveProduction` en `production.ts`) es opcional: solo lo usa `jobs/submit.ts` en el
 * momento del envío real, para los modelos con transporte R2V directo (`xai_direct`/`imagerouter`/
 * `wiro_direct`) o el router Wiro de Vulcano (`vulcano_wiro`, mismo `VulcanoVideoProvider` de
 * siempre). Sin `modelId` (la mayoría de llamadas hoy, p. ej. `poll`/`recovery`), o si no resuelve a
 * una entrada del registro, se mantiene EXACTAMENTE el gating de siempre (1º Buzzy OAuth, 2º
 * Vulcano, fallback Mock).
 */
export async function getVideoProvider(preferredProvider?: string, modelId?: string): Promise<VideoProvider> {
  const r2vTransport = r2vTransportFor(modelId, preferredProvider);
  if (r2vTransport === "xai_direct") return new XaiDirectVideoProvider();
  if (r2vTransport === "imagerouter") return new ImageRouterVideoProvider();
  if (r2vTransport === "wiro_direct") return new WiroDirectVideoProvider();
  if (r2vTransport === "vulcano_wiro") return new VulcanoVideoProvider();

  if (preferredProvider === "buzzy" && (await hasBuzzyAuth())) {
    return new BuzzyVideoProvider();
  }
  if (isVulcanoKey(preferredProvider) && hasVulcano()) {
    return new VulcanoVideoProvider();
  }

  // Auto: intenta Buzzy primero, luego Vulcano, luego Mock
  if (await hasBuzzyAuth()) {
    return new BuzzyVideoProvider();
  }
  if (hasVulcano()) {
    return new VulcanoVideoProvider();
  }

  console.warn("⚠️ Usando MockVideoProvider (Buzzy no conectado, sin credenciales Vulcano). No se gastará dinero real.");
  return new MockVideoProvider();
}

/**
 * Obtiene el proveedor de imagen configurado (1º Buzzy OAuth, 2º Vulcano, fallback Mock). `modelId`
 * se acepta por simetría con `getVideoProvider` (misma firma para los tres getters), pero hoy no se
 * usa: `R2V_REGISTRY` solo describe modelos de VÍDEO por referencia (reference-to-video); no hay
 * entradas de imagen que cambien este gating.
 */
export async function getImageProvider(preferredProvider?: string, _modelId?: string): Promise<ImageProvider> {
  if (preferredProvider === "buzzy" && (await hasBuzzyAuth())) {
    return new BuzzyImageProvider();
  }
  if (isVulcanoKey(preferredProvider) && hasVulcano()) {
    return new VulcanoImageProvider();
  }

  if (await hasBuzzyAuth()) {
    return new BuzzyImageProvider();
  }
  if (hasVulcano()) {
    return new VulcanoImageProvider();
  }

  console.warn("⚠️ Usando MockImageProvider (Buzzy no conectado, sin credenciales Vulcano). No se gastará dinero real.");
  return new MockImageProvider();
}

/**
 * Obtiene el proveedor de audio configurado (1º Buzzy OAuth, 2º Vulcano, fallback Mock). `modelId`
 * se acepta por simetría con `getVideoProvider` (ver nota en `getImageProvider`); no se usa hoy.
 */
export async function getAudioProvider(preferredProvider?: string, _modelId?: string): Promise<AudioProvider> {
  if (preferredProvider === "buzzy" && (await hasBuzzyAuth())) {
    return new BuzzyAudioProvider();
  }
  if (isVulcanoKey(preferredProvider) && hasVulcano()) {
    return new VulcanoAudioProvider();
  }

  if (await hasBuzzyAuth()) {
    return new BuzzyAudioProvider();
  }
  if (hasVulcano()) {
    return new VulcanoAudioProvider();
  }

  console.warn("⚠️ Usando MockAudioProvider (Buzzy no conectado, sin credenciales Vulcano). No se gastará dinero real.");
  return new MockAudioProvider();
}

/**
 * Lista las capacidades de todos los proveedores disponibles (para UI de selección).
 * Vídeo e imagen salen del catálogo de Vulcano EN VIVO (proveedores reales); Buzzy y Mock se añaden aparte.
 */
export async function listAllProviderCapabilities() {
  const buzzyAuth = await hasBuzzyAuth();
  // Vídeo: lista blanca (JSON) o catálogo vivo de Vulcano, según DEDALO_VIDEO_MODEL_SOURCE.
  const videoSource = getVideoModelSource();
  const [vulcanoVideo, vulcanoImage] = hasVulcano()
    ? await Promise.all([videoSource === "vulcano" ? getVulcanoCapabilities("video") : Promise.resolve([]), getVulcanoCapabilities("image")])
    : [[], []];

  return {
    /** De dónde sale la lista de modelos de vídeo (el Director lo dice al proponer modelos). */
    video_source: videoSource,
    video:
      videoSource === "json"
        ? getJsonVideoCapabilities() // lista blanca: solo Grok, Wiro y OpenRouter (sin Buzzy ni Mock)
        : [buzzyAuth ? new BuzzyVideoProvider().capabilities() : null, ...vulcanoVideo, new MockVideoProvider().capabilities()].filter(Boolean),
    image: [
      buzzyAuth ? new BuzzyImageProvider().capabilities() : null,
      ...vulcanoImage,
      new MockImageProvider().capabilities(),
    ].filter(Boolean),
    audio: [
      buzzyAuth ? new BuzzyAudioProvider().capabilities() : null,
      hasVulcano() ? new VulcanoAudioProvider().capabilities() : null,
      new MockAudioProvider().capabilities(),
    ].filter(Boolean),
  };
}
