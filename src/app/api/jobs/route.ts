/**
 * GET /api/jobs?seriesId=<id>
 *
 * Devuelve los jobs de un proyecto (seriesId). Permite al hook de polling verificar
 * si hay jobs activos antes de disparar el tick.
 */

import { getRepo } from "@/lib/repo";
import type { Job } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const seriesId = url.searchParams.get("seriesId");

  if (!seriesId) {
    return Response.json({ ok: false, error: "seriesId requerido" }, { status: 400 });
  }

  try {
    const repo = getRepo();
    const jobs: Job[] = await repo.listJobs(seriesId);

    return Response.json({ ok: true, jobs });
  } catch (error) {
    console.error("[GET /api/jobs] Error:", error);
    return Response.json({ ok: false, error: String(error) }, { status: 500 });
  }
}
