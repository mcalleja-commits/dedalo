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

/** Obtiene el proveedor de vídeo configurado (1º Buzzy OAuth, 2º Vulcano, fallback Mock). */
export async function getVideoProvider(preferredProvider?: string): Promise<VideoProvider> {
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

/** Obtiene el proveedor de imagen configurado (1º Buzzy OAuth, 2º Vulcano, fallback Mock). */
export async function getImageProvider(preferredProvider?: string): Promise<ImageProvider> {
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

/** Obtiene el proveedor de audio configurado (1º Buzzy OAuth, 2º Vulcano, fallback Mock). */
export async function getAudioProvider(preferredProvider?: string): Promise<AudioProvider> {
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
  const [vulcanoVideo, vulcanoImage] = hasVulcano()
    ? await Promise.all([getVulcanoCapabilities("video"), getVulcanoCapabilities("image")])
    : [[], []];

  return {
    video: [
      buzzyAuth ? new BuzzyVideoProvider().capabilities() : null,
      ...vulcanoVideo,
      new MockVideoProvider().capabilities(),
    ].filter(Boolean),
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
