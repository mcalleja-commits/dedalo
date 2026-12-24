import { getRepo } from "@/lib/repo";
import type { Series, StoryNode, Season } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resumen ligero de una serie para la biblioteca («Mis creaciones»): recuentos y una imagen de
 * reserva. Campo opcional y añadido: quien solo lea `series[i]` como `Series` sigue funcionando igual.
 */
export interface SeriesSummary {
  /** Episodios escritos (nodos del grafo). */
  episodes: number;
  /** Episodios con el montaje final ya hecho (`montage.output.url`). */
  montaged: number;
  /** Temporadas (serie lineal). Los actos de un film interactivo no cuentan. */
  seasons: number;
  /** Finales (film interactivo). */
  endings: number;
  /** Imagen para la tarjeta si la serie no tiene portada: el primer fotograma de un episodio. */
  poster_url: string | null;
  /** Última actividad: lo más reciente entre la serie, sus episodios y sus temporadas. */
  last_activity_at: string;
}

export type SeriesListItem = Series & { summary?: SeriesSummary };

function summarize(series: Series, nodes: StoryNode[], seasons: Season[]): SeriesSummary {
  let last = series.updated_at;
  for (const r of [...nodes, ...seasons]) if (r.updated_at && r.updated_at > last) last = r.updated_at;
  const byCode = [...nodes].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const poster = (byCode.find((n) => n.is_start && n.frame_image_url) ?? byCode.find((n) => n.frame_image_url))?.frame_image_url ?? null;
  return {
    episodes: nodes.length,
    montaged: nodes.filter((n) => !!n.montage?.output?.url).length,
    seasons: seasons.filter((s) => s.kind === "season").length,
    endings: nodes.filter((n) => n.is_ending).length,
    poster_url: poster,
    last_activity_at: last,
  };
}

async function fallbackPoster(seriesId: string, nodes: StoryNode[]): Promise<string | null> {
  const repo = getRepo();
  const order = new Map([...nodes].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((n, i) => [n.id, i]));
  const shots = (await repo.listShots(seriesId))
    .filter((sh) => !!sh.start_frame_url)
    .sort((a, b) => (order.get(a.node_id) ?? 1e9) - (order.get(b.node_id) ?? 1e9) || a.order_index - b.order_index);
  if (shots[0]?.start_frame_url) return shots[0].start_frame_url;
  const chars = await repo.listCharacters(seriesId);
  return chars.find((c) => !!c.base_image_url)?.base_image_url ?? null;
}

export async function GET() {
  const repo = getRepo();
  const list = await repo.listSeries();
  const series: SeriesListItem[] = await Promise.all(
    list.map(async (s) => {
      try {
        const [nodes, seasons] = await Promise.all([repo.listNodes(s.id), repo.listSeasons(s.id)]);
        const summary = summarize(s, nodes, seasons);
        // Sin portada ni fotograma de episodio: el primer fotograma de un clip o la ficha de un personaje.
        if (!s.cover_url && !summary.poster_url) summary.poster_url = await fallbackPoster(s.id, nodes);
        return { ...s, summary };
      } catch {
        // Si el resumen falla, la serie sale igual (sin recuentos): la biblioteca no se rompe.
        return s;
      }
    }),
  );
  return Response.json({ series });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { title?: string };
  const repo = getRepo();
  const s = await repo.createSeries({ title: body.title?.trim() || "Serie sin título", status: "writing" });
  return Response.json({ series: s });
}
