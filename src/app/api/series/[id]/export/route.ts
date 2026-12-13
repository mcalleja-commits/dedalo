import { getRepo } from "@/lib/repo";
import { buildShareHtml } from "@/lib/share/export-html";
import { putPublicObject, storageEnabled, s3Configured, ensurePublicUrl } from "@/lib/storage";
import { randomUUID } from "crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/series/[id]/export
 * Genera un HTML interactivo autocontenido (snapshot) de la serie, lo sube al almacenamiento público
 * (S3 si está configurado) y devuelve el enlace para compartir. NO genera vídeo ni gasta en proveedores:
 * solo empaqueta las URLs de clips ya existentes.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const repo = getRepo();
  const graph = await repo.getGraph(id);
  if (!graph) return Response.json({ ok: false, error: "serie no encontrada" }, { status: 404 });

  if (!storageEnabled()) {
    return Response.json(
      { ok: false, error: "No hay almacenamiento configurado para publicar el export." },
      { status: 400 },
    );
  }

  let url: string;
  let built;
  // Token aleatorio inadivinable; la URL es pública pero no listable.
  const token = randomUUID().replace(/-/g, "").slice(0, 16);
  try {
    // La portada puede ser una ruta local (/assets/…). Para que se vea en el HTML alojado en S3,
    // la subimos al CDN y usamos la URL absoluta.
    if (graph.series?.cover_url) {
      graph.series.cover_url = (await ensurePublicUrl(graph.series.cover_url, "share-cover")) ?? graph.series.cover_url;
    }
    built = buildShareHtml(graph);
    const key = `share/${id}/${token}/index.html`;
    url = await putPublicObject(key, built.html, "text/html; charset=utf-8");
  } catch (e) {
    console.error("[export] fallo:", e);
    return Response.json({ ok: false, error: (e as Error).message || "fallo al exportar" }, { status: 500 });
  }
  const { title, cover, nodesWithoutClips, reachableCount } = built;

  return Response.json({
    ok: true,
    url,
    title,
    cover,
    token,
    reachableCount,
    nodesWithoutClips, // nodos alcanzables sin ningún clip (se verán como huecos)
    public: s3Configured(), // false => es una URL local (solo sirve en este entorno)
  });
}
