import { getXaiVoicesLive, toApiCatalog } from "@/lib/voices-xai-live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/voices/xai — Catálogo vivo de voces de Grok (xAI TTS): Vulcano + análisis estático, con
 * fallback automático si Vulcano no responde. Usado por `CharacterCard.tsx` para listar las voces de
 * catálogo del bloque «Voz en Grok (xai)», filtradas y rankeadas por sexo y descripción del personaje.
 */
export async function GET() {
  try {
    return Response.json(toApiCatalog(await getXaiVoicesLive()));
  } catch (e) {
    console.error("[api/voices/xai] Error al obtener voces:", e);
    return Response.json({ error: "No se pudo obtener el catálogo de voces de Grok" }, { status: 500 });
  }
}
