/**
 * Abstracción de proveedores de generación (vídeo, imagen, audio).
 * Cada proveedor implementa un contrato común: submit→extId, poll→status/url/cost.
 */

import type { GenerationMode } from "@/lib/types";

/** Resultado del submit: job externo encolado. */
export interface SubmitResult {
  extId: string;
  cost?: number; // coste estimado en USD si ya se conoce
  /** Petición exacta enviada al proveedor (ruta + cuerpo, sin credenciales): se guarda en `Job.request_debug`. */
  request?: { route: string; body: Record<string, unknown> };
}

/** Estado de un job al pollear. */
export type PollStatus = "running" | "done" | "failed";

export interface PollResult {
  status: PollStatus;
  url?: string; // URL del asset generado (done)
  cost?: number; // coste real en USD (done), p. ej. usage.total_cost de Vulcano
  /** Id de auditoría del proveedor (p. ej. Vulcano `execution_id`), distinto del id del job. */
  executionId?: string;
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
  voiceId?: string | null; // TTS: voice_id de catálogo (ElevenLabs/xAI...), va en payload.id a Vulcano
  engine?: string | null; // TTS: motor del proveedor (p. ej. "eleven_v3" de ElevenLabs)
  language_code?: string | null; // TTS: idioma de la locución (p. ej. "es-ES"); sin él Grok lee con acento inglés
  // Clips encadenados ("continue"): el job de vídeo se crea SIN fotograma propio; el tick espera a
  // que este plano tenga `last_frame_url` y entonces inyecta ese fotograma como inicial. Ver
  // docs/skill-micro-series-implementacion.md §5 "Clips encadenados".
  depends_on_shot_id?: string | null;
  // Fotograma inicial (ver `placeFirstFrame` en jobs/submit.ts): forma con la que se envió (no viaja a
  // Vulcano) y, tras un fallo con el fotograma en su campo propio, la forma segura del reintento.
  first_frame_mode?: string | null;
  first_frame_override?: "in_refs" | null;
  // Jobs de imagen de elementos (personaje/localización/objeto): destino donde el tick guarda la URL
  // resultante al terminar. Ver docs/skill-micro-series-implementacion.md §5 "Jobs de imagen de
  // elementos". Los payloads más simples (character_id, location_id, cover_series_id) siguen
  // funcionando en paralelo a este campo (los usan CharactersView/LocationsView y el mantenimiento
  // de assets para la imagen base, sin hoja de referencia).
  // `wardrobe_variant`: solo para la hoja de un vestuario alternativo de un personaje; el tick la guarda
  // en `wardrobe_variants[].sheet_url` y NO toca la hoja por defecto.
  target?: {
    entity: "character" | "location" | "prop";
    id: string;
    field: "portrait_url" | "sheet_url" | "image_url";
    wardrobe_variant?: string | null;
  } | null;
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
  /** USD/s medido por resolución (p. ej. { "480p": 0.104, "720p": 0.23 }); manda sobre `cost_per_second` si hay precio para la resolución del plano. */
  cost_per_second_by_resolution?: Record<string, number>;
  supports_audio?: boolean; // audio nativo (true) o solo post-producción
  max_reference_images?: number; // máximo de imágenes de referencia (Omni). 0/undefined = sin dato
  // ── Enrutado Vulcano (cómo se ejecuta este modelo por la API HTTP) ──
  vulcano_provider?: string; // config.provider (grok|gemini|wiroai|openrouter|imagerouter)
  vulcano_model?: string; // config.model: id base o alias de router (p. ej. wiroai_dynamic)
  router_model?: string; // id real dentro del router (payload.router_model); ausente en modelos base
  // ── Precio de catálogo (orientativo; el coste real lo devuelve el proveedor tras ejecutar) ──
  catalog_cost?: number; // precio de catálogo del router (USD) cuando no es $/s fiable
  pricing_unit?: PricingUnit; // unidad del catalog_cost
  // ── Solo en la lista blanca (src/config/video-models.json) ──
  /** Referencias que admite el MODELO según su documentación (máximo, etiqueta del prompt…). */
  references?: {
    images?: { max: number; tag: string } | null;
    audios?: { max: number; tag: string; format?: string; max_total_seconds?: number; note?: string } | null;
    videos?: { max: number; tag: string } | null;
  } | null;
  /** true = Dedalo ya compila sus referencias (tiene entrada en el registro R2V). */
  r2v?: boolean;
  /** true = probado de verdad en Dedalo con un clip. */
  verified?: boolean;
  notes?: string;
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
