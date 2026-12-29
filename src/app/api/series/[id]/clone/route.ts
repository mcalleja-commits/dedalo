import { cloneSeries } from "@/lib/clone-series";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/series/:id/clone — copia la serie (ficha, estilo, personajes, localizaciones, objetos,
 * variables, temporadas, guion e idiomas) sin lo producido. Body opcional:
 * { title?: string, node_codes?: string[], series_patch?: Partial<Series> }.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const res = await cloneSeries(id, {
      title: typeof body.title === "string" ? body.title : undefined,
      node_codes: Array.isArray(body.node_codes) ? body.node_codes.filter((c): c is string => typeof c === "string") : undefined,
      series_patch: body.series_patch && typeof body.series_patch === "object" ? (body.series_patch as Record<string, unknown>) : undefined,
    });
    return Response.json({ ok: true, series_id: res.series.id, title: res.series.title, counts: res.counts });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}
