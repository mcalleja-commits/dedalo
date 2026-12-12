/**
 * GET /api/providers/capabilities
 * Devuelve las capacidades de todos los proveedores disponibles (para UI de selección).
 */

import { listAllProviderCapabilities } from "@/lib/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const capabilities = await listAllProviderCapabilities();
  return Response.json(capabilities);
}
