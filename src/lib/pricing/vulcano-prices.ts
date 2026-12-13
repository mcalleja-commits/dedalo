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
