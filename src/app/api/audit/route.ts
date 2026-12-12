import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/audit?seriesId=xxx&limit=100
 * Devuelve el log de auditoría de una serie (create/update/delete).
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const seriesId = searchParams.get("seriesId");
  const limitStr = searchParams.get("limit");
  const limit = limitStr ? parseInt(limitStr, 10) : 100;

  if (!seriesId) {
    return Response.json({ error: "seriesId es obligatorio" }, { status: 400 });
  }

  const repo = getRepo();
  const entries = await repo.listAudit(seriesId, limit);
  return Response.json({ audit: entries });
}
