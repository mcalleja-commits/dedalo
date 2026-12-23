/**
 * Temporadas (serie lineal) y actos (film interactivo). Funciones puras, sin repo: las usan los dos
 * backends de datos, el Director y la interfaz. Ver `Season` en `./types` y la migración 0016.
 */
import type { Choice, Season, SeasonKind, Series, SeriesFormat, StoryNode } from "./types";

/** Qué agrupa a los episodios según el formato: temporadas en la lineal, actos en la interactiva. */
export function seasonKindFor(format: SeriesFormat): SeasonKind {
  return format === "linear" ? "season" : "act";
}

/** «Temporada» / «Acto» (con mayúscula), o en minúscula con `lower`. */
export function seasonNoun(kind: SeasonKind, lower = false): string {
  const s = kind === "season" ? "Temporada" : "Acto";
  return lower ? s.toLowerCase() : s;
}

/** «Serie lineal» / «Film interactivo». */
export function formatLabel(format: SeriesFormat): string {
  return format === "linear" ? "Serie lineal" : "Film interactivo";
}

/** «Temporada 2 · El torneo» / «Acto 1». */
export function seasonLabel(season: Pick<Season, "kind" | "number" | "title">): string {
  const base = `${seasonNoun(season.kind)} ${season.number}`;
  const t = season.title?.trim();
  return t && t.toLowerCase() !== base.toLowerCase() ? `${base} · ${t}` : base;
}

export function sortSeasons<T extends Pick<Season, "kind" | "number">>(seasons: T[]): T[] {
  return [...seasons].sort((a, b) => (a.kind === b.kind ? a.number - b.number : a.kind === "season" ? -1 : 1));
}

/**
 * Orden de lectura de los episodios: sigue la cadena desde el de inicio (o los que no tienen
 * entrada) en anchura, por orden de las decisiones. Los que no se alcanzan van al final, por código.
 * En una serie lineal es exactamente E1 → E2 → … ; en una interactiva, un orden razonable del grafo.
 */
export function readingOrder(nodes: StoryNode[], choices: Choice[]): StoryNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, Choice[]>();
  const indeg = new Map<string, number>();
  for (const c of choices) {
    if (!byId.has(c.from_node_id) || !byId.has(c.to_node_id)) continue;
    (out.get(c.from_node_id) ?? out.set(c.from_node_id, []).get(c.from_node_id)!).push(c);
    indeg.set(c.to_node_id, (indeg.get(c.to_node_id) ?? 0) + 1);
  }
  for (const list of out.values()) list.sort((a, b) => a.order_index - b.order_index);
  const byCode = (a: StoryNode, b: StoryNode) => a.code.localeCompare(b.code, undefined, { numeric: true });
  const starts = nodes.filter((n) => n.is_start);
  const roots = (starts.length ? starts : nodes.filter((n) => !indeg.get(n.id))).sort(byCode);
  const seen = new Set<string>();
  const order: StoryNode[] = [];
  const queue = [...roots];
  while (queue.length) {
    const n = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    order.push(n);
    for (const c of out.get(n.id) ?? []) {
      const next = byId.get(c.to_node_id);
      if (next && !seen.has(next.id)) queue.push(next);
    }
  }
  for (const n of [...nodes].sort(byCode)) if (!seen.has(n.id)) order.push(n);
  return order;
}

/** Episodios de una temporada en orden: por `episode_number` y, sin él, por orden de lectura. */
export function seasonEpisodes(seasonId: string, nodes: StoryNode[], choices: Choice[]): StoryNode[] {
  const reading = readingOrder(nodes, choices);
  const pos = new Map(reading.map((n, i) => [n.id, i]));
  return nodes
    .filter((n) => n.season_id === seasonId)
    .sort((a, b) => {
      const ea = a.episode_number ?? Number.POSITIVE_INFINITY;
      const eb = b.episode_number ?? Number.POSITIVE_INFINITY;
      return ea !== eb ? ea - eb : (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0);
    });
}

/**
 * Etiqueta corta del episodio para la interfaz y el Director: «T2·E3» en una serie lineal con
 * temporadas; el código tal cual en el resto (E1, E3A, FINAL_A…).
 */
export function episodeLabel(node: Pick<StoryNode, "code" | "season_id" | "episode_number">, seasons: Season[]): string {
  const s = node.season_id ? seasons.find((x) => x.id === node.season_id) : undefined;
  if (s?.kind === "season" && node.episode_number) return `T${s.number}·E${node.episode_number}`;
  return node.code;
}

/** Siguiente número libre de temporada/acto. */
export function nextSeasonNumber(seasons: Season[], kind: SeasonKind): number {
  return seasons.filter((s) => s.kind === kind).reduce((m, s) => Math.max(m, s.number), 0) + 1;
}

/** Siguiente número de episodio dentro de una temporada. */
export function nextEpisodeNumber(seasonId: string, nodes: StoryNode[]): number {
  return nodes.filter((n) => n.season_id === seasonId).reduce((m, n) => Math.max(m, n.episode_number ?? 0), 0) + 1;
}

/** Último episodio de una temporada (el de mayor número, o el último en orden de lectura). */
export function lastEpisodeOfSeason(seasonId: string, nodes: StoryNode[], choices: Choice[]): StoryNode | null {
  const eps = seasonEpisodes(seasonId, nodes, choices);
  return eps.length ? eps[eps.length - 1] : null;
}

/**
 * Migración de una serie lineal antigua (sin temporadas) a «Temporada 1»: devuelve qué hay que crear y
 * asignar, o null si no hace falta (no es lineal, no tiene episodios o ya tiene temporadas). La aplican
 * el backend JSON al cargar (en memoria) y la migración SQL 0016 en MySQL.
 */
export function planLinearSeasonMigration(
  series: Pick<Series, "id" | "format" | "episode_count">,
  seasons: Season[],
  nodes: StoryNode[],
  choices: Choice[],
): { season: Pick<Season, "id" | "series_id" | "kind" | "number" | "title" | "episode_count" | "status">; episodes: { node_id: string; episode_number: number }[] } | null {
  if (series.format !== "linear") return null;
  const own = nodes.filter((n) => n.series_id === series.id);
  if (own.length === 0) return null;
  if (seasons.some((s) => s.series_id === series.id && s.kind === "season")) return null;
  const order = readingOrder(own, choices.filter((c) => c.series_id === series.id));
  return {
    season: {
      id: `T1${series.id}`.slice(0, 24),
      series_id: series.id,
      kind: "season",
      number: 1,
      title: "Temporada 1",
      episode_count: series.episode_count ?? null,
      status: "writing",
    },
    episodes: order.map((n, i) => ({ node_id: n.id, episode_number: i + 1 })),
  };
}

/**
 * Bloque «Temporadas» del contexto del Director: el arco y el gancho final de cada temporada, con
 * sus episodios en orden. En un film interactivo, solo recuerda que no tiene temporadas (y los actos,
 * si los hay). Cadena vacía si no hay nada que contar.
 */
export function seasonsFactsBlock(series: Pick<Series, "format">, seasons: Season[], nodes: StoryNode[], choices: Choice[]): string {
  if (series.format !== "linear") {
    const acts = sortSeasons(seasons.filter((s) => s.kind === "act"));
    const head = "\n\n## Estructura\nFilm interactivo: una sola obra con sus finales, SIN temporadas. Si el usuario pide una «temporada 2», explícale que habría que elegir un final canónico o ramificar por cada final, y propón en su lugar ampliar el grafo o una secuela que parta de un final concreto.";
    if (acts.length === 0) return head;
    return `${head}\nActos (solo agrupan episodios; las decisiones pueden cruzarlos):\n${acts
      .map((a) => `- ${seasonLabel(a)}: ${nodes.filter((n) => n.season_id === a.id).map((n) => n.code).join(", ") || "(sin episodios)"}`)
      .join("\n")}`;
  }
  const list = sortSeasons(seasons.filter((s) => s.kind === "season"));
  if (list.length === 0) return "";
  const blocks = list.map((s) => {
    const eps = seasonEpisodes(s.id, nodes, choices);
    const lines = [`- **${seasonLabel(s)}** (${s.status}; ${eps.length}${s.episode_count ? `/${s.episode_count}` : ""} episodios)`];
    if (s.logline) lines.push(`  - Logline: ${s.logline}`);
    if (s.arc) lines.push(`  - Arco: ${s.arc}`);
    if (s.finale_hook) lines.push(`  - Gancho final: ${s.finale_hook}`);
    if (eps.length) lines.push(`  - Episodios: ${eps.map((n) => `${episodeLabel(n, seasons)} (${n.code})`).join(" → ")}`);
    return lines.join("\n");
  });
  const loose = nodes.filter((n) => !n.season_id);
  if (loose.length) blocks.push(`- Sin temporada: ${loose.map((n) => n.code).join(", ")}`);
  return (
    "\n\n## Temporadas\nSerie lineal organizada en temporadas. Cada temporada es un arco con su propio gancho final; " +
    "la siguiente arranca donde acabó la anterior. Personajes, voces, localizaciones, objetos, estilo y música son de la serie: reutilízalos.\n" +
    blocks.join("\n")
  );
}
