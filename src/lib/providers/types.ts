/**
 * Abstracción de proveedores de generación (vídeo, imagen, audio).
 * Cada proveedor implementa un contrato común: submit→extId, poll→status/url/cost.
 */

import type { GenerationMode } from "@/lib/types";

/** Resultado del submit: job externo encolado. */
export interface SubmitResult {
  extId: string;
  cost?: number; // coste estimado en USD si ya se conoce
}

/** Estado de un job al pollear. */
export type PollStatus = "running" | "done" | "failed";

export interface PollResult {
  status: PollStatus;
  url?: string; // URL del asset generado (done)
  cost?: number; // coste real en USD (done)
  error?: string; // mensaje de error (failed)
}

/** Payload genérico de un job de generación. */
export interface JobPayload {
  prompt: string;
  generation_mode?: GenerationMode | null;
  frame_image_url?: string | null; // para i2v y first_last (inicial)
  last_frame_url?: string | null; // para first_last (final)
  reference_image_urls?: string[] | null; // para r2v
  reference_audio_urls?: string[] | null; // para r2v con audio
  duration_seconds?: number;
  resolution?: string | null;
  aspect_ratio?: string | null;
  generate_audio?: boolean | null; // vídeo: pedir audio nativo (música/diálogo) al modelo que lo soporte
  model?: string | null;
  vulcano_provider?: string | null; // config.provider en la llamada HTTP (grok|gemini|wiroai|openrouter|imagerouter)
  router_model?: string | null; // id real del modelo dentro de un router (payload.router_model)
  catalog_cost?: number | null; // precio de catálogo del router (USD) cuando no hay $/s fiable
  [key: string]: unknown; // campos extra específicos del proveedor
}

/** Unidad del precio de catálogo del router (varía por modelo; el coste real lo fija el proveedor). */
export type PricingUnit = "second" | "video" | "image" | "token";

/** Capacidades de un modelo: resoluciones, ratios, duraciones, modos, coste. */
export interface ModelCapabilities {
  model: string;
  display_name: string;
  resolutions: string[]; // ej. ["480p", "768p", "2k"]
  ratios: string[]; // ej. ["16:9", "9:16", "1:1"]
  durations: { min: number; max: number }; // segundos
  generation_modes: GenerationMode[]; // t2v, i2v, r2v, first_last
  cost_per_second?: number; // USD/s (vídeo) o USD/unidad (imagen). Ausente = precio no expuesto (p. ej. Buzzy, por créditos)
  supports_audio?: boolean; // audio nativo (true) o solo post-producción
  max_reference_images?: number; // máximo de imágenes de referencia (Omni). 0/undefined = sin dato
  // ── Enrutado Vulcano (cómo se ejecuta este modelo por la API HTTP) ──
  vulcano_provider?: string; // config.provider (grok|gemini|wiroai|openrouter|imagerouter)
  vulcano_model?: string; // config.model: id base o alias de router (p. ej. wiroai_dynamic)
  router_model?: string; // id real dentro del router (payload.router_model); ausente en modelos base
  // ── Precio de catálogo (orientativo; el coste real lo devuelve el proveedor tras ejecutar) ──
  catalog_cost?: number; // precio de catálogo del router (USD) cuando no es $/s fiable
  pricing_unit?: PricingUnit; // unidad del catalog_cost
}

/** Descriptor de capacidades de un proveedor. */
export interface ProviderCapabilities {
  provider: string;
  display_name: string;
  models: ModelCapabilities[];
}

/** Interfaz común para proveedores de vídeo. */
export interface VideoProvider {
  name: string;
  capabilities(): ProviderCapabilities;
  submit(job: JobPayload): Promise<SubmitResult>;
  poll(extId: string): Promise<PollResult>;
}

/** Interfaz común para proveedores de imagen. */
export interface ImageProvider {
  name: string;
  capabilities(): ProviderCapabilities;
  submit(job: JobPayload): Promise<SubmitResult>;
  poll(extId: string): Promise<PollResult>;
}

/** Interfaz común para proveedores de audio. */
export interface AudioProvider {
  name: string;
  capabilities(): ProviderCapabilities;
  submit(job: JobPayload): Promise<SubmitResult>;
  poll(extId: string): Promise<PollResult>;
}
