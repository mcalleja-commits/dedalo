import { getRepo } from "@/lib/repo";
import { publishSeries } from "@/lib/share/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/series/[id]/export
 * Genera los HTML interactivos autocontenidos (snapshot) de la serie, uno por idioma más una raíz que elige
 * el idioma del navegador, los sube al almacenamiento público (S3 si está configurado) y devuelve
 * `{ ok, url (raíz), urls: [{lang, locale, url}], missing (lo que falta por idioma), title, cover, token,
 * reachableCount, nodesWithoutClips, public }`. NO genera vídeo ni gasta en proveedores:
 * solo empaqueta las URLs de clips ya existentes. Lógica en `src/lib/share/publish.ts` (compartida con
 * la tool `export_share` del Director).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();
  const result = await publishSeries(repo, id);
  if (!result.ok) return Response.json({ ok: false, error: result.error }, { status: result.status });
  return Response.json(result);
}
