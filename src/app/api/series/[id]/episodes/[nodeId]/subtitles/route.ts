import { getRepo } from "@/lib/repo";
import { canonicalLang } from "@/lib/dub/text";
import { subtitleCues, toWebVtt } from "@/lib/i18n/subtitles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/series/[id]/episodes/[nodeId]/subtitles?video=fr-FR&lang=fr-FR[&format=json]
 * Pista de subtítulos del episodio en WebVTT: tiempos del vídeo en `video` (idioma del audio; por defecto
 * el original) y texto en `lang` (por defecto, el del vídeo). Original con subtítulos en francés:
 * `video=<original>&lang=fr-FR`. Ver `lib/i18n/subtitles.ts`.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; nodeId: string }> }) {
  const { id, nodeId } = await params;
  const url = new URL(req.url);
  const repo = getRepo();
  const [series, node] = await Promise.all([repo.getSeries(id), repo.getNode(nodeId)]);
  if (!series || !node || node.series_id !== id) return Response.json({ error: "episodio no encontrado" }, { status: 404 });
  const norm = (v: string | null) => (v ? (canonicalLang(v) ?? v) : null);
  const videoLang = norm(url.searchParams.get("video")) ?? series.language;
  const subLang = norm(url.searchParams.get("lang")) ?? videoLang;
  if (videoLang !== series.language && !node.montage?.outputs?.[videoLang]) {
    return Response.json({ error: `el episodio no está montado en ${videoLang}` }, { status: 404 });
  }
  const lines = (await repo.listLines(id)).filter((l) => l.node_id === nodeId);
  const { cues, missing } = subtitleCues(node, lines, { videoLang, subLang, originalLang: series.language });
  if (url.searchParams.get("format") === "json") return Response.json({ video: videoLang, lang: subLang, cues, missing });
  return new Response(toWebVtt(cues), {
    headers: {
      "content-type": "text/vtt; charset=utf-8",
      "x-dedalo-missing": String(missing),
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    },
  });
}
