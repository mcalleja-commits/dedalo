import { getRepo } from "@/lib/repo";
import { localizeSeries } from "@/lib/i18n/localize";
import { canonicalLang } from "@/lib/dub/text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/catalog?lang=fr-FR[&all=1]
 * Series disponibles en un idioma (para la portada del portal): las PUBLICADAS en ese idioma (con `all=1`,
 * también las no publicadas, para previsualizar). Cada una con su ficha y portada en ese idioma; el detalle
 * completo está en /api/series/<id>/catalog?lang=….
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const raw = url.searchParams.get("lang");
  if (!raw) return Response.json({ error: "falta ?lang= (BCP-47, p. ej. fr-FR)" }, { status: 400 });
  const lang = canonicalLang(raw) ?? raw;
  const all = url.searchParams.get("all") === "1";
  const repo = getRepo();
  // Series con fila en ese idioma + series antiguas cuyo original es ese idioma (sin fila todavía).
  const rows = await repo.listLanguageVersions(lang);
  const ids = new Set(rows.map((r) => r.series_id));
  for (const s of await repo.listSeries()) if (s.language === lang) ids.add(s.id);
  const items = [];
  for (const sid of ids) {
    const graph = await repo.getGraph(sid);
    if (!graph) continue;
    const loc = localizeSeries(graph, lang);
    if (!loc || (!all && !loc.published)) continue;
    items.push({
      series_id: loc.series_id,
      lang: loc.lang,
      role: loc.role,
      published: loc.published,
      title: loc.title,
      logline: loc.logline,
      genre: loc.genre,
      cover_url: loc.cover_url,
      age_rating: loc.age_rating,
      episodes: loc.episodes.length,
      episodes_with_video: loc.episodes.filter((e) => e.video_url && e.video_lang === lang).length,
      missing: loc.missing.length,
    });
  }
  return Response.json({ lang, series: items });
}
