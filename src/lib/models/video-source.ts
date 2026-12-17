/**
 * Fuente de los MODELOS DE VÍDEO que se ofrecen en Dedalo (selector de la dirección, clips del nodo y
 * Director IA). Dos opciones, elegidas con `DEDALO_VIDEO_MODEL_SOURCE`:
 *
 *   - `json` (por defecto): lista blanca curada en `src/config/video-models.json` — proveedores Grok,
 *     Wiro y OpenRouter, y por cada uno sus modelos con ratios, resoluciones, duraciones y referencias
 *     tomados de la documentación oficial de cada modelo (y comprobados en Dedalo los marcados
 *     `verified`).
 *   - `vulcano`: catálogo EN VIVO de Vulcano (proveedores base + routers), como hasta ahora. Vulcano no
 *     expone duraciones, resoluciones ni ratios por modelo, así que salen genéricos.
 *
 * `listAllProviderCapabilities` (src/lib/providers) es el único punto que consulta esto: lo usan la API
 * `/api/providers/capabilities` (UI) y las herramientas del Director, así que todos ven la misma lista.
 */
import data from "@/config/video-models.json";
import type { GenerationMode } from "@/lib/types";
import type { ModelCapabilities, ProviderCapabilities } from "@/lib/providers/types";

export type VideoModelSource = "json" | "vulcano";

/** Fuente configurada (`DEDALO_VIDEO_MODEL_SOURCE=json|vulcano`, por defecto `json`). */
export function getVideoModelSource(): VideoModelSource {
  const v = (process.env.DEDALO_VIDEO_MODEL_SOURCE ?? "json").trim().toLowerCase();
  return v === "vulcano" ? "vulcano" : "json";
}

interface RefRule {
  max: number;
  tag: string;
  format?: string;
  max_total_seconds?: number;
  note?: string;
}

export interface JsonVideoModel {
  model: string;
  display_name: string;
  buzzy_name?: string;
  ratios: string[];
  resolutions: string[];
  durations: { min: number; max: number };
  native_audio: boolean;
  first_last_frame: boolean;
  references: { images?: RefRule | null; audios?: RefRule | null; videos?: RefRule | null } | null;
  r2v_entry: string | null;
  cost_per_second: number | null;
  /** USD/s medido por resolución (las pruebas de pago); manda sobre `cost_per_second`. */
  cost_per_second_by_resolution?: Record<string, number> | null;
  verified: boolean;
  notes?: string;
  sources: string[];
}

interface JsonVideoProvider {
  provider: string;
  display_name: string;
  /** Alias de router en Vulcano (`wiroai_dynamic`…); null en proveedores base (Grok). */
  vulcano_model: string | null;
  models: JsonVideoModel[];
}

const PROVIDERS = (data as { providers: JsonVideoProvider[] }).providers;

/** Los proveedores y modelos de la lista blanca, tal cual están en el JSON. */
export function listJsonVideoProviders(): readonly JsonVideoProvider[] {
  return PROVIDERS;
}

/**
 * Modos del clip que ofrece el modelo (ver `ClipMode` en production.ts): Omni Reference ("r2v") siempre
 * —con referencias si el modelo las admite, o anclado con un fotograma compuesto si no— y Start & end
 * frame ("first_last") solo si el JSON lo marca con `first_last_frame: true`.
 */
function modesFor(m: JsonVideoModel): GenerationMode[] {
  return m.first_last_frame ? ["r2v", "first_last"] : ["r2v"];
}

/** Un modelo del JSON → `ModelCapabilities` (el mismo formato que el catálogo de Vulcano). */
export function toModelCapabilities(p: JsonVideoProvider, m: JsonVideoModel): ModelCapabilities {
  const isRouter = !!p.vulcano_model;
  return {
    model: m.model,
    display_name: m.display_name,
    resolutions: m.resolutions,
    ratios: m.ratios,
    durations: m.durations,
    generation_modes: modesFor(m),
    cost_per_second: m.cost_per_second ?? undefined,
    cost_per_second_by_resolution: m.cost_per_second_by_resolution ?? undefined,
    supports_audio: m.native_audio,
    max_reference_images: m.references?.images?.max,
    vulcano_provider: p.provider,
    vulcano_model: isRouter ? p.vulcano_model! : m.model,
    router_model: isRouter ? m.model : undefined,
    references: m.references,
    r2v: !!m.r2v_entry,
    verified: m.verified,
    notes: m.notes,
  };
}

/** Capacidades de vídeo desde la lista blanca (un `ProviderCapabilities` por proveedor, en orden). */
export function getJsonVideoCapabilities(): ProviderCapabilities[] {
  return PROVIDERS.map((p) => ({
    provider: p.provider,
    display_name: p.display_name,
    models: p.models.map((m) => toModelCapabilities(p, m)),
  }));
}
