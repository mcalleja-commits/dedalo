/**
 * GET /api/providers/buzzy/status
 * Devuelve el estado de la conexión de Buzzy (conectado/desconectado, account).
 * NO devuelve tokens (secreto).
 */

import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const repo = getRepo();
  const auth = await repo.getProviderAuth("buzzy");

  if (!auth?.tokens) {
    return Response.json({ connected: false });
  }

  return Response.json({
    connected: true,
    account: auth.account ?? undefined,
  });
}
