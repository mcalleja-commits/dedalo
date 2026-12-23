/**
 * Precios de catálogo de los modelos BASE de vídeo de Vulcano (grok/gemini), por id de modelo.
 * Fuente única de verdad del coste real por segundo: la usan `vulcano.ts` (al enviar el job) y
 * `src/lib/production.ts`/`estimateShotCost` (al estimar), para que el coste mostrado y el coste
 * real coincidan siempre.
 *
 * El gateway HTTP de Vulcano que usa Dédalo NO expone el pricing de los modelos base
 * (`get_models_capabilities` solo trae flags de capacidad, y la ruta de ficha con precio está
 * restringida), así que se mantiene aquí a partir de la ficha de Vulcano. Los ROUTERS sí traen el
 * precio dinámico en `listModels` (→ `catalog_cost`), por lo que no necesitan esta tabla.
 */
// Verificado contra la ficha de cada modelo en el MCP de Vulcano (vulcano_get_model, mcp__plugin_it-tools_vulcano)
// el 2026-12-13.
export const BASE_VIDEO_COST_PER_SECOND: Record<string, number> = {
  grok_imagine_video_15: 0.08,
  grok_imagine_video_15_lite: 0.02,
  veo_3: 0.4, // Google Veo 3.1 Standard
  veo_3_fast: 0.15, // Google Veo 3.1 Fast
};

/** Coste de componer el fotograma inicial de un plano (Nano Banana 3 vía Wiro, 2K). */
export const FRAME_IMAGE_COST_USD = 0.0336;

/**
 * Precio de catálogo de Nano Banana 3 (Wiro, `google/nano-banana-3`) por resolución. Verificado con
 * `POST /Tool/Detail` real (solo lectura, gratis, sin generar nada) el 2026-12-14 → campo
 * `dynamicprice`: 1K 0.0336, 2K 0.0504, 4K 0.1134, 8K 0.3402 USD/imagen (`priceMethod:"per-run"`).
 * OJO: el coste REAL observado en 2K (ver un job real vía Vulcano) fue 0.0504 USD, 1.5× el precio de
 * catálogo de 2K (0.0336, el mismo número que `FRAME_IMAGE_COST_USD` de arriba) — el catálogo
 * infravalora el coste real de este modelo. No hay ninguna llamada de pago hecha en 4K todavía, así
 * que `NANO_BANANA_3_4K_ESTIMATED_COST_USD` aplica ese mismo factor ~1.5× al catálogo de 4K como
 * ESTIMACIÓN conservadora (no un coste observado): 0.1134 × 1.5 ≈ 0.17.
 */
export const NANO_BANANA_3_4K_CATALOG_COST_USD = 0.1134;
/** ESTIMADO (no observado en una llamada real): ver nota de `NANO_BANANA_3_4K_CATALOG_COST_USD`. */
export const NANO_BANANA_3_4K_ESTIMATED_COST_USD = 0.17;
/**
 * Máximo de imágenes de referencia de Nano Banana 3, verificado en el mismo `Tool/Detail`
 * (`inputImage.maxinputlength`): 14 en total — hasta 10 de objetos + hasta 4 de personajes para
 * mantener su identidad consistente (ver `readme` del modelo). No es una estimación.
 */
export const NANO_BANANA_3_MAX_REFERENCE_IMAGES = 14;

/**
 * Precio por segundo (USD) de los modelos del registro R2V (`src/lib/r2v/registry.ts`), para que
 * `estimateShotCost` pueda sumarlo igual que hace hoy con `BASE_VIDEO_COST_PER_SECOND`. `null` =
 * precio no confirmado contra una fuente pública/fiable (ver `verified`/`notes` de cada entrada del
 * registro); no inventar un número ahí.
 */
// Verificado el 2026-12-13 y 2026-12-15: ver `src/lib/r2v/registry.ts` (campo `verifiedSources` de
// cada entrada) para la fuente exacta de cada precio.
export const R2V_PRICE_PER_SECOND: Record<string, number | null> = {
  grok_imagine_video_15_xai_direct: 0.08, // https://docs.grok.com/docs/models — tabla de precios, $0.080/sec.
  grok_imagine_video_15_vulcano: 0.08, // Mismo modelo que xai_direct, mismo precio (vulcano_get_guide, 15-12-2026).
  minimax_h3_imagerouter: null, // Catálogo de Vulcano: output 0.65 USD, unidad (¿por vídeo? ¿por segundo?) sin confirmar.
  seedance_25_imagerouter: null, // Catálogo de Vulcano: output 1.2 USD, unidad sin confirmar; medido 4s/480p ≈ 0.43 USD.
  seedance_25_wiro_direct: 0.23, // Coste real observado vía Vulcano (usage.total_cost), no un precio publicado por Wiro.
  seedance_25_vulcano_wiro: 0.23, // Actualizado 15-12-2026: mismo modelo, mismo coste (vulcano_get_guide).
  muse_video_2_vulcano_wiro: 0.08, // Medido 22-12-2026: 4 s a 720p = 0,32 USD (usage.total_cost).
  seedance_25_vulcano_openrouter: 0.23, // Como Wiro a 720p; medido 15-12-2026: 4 s a 480p = 0,415 USD.
};
