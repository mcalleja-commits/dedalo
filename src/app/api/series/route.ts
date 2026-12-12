import { getRepo } from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const repo = getRepo();
  const series = await repo.listSeries();
  return Response.json({ series });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { title?: string };
  const repo = getRepo();
  const s = await repo.createSeries({ title: body.title?.trim() || "Serie sin título", status: "writing" });
  return Response.json({ series: s });
}
