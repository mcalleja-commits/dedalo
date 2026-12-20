import { getRepo } from "@/lib/repo";
import { qaShot } from "@/lib/scene-qa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * QA de la escena de UN clip (botón «Revisar escena» del editor): comprobaciones fijas + revisión de
 * coherencia con un modelo de texto (ver `src/lib/scene-qa.ts`). Guarda la revisión en el plano; si el
 * clip no cambió desde la última, la reutiliza (salvo `force`). Nunca genera vídeo.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; shotId: string }> }): Promise<Response> {
  const { id: seriesId, shotId } = await params;
  let force = false;
  try {
    force = Boolean(((await req.json()) as { force?: boolean } | null)?.force);
  } catch {
    force = false;
  }
  const repo = getRepo();
  const graph = await repo.getGraph(seriesId);
  if (!graph) return Response.json({ error: "Serie no encontrada." }, { status: 404 });
  const shot = graph.shots.find((s) => s.id === shotId);
  if (!shot) return Response.json({ error: "Plano no encontrado." }, { status: 404 });
  const qa = await qaShot({ graph, shot, review: "run", force, updateShot: (id, patch) => repo.updateShot(id, patch) });
  return Response.json(qa);
}
