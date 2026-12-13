/**
 * Publicación de una serie como enlace público compartible.
 *
 * Extraído de `POST /api/series/[id]/export` para que la ruta HTTP y la tool `export_share` del
 * Director llamen exactamente a la misma lógica (sin duplicarla): construye el HTML interactivo
 * autocontenido (snapshot) y lo sube al almacenamiento público (S3 si está configurado).
 * NO genera vídeo ni gasta en proveedores: solo empaqueta las URLs de clips ya existentes.
 */
import { randomUUID } from "crypto";
import type { Repo } from "@/lib/repo";
import { buildShareHtml } from "@/lib/share/export-html";
import { putPublicObject, storageEnabled, s3Configured, ensurePublicUrl } from "@/lib/storage";

export interface PublishSeriesResult {
  ok: true;
  url: string;
  title: string;
  cover: string | null;
  token: string;
  reachableCount: number;
  nodesWithoutClips: unknown;
  public: boolean;
}

export interface PublishSeriesError {
  ok: false;
  status: number;
  error: string;
}

/** Publica (o republica) la serie `seriesId` como HTML estático y devuelve el enlace. */
export async function publishSeries(repo: Repo, seriesId: string): Promise<PublishSeriesResult | PublishSeriesError> {
  const graph = await repo.getGraph(seriesId);
  if (!graph) return { ok: false, status: 404, error: "serie no encontrada" };

  if (!storageEnabled()) {
    return { ok: false, status: 400, error: "No hay almacenamiento configurado para publicar el export." };
  }

  // Token aleatorio inadivinable; la URL es pública pero no listable.
  const token = randomUUID().replace(/-/g, "").slice(0, 16);
  try {
    // La portada puede ser una ruta local (/assets/…). Para que se vea en el HTML alojado en S3,
    // la subimos al CDN y usamos la URL absoluta.
    if (graph.series?.cover_url) {
      graph.series.cover_url = (await ensurePublicUrl(graph.series.cover_url, "share-cover")) ?? graph.series.cover_url;
    }
    const built = buildShareHtml(graph);
    const key = `share/${seriesId}/${token}/index.html`;
    const url = await putPublicObject(key, built.html, "text/html; charset=utf-8");
    const { title, cover, nodesWithoutClips, reachableCount } = built;
    return {
      ok: true,
      url,
      title,
      cover,
      token,
      reachableCount,
      nodesWithoutClips,
      public: s3Configured(),
    };
  } catch (e) {
    console.error("[publish] fallo:", e);
    return { ok: false, status: 500, error: (e as Error).message || "fallo al exportar" };
  }
}
