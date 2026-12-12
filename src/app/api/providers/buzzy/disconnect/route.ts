/**
 * POST /api/providers/buzzy/disconnect
 * Borra la credencial de Buzzy (revoca el acceso).
 */

import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const repo = getRepo();
  await repo.deleteProviderAuth("buzzy");

  return Response.json({ ok: true });
}
