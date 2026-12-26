/**
 * Publicación de una serie como enlace público compartible.
 *
 * Extraído de `POST /api/series/[id]/export` para que la ruta HTTP y la tool `export_share` del
 * Director llamen exactamente a la misma lógica (sin duplicarla): construye los HTML interactivos
 * autocontenidos (snapshot), uno por idioma, y los sube al almacenamiento público (S3 si está configurado):
 * - `share/<seriesId>/<token>/<locale>/index.html`: la serie en ese idioma (ver `export-html.ts`);
 * - `share/<seriesId>/<token>/index.html`: la raíz, que elige el idioma del navegador y redirige.
 * NO genera vídeo ni gasta en proveedores: solo empaqueta las URLs de clips ya existentes.
 */
import { randomUUID } from "crypto";
import type { Repo } from "@/lib/repo";
import { buildShareSite, type ShareLanguageGaps } from "@/lib/share/export-html";
import { putPublicObject, storageEnabled, s3Configured, ensurePublicUrl } from "@/lib/storage";

export interface PublishSeriesResult {
  ok: true;
  /** La raíz del enlace (elige idioma); es la que se comparte. */
  url: string;
  /** Enlace directo de cada idioma, el original primero. */
  urls: { lang: string; locale: string; url: string }[];
  /** Idiomas a los que les falta algo (vídeo doblado, subtítulos, textos o portada): se ve el original. */
  missing: ShareLanguageGaps[];
  title: string;
  cover: string | null;
  token: string;
  reachableCount: number;
  nodesWithoutClips: string[];
  public: boolean;
}

export interface PublishSeriesError {
  ok: false;
  status: number;
  error: string;
}

/** Publica (o republica) la serie `seriesId` como HTML estáticos y devuelve los enlaces. */
export async function publishSeries(repo: Repo, seriesId: string): Promise<PublishSeriesResult | PublishSeriesError> {
  const graph = await repo.getGraph(seriesId);
  if (!graph) return { ok: false, status: 404, error: "serie no encontrada" };

  if (!storageEnabled()) {
    return { ok: false, status: 400, error: "No hay almacenamiento configurado para publicar el export." };
  }

  // Token aleatorio inadivinable; la URL es pública pero no listable.
  const token = randomUUID().replace(/-/g, "").slice(0, 16);
  try {
    // Las portadas (la original y las de cada idioma) pueden ser rutas locales (/assets/…). Para que se
    // vean en el HTML alojado en S3, se suben al CDN (una vez cada una) y se usa la URL absoluta.
    const uploaded = new Map<string, Promise<string | null>>();
    const publicUrl = (u: string) => {
      if (!uploaded.has(u)) uploaded.set(u, ensurePublicUrl(u, "share-cover"));
      return uploaded.get(u)!;
    };
    if (graph.series?.cover_url) graph.series.cover_url = (await publicUrl(graph.series.cover_url)) ?? graph.series.cover_url;
    if (graph.languages?.length) {
      graph.languages = await Promise.all(
        graph.languages.map(async (l) => (l.cover_url ? { ...l, cover_url: (await publicUrl(l.cover_url)) ?? l.cover_url } : l)),
      );
    }

    const site = buildShareSite(graph);
    const base = `share/${seriesId}/${token}`;
    const html = "text/html; charset=utf-8";
    const urls = await Promise.all(
      site.pages.map(async (p) => ({ lang: p.lang, locale: p.locale, url: await putPublicObject(`${base}/${p.locale}/index.html`, p.html, html) })),
    );
    const url = await putPublicObject(`${base}/index.html`, site.rootHtml, html);
    return {
      ok: true,
      url,
      urls,
      missing: site.pages.flatMap((p) => (p.gaps ? [p.gaps] : [])),
      title: site.title,
      cover: site.cover,
      token,
      reachableCount: site.reachableCount,
      nodesWithoutClips: site.nodesWithoutClips,
      public: s3Configured(),
    };
  } catch (e) {
    console.error("[publish] fallo:", e);
    return { ok: false, status: 500, error: (e as Error).message || "fallo al exportar" };
  }
}
