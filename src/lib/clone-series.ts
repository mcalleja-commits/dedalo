/**
 * Clona una serie: ficha de la serie (estilo visual incluido), personajes con sus referencias y voces,
 * localizaciones, objetos, variables, temporadas, guion (episodios y decisiones) e idiomas/traducciones.
 *
 * NO copia lo producido: planos, líneas, clips, montajes, fotogramas, memorias de escena, jobs, chat.
 * Las URLs de imágenes y voces se comparten con la serie original (no se duplican en S3).
 * Va por el Repo, así que vale para los dos backends (JSON y MySQL).
 */
import { getRepo } from "@/lib/repo";
import type { Series, StoryNode } from "@/lib/types";

export interface CloneSeriesOptions {
  /** Título de la copia; por defecto «<título> (copia)». */
  title?: string;
  /** Solo estos códigos de episodio (p. ej. ["N1"]); por defecto, todos. Las decisiones solo se copian si sus dos extremos están. */
  node_codes?: string[];
  /** Cambios sobre la ficha de la serie copiada (p. ej. visual_style). */
  series_patch?: Partial<Series>;
}

export interface CloneSeriesResult {
  series: Series;
  counts: Record<string, number>;
  id_map: Record<string, string>;
}

/** Campos de sistema que nunca se copian. */
const SYSTEM = ["id", "series_id", "created_at", "updated_at", "created_by", "updated_by"] as const;
/** Lo producido de un episodio: se queda en la serie original. */
const NODE_PRODUCTION = ["clip_video_url", "frame_image_url", "montage", "continuity_sheets", "scene_memories"] as const;

function strip<T extends object>(row: T, extra: readonly string[] = []): Partial<T> {
  const out: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const k of [...SYSTEM, ...extra]) delete out[k];
  return out as Partial<T>;
}

export async function cloneSeries(sourceId: string, opts: CloneSeriesOptions = {}): Promise<CloneSeriesResult> {
  const repo = getRepo();
  const src = await repo.getSeries(sourceId);
  if (!src) throw new Error(`serie ${sourceId} no encontrada`);

  const map: Record<string, string> = {};
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);

  // Serie
  const title = opts.title?.trim() || `${src.title} (copia)`;
  const created = await repo.createSeries({ title });
  const series = await repo.updateSeries(created.id, {
    ...strip(src),
    title,
    status: "writing",
    ...(opts.series_patch ?? {}),
  } as Partial<Series>);
  map[src.id] = series.id;

  // Personajes + referencias visuales
  for (const c of await repo.listCharacters(sourceId)) {
    const nc = await repo.createCharacter({ series_id: series.id, name: c.name });
    await repo.updateCharacter(nc.id, strip(c));
    map[c.id] = nc.id;
    bump("characters");
    for (const r of await repo.listCharacterRefs(c.id)) {
      await repo.createCharacterRef({ character_id: nc.id, kind: r.kind, url: r.url, note: r.note ?? null });
      bump("character_refs");
    }
  }

  // Localizaciones, objetos, variables, temporadas
  for (const l of await repo.listLocations(sourceId)) {
    const nl = await repo.createLocation({ series_id: series.id, name: l.name });
    await repo.updateLocation(nl.id, strip(l));
    map[l.id] = nl.id;
    bump("locations");
  }
  for (const p of await repo.listProps(sourceId)) {
    const np = await repo.createProp({ series_id: series.id, name: p.name });
    await repo.updateProp(np.id, strip(p));
    map[p.id] = np.id;
    bump("props");
  }
  for (const v of await repo.listVariables(sourceId)) {
    const nv = await repo.createVariable({ series_id: series.id, name: v.name });
    await repo.updateVariable(nv.id, strip(v));
    map[v.id] = nv.id;
    bump("variables");
  }
  for (const s of await repo.listSeasons(sourceId)) {
    const ns = await repo.createSeason({ series_id: series.id, number: s.number, kind: s.kind });
    await repo.updateSeason(ns.id, strip(s));
    map[s.id] = ns.id;
    bump("seasons");
  }

  // Guion: episodios y decisiones
  const wanted = opts.node_codes?.length ? new Set(opts.node_codes) : null;
  const nodes = (await repo.listNodes(sourceId)).filter((n) => !wanted || wanted.has(n.code));
  for (const n of nodes) {
    const nn = await repo.createNode({ series_id: series.id, code: n.code });
    const patch = strip(n, NODE_PRODUCTION) as Partial<StoryNode>;
    patch.location_id = n.location_id ? map[n.location_id] ?? null : null;
    patch.season_id = n.season_id ? map[n.season_id] ?? null : null;
    if (wanted && wanted.size === 1) patch.is_start = true;
    await repo.updateNode(nn.id, patch);
    map[n.id] = nn.id;
    bump("nodes");
  }
  for (const ch of await repo.listChoices(sourceId)) {
    const from = map[ch.from_node_id];
    const to = map[ch.to_node_id];
    if (!from || !to) continue;
    const nch = await repo.createChoice({ series_id: series.id, from_node_id: from, to_node_id: to, label: ch.label });
    await repo.updateChoice(nch.id, { ...strip(ch), from_node_id: from, to_node_id: to });
    bump("choices");
  }

  // Idiomas y traducciones (de las entidades copiadas)
  for (const sl of await repo.listSeriesLanguages(sourceId)) {
    // El doblaje no se copia: solo el idioma y su portada.
    await repo.upsertSeriesLanguage(series.id, sl.lang, {
      role: sl.role, cover_url: sl.cover_url ?? null, cover_source_url: sl.cover_source_url ?? null, cover_title_text: sl.cover_title_text ?? null,
    });
    bump("series_languages");
  }
  for (const t of await repo.listTranslations(sourceId)) {
    const entityId = map[t.entity_id];
    if (!entityId) continue;
    const rest = strip(t, ["updated_at"]) as Record<string, unknown>;
    await repo.upsertTranslation({ ...(rest as object), series_id: series.id, entity_id: entityId } as Parameters<typeof repo.upsertTranslation>[0]);
    bump("translations");
  }

  await repo.appendAudit({
    series_id: series.id,
    action: "create",
    entity: "series",
    entity_id: series.id,
    details: { cloned_from: sourceId, counts },
  });

  return { series, counts, id_map: map };
}
