import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();
  const graph = await repo.getGraph(id);
  if (!graph) return Response.json({ error: "serie no encontrada" }, { status: 404 });
  return Response.json(graph);
}
