import { getRepo } from "@/lib/repo";
import { localizeSeries } from "@/lib/i18n/localize";
import { canonicalLang } from "@/lib/dub/text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/series/[id]/catalog?lang=fr-FR[&fallback_video=0]
 * La serie entera en un idioma, como la ve el espectador del portal: ficha, portada, temporadas, episodios
 * (vídeo de ese idioma y sus subtítulos) y opciones. Sin `lang`, el original. Lo que no está en ese idioma
 * sale en el original y va en `missing` (ver `lib/i18n/localize.ts`). 404 si la serie no tiene ese idioma.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const graph = await getRepo().getGraph(id);
  if (!graph) return Response.json({ error: "serie no encontrada" }, { status: 404 });
  const raw = url.searchParams.get("lang");
  const lang = raw ? (canonicalLang(raw) ?? raw) : graph.series.language;
  const out = localizeSeries(graph, lang, { fallbackVideo: url.searchParams.get("fallback_video") !== "0" });
  if (!out) {
    const langs = [graph.series.language, ...(graph.languages ?? []).filter((l) => l.role === "dub").map((l) => l.lang)];
    return Response.json({ error: `la serie no está en ${lang}`, languages: [...new Set(langs)] }, { status: 404 });
  }
  return Response.json(out);
}
