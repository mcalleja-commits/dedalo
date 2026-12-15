/**
 * Catálogo dinámico de Vulcano (solo servidor).
 *
 * Vulcano NO es un proveedor: es una pasarela que enruta a proveedores reales.
 * Este módulo consulta el catálogo en vivo y lo normaliza a los proveedores de
 * nivel superior que la UI de Dédalo ofrece: XAI Grok, Google Veo, Wiro,
 * OpenRouter e ImageRouter.
 *
 * Fuentes (rutas HTTP validadas contra vulcano.cloudioo.org, patrón /api/{section}/{event}):
 *   - Catálogo base (grok, gemini): POST /model/get_models_capabilities
 *     → filas { model_prov_id, model_id_internal, ImageToVideo, TextToImage, ImageToImage, ... } ("0"/"1").
 *   - Routers (wiroai, openrouter, imagerouter): POST /model/Invoke { action:"listModels" }
 *     → { id, name, capabilities[], pricing:{input,output,currency} }. El modelo real se envía
 *       en payload.router_model y config.model = "<router>_dynamic".
 *
 * `callVulcano` ya inyecta config.project+description (que la API exige en Invoke).
 * Se cachea en memoria con TTL corto para no martillear la API en cada render.
 */

import type { ModelCapabilities, ProviderCapabilities } from "@/lib/providers/types";
import type { GenerationMode } from "@/lib/types";
import { BASE_VIDEO_COST_PER_SECOND } from "@/lib/providers/vulcano";

export type Modality = "video" | "image";

const VULCANO_URL = process.env.DEDALO_VULCANO_URL;
const PROJECT = "dedalo";
const TTL_MS = 10 * 60 * 1000; // 10 min

/** Etiqueta visible por proveedor de nivel superior (clave = model_prov_id de Vulcano). */
const PROVIDER_LABELS: Record<string, string> = {
  grok: "XAI Grok",
  gemini: "Google Veo",
  wiroai: "Wiro",
  openrouter: "OpenRouter",
  imagerouter: "ImageRouter",
};

/** Alias de router (config.model) por proveedor. */
const ROUTER_ALIAS: Record<string, string> = {
  wiroai: "wiroai_dynamic",
  openrouter: "openrouter_dynamic",
  imagerouter: "imagerouter_dynamic",
};

/** Proveedores base (modelos concretos, sin router). */
const BASE_PROVIDERS = ["grok", "gemini"] as const;

/**
 * Allowlist de modelos BASE realmente ejecutables (grok/gemini).
 *
 * La API HTTP de Vulcano que usa Dédalo NO expone el flag `runnable` (vive en la capa MCP;
 * la ruta de ficha está restringida). El catálogo base marca como "capaces" (ImageToVideo=1)
 * modelos que NO son ejecutables por el path directo — confirmado `runnable:false` en
 * `kling_v2_6`, `kling_v2_5_turbo`, `grok_imagine_video`. Generarlos gastaría dinero y fallaría.
 *
 * Por eso los proveedores BASE se filtran a esta lista (los ROUTERS, en cambio, son 100% dinámicos:
 * todos sus modelos son ejecutables). Fuente: set `runnable` anunciado por Vulcano. Kling se ofrece
 * por los routers (ImageRouter `kling/*`, Wiro `klingai/*`), donde sí es ejecutable.
 */
const RUNNABLE_BASE_MODELS = new Set([
  // Vídeo (ImageToVideo/TextToVideo)
  "grok_imagine_video_15",
  "grok_imagine_video_15_lite",
  "veo_3",
  "veo_3_fast",
  // Imagen (TextToImage/ImageToImage)
  "grok_imagine_image",
  "grok_imagine_image_pro",
]);
/** Routers (catálogo dinámico vía listModels). */
const ROUTER_PROVIDERS = ["wiroai", "imagerouter", "openrouter"] as const;

/**
 * Modelos de router EXTRA que el endpoint HTTP `model/Invoke {action:"listModels"}` no devuelve pero
 * que SÍ son ejecutables (confirmado con el MCP de Vulcano, que tiene el catálogo completo). Se
 * mezclan con lo que listModels devuelve, sin duplicar. Razón: el HTTP listModels es
 * curado/parcial (p. ej. Wiro solo trae 20 modelos, 4 de vídeo, NO Seedance; OpenRouter trae 436,
 * todos text-only), mientras que el MCP SÍ muestra Seedance en Wiro y OpenRouter. Verificado
 * 15-12-2026 contra `vulcano_get_router_models` (MCP) y la guía oficial de Vulcano (probado en
 * producción ese día).
 */
const EXTRA_ROUTER_MODELS: Record<string, RouterRow[]> = {
  wiroai: [
    // Seedance 2.5 Reference: confirmado `runnable:true` en el MCP (vulcano_get_router_models); el HTTP
    // listModels NO lo trae (solo 20 modelos, 4 de vídeo, ninguno Seedance). Precio 0.42 USD output del
    // catálogo MCP (post_generation).
    {
      id: "bytedance/seedance-2-5-reference",
      name: "Seedance 2.5 Reference-to-Video",
      capabilities: ["TextToVideo", "ImageToVideo"],
      pricing: { output: 0.42, currency: "USD" },
    },
    // Seedance 2.5 (plain, sin "-reference"): el MCP también lo lista como `runnable`, pero sin
    // capacidad de reference_images/reference_audios → no tiene entrada R2V (flujo legacy). Se añade
    // igual para que aparezca en el selector de vídeo.
    {
      id: "bytedance/seedance-2-5",
      name: "Seedance 2.5",
      capabilities: ["TextToVideo", "ImageToVideo"],
      pricing: { output: 0.42, currency: "USD" },
    },
  ],
  openrouter: [
    // Seedance 2.5 vía OpenRouter: confirmado `runnable:true` y `reference_audios` validado en producción
    // (guía oficial Vulcano, 15-12-2026). El HTTP listModels trae 436 modelos, TODOS text-only (no
    // devuelve ninguno de vídeo), pero el MCP y la guía sí confirman que Seedance 2.5 es ejecutable.
    {
      id: "bytedance/seedance-2.5",
      name: "Seedance 2.5",
      capabilities: ["TextToVideo", "ImageToVideo"],
      pricing: { output: 0.42, currency: "USD" },
    },
  ],
  imagerouter: [
    // ImageRouter listModels SÍ trae Seedance 2.5 y MiniMax H3 (238 modelos, varios de vídeo), pero se
    // deja aquí para documentar que son los que Dédalo usa y que el catálogo HTTP es fiable para este router.
  ],
};

// ── Caché en memoria ───────────────────────────────────────────────────────
interface CacheEntry<T> {
  at: number;
  data: T;
}
let baseCache: CacheEntry<BaseRow[]> | null = null;
const routerCache: Record<string, CacheEntry<RouterRow[]>> = {};

interface BaseRow {
  model_prov_id: string;
  model_id_internal: string;
  model_description?: string | null;
  TextToText?: string | null;
  TextToImage?: string | null;
  ImageToImage?: string | null;
  ImageToVideo?: string | null;
  TextToSpeech?: string | null;
}
interface RouterRow {
  id: string;
  name?: string;
  capabilities?: string[];
  pricing?: { input?: number; output?: number; currency?: string };
}

/** POST a Vulcano (section/event) y devuelve `result`. Lanza si no hay URL o falla. */
async function post(route: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!VULCANO_URL) throw new Error("catalog: DEDALO_VULCANO_URL no configurada");
  const config = { ...((body.config as Record<string, unknown>) ?? {}), project: PROJECT, description: "Dedalo catalog" };
  const res = await fetch(`${VULCANO_URL}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, config }),
    // Catálogo: no cachear a nivel de fetch (lo hacemos nosotros con TTL).
    cache: "no-store",
  });
  const text = await res.text();
  const brace = text.indexOf("{");
  if (brace < 0) throw new Error(`catalog: respuesta no-JSON de ${route} (${res.status})`);
  const d = JSON.parse(text.slice(brace)) as { success?: boolean; error?: unknown; result?: Record<string, unknown> };
  if (!(d.success ?? !d.error)) throw new Error(`catalog: Vulcano devolvió error en ${route}`);
  return d.result ?? {};
}

async function fetchBaseRows(): Promise<BaseRow[]> {
  if (baseCache && Date.now() - baseCache.at < TTL_MS) return baseCache.data;
  const result = await post("model/get_models_capabilities", {});
  const data = (result.content as BaseRow[]) ?? [];
  baseCache = { at: Date.now(), data };
  return data;
}

async function fetchRouterRows(router: string): Promise<RouterRow[]> {
  const hit = routerCache[router];
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const result = await post("model/Invoke", {
    config: { provider: router, model: ROUTER_ALIAS[router] },
    action: "listModels",
  });
  const fromHttp = (result.content as RouterRow[]) ?? [];
  const extras = EXTRA_ROUTER_MODELS[router] ?? [];

  // Mezcla los modelos del HTTP con los extras, sin duplicar por `id`.
  const seen = new Set(fromHttp.map((r) => r.id));
  const merged = [...fromHttp];
  for (const extra of extras) {
    if (!seen.has(extra.id)) merged.push(extra);
  }

  routerCache[router] = { at: Date.now(), data: merged };
  return merged;
}

const flag = (v?: string | null) => v === "1" || v === "true";

/** Modos de generación que ofrecemos según la capacidad disponible. */
function modesFor(modality: Modality, caps: { i2v: boolean; t2v: boolean }): GenerationMode[] {
  if (modality === "image") return ["t2v"]; // imagen: el panel de imagen no usa modos de vídeo
  const modes: GenerationMode[] = [];
  if (caps.t2v) modes.push("t2v");
  if (caps.i2v) modes.push("i2v", "r2v", "first_last");
  return modes.length ? modes : ["t2v"];
}

/** Precio de catálogo del router → unidad heurística (el coste real lo fija el proveedor al ejecutar). */
function pricingUnitFor(modality: Modality): "video" | "image" {
  return modality === "video" ? "video" : "image";
}

/** Construye un ModelCapabilities a partir de una fila de router. */
function routerModel(router: string, row: RouterRow, modality: Modality): ModelCapabilities {
  const out = typeof row.pricing?.output === "number" ? row.pricing.output : undefined;
  return {
    model: row.id, // valor estable para el <select>
    display_name: row.name || row.id,
    resolutions: modality === "video" ? ["480p", "720p", "1080p"] : [],
    ratios: ["9:16", "16:9", "1:1"],
    durations: modality === "video" ? { min: 1, max: 10 } : { min: 0, max: 0 },
    generation_modes: modesFor(modality, {
      i2v: (row.capabilities ?? []).includes("ImageToVideo") || (row.capabilities ?? []).includes("ImageToImage"),
      t2v: (row.capabilities ?? []).includes("TextToVideo") || (row.capabilities ?? []).includes("TextToImage"),
    }),
    // Precio de catálogo (orientativo); no lo tratamos como $/s fiable salvo en modelos base.
    catalog_cost: out,
    pricing_unit: out != null ? pricingUnitFor(modality) : undefined,
    vulcano_provider: router,
    vulcano_model: ROUTER_ALIAS[router],
    router_model: row.id,
  };
}

/** Construye un ModelCapabilities a partir de una fila base (grok/gemini). */
function baseModel(prov: string, row: BaseRow, modality: Modality): ModelCapabilities {
  const isGrokVideo = prov === "grok" && modality === "video";
  return {
    model: row.model_id_internal,
    display_name: row.model_description || row.model_id_internal,
    resolutions: modality === "video" ? ["480p", "720p", "1080p"] : ["1024x1024", "1792x1024", "1024x1792"],
    ratios: ["9:16", "16:9", "1:1", "3:4", "4:3"],
    durations: modality === "video" ? { min: 1, max: 10 } : { min: 0, max: 0 },
    generation_modes: modesFor(modality, { i2v: flag(row.ImageToVideo) || flag(row.ImageToImage), t2v: true }),
    // $/s de los modelos de vídeo base desde la tabla única (el gateway no expone su pricing).
    cost_per_second: modality === "video" ? BASE_VIDEO_COST_PER_SECOND[row.model_id_internal] : undefined,
    // Grok Imagine Video 1.5 genera audio y diálogo de forma nativa (sin pedir generate_audio).
    supports_audio: isGrokVideo ? true : undefined,
    vulcano_provider: prov,
    vulcano_model: row.model_id_internal,
  };
}

/** ¿La fila base soporta la modalidad pedida? */
function baseSupports(row: BaseRow, modality: Modality): boolean {
  return modality === "video" ? flag(row.ImageToVideo) : flag(row.TextToImage) || flag(row.ImageToImage);
}

/** ¿El modelo de router soporta la modalidad pedida? */
function routerSupports(row: RouterRow, modality: Modality): boolean {
  const c = row.capabilities ?? [];
  return modality === "video"
    ? c.includes("ImageToVideo") || c.includes("TextToVideo")
    : c.includes("TextToImage") || c.includes("ImageToImage");
}

/**
 * Catálogo de Vulcano como lista de proveedores de nivel superior para la modalidad dada.
 * Resiliente: si una fuente falla, se omite ese proveedor (no rompe la UI).
 */
export async function getVulcanoCapabilities(modality: Modality): Promise<ProviderCapabilities[]> {
  if (!VULCANO_URL) return [];
  const groups: ProviderCapabilities[] = [];

  // Base: grok, gemini.
  try {
    const rows = await fetchBaseRows();
    for (const prov of BASE_PROVIDERS) {
      const models = rows
        .filter((r) => r.model_prov_id === prov && baseSupports(r, modality) && RUNNABLE_BASE_MODELS.has(r.model_id_internal))
        .map((r) => baseModel(prov, r, modality));
      if (models.length) groups.push({ provider: prov, display_name: PROVIDER_LABELS[prov], models });
    }
  } catch (e) {
    console.warn("[catalog] catálogo base no disponible:", (e as Error).message);
  }

  // Routers: wiro, imagerouter, openrouter.
  for (const router of ROUTER_PROVIDERS) {
    try {
      const rows = await fetchRouterRows(router);
      const models = rows.filter((r) => routerSupports(r, modality)).map((r) => routerModel(router, r, modality));
      if (models.length) groups.push({ provider: router, display_name: PROVIDER_LABELS[router], models });
    } catch (e) {
      console.warn(`[catalog] router ${router} no disponible:`, (e as Error).message);
    }
  }

  return groups;
}
