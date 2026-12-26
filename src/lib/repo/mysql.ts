import mysql from "mysql2/promise";
import { withApprovalRules } from "../shot-approval";
import { nanoid } from "nanoid";
import type { Repo } from "./types";
import type {
  Series, Character, SeriesLocation, Prop, Variable, Season, StoryNode, Choice, Shot,
  DialogueLine, CharacterRef, SeriesLanguage, Translation, TranslationEntity, TranslationField, Job, JobBatch, ChatSession, ChatMessage, SeriesGraph, ProviderAuth, AuditEntry,
} from "@/lib/types";
import { ACTIVE_JOB_STATUSES } from "@/lib/types";
import { sortLanguages } from "@/lib/i18n/languages";
import { currentActor } from "@/lib/auth/actor-context";

/** Backend MySQL sobre la BD argo (tablas dedalo_*). Para producción. */

let pool: mysql.Pool | null = null;
function db(): mysql.Pool {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DEDALO_DB_HOST ?? "127.0.0.1",
      port: Number(process.env.DEDALO_DB_PORT ?? 3306),
      user: process.env.DEDALO_DB_USER,
      password: process.env.DEDALO_DB_PASSWORD,
      database: process.env.DEDALO_DB_NAME ?? "argo",
      connectionLimit: 8,
      namedPlaceholders: true,
      charset: "utf8mb4",
    });
  }
  return pool;
}

const id = () => nanoid(16);
const bool = (v: unknown) => Boolean(Number(v));

async function q<T = Record<string, unknown>>(sql: string, params?: Record<string, unknown>): Promise<T[]> {
  const [rows] = await db().query(sql, (params ?? {}) as never);
  return rows as T[];
}

/**
 * Obtiene created_by y updated_by del actor actual.
 * Para insertar en MySQL (create o update).
 */
function auditFields(isCreate: boolean): { created_by?: string | null; updated_by?: string | null } {
  const actor = currentActor();
  const login = actor.login;
  if (isCreate) {
    return { created_by: login, updated_by: login };
  }
  return { updated_by: login };
}

/**
 * Escribe una entrada de auditoría en dedalo_audit.
 */
async function writeAudit(
  action: "create" | "update" | "delete",
  entity: string,
  entityId: string,
  seriesId: string | null,
  details?: Record<string, unknown>
) {
  const actor = currentActor();
  await q(`INSERT INTO dedalo_audit (actor_login, actor_email, action, entity, entity_id, series_id, details)
           VALUES (:actor_login, :actor_email, :action, :entity, :entity_id, :series_id, :details)`, {
    actor_login: actor.login,
    actor_email: actor.correo,
    action,
    entity,
    entity_id: entityId,
    series_id: seriesId,
    details: details ? JSON.stringify(details) : null,
  });
}

function mapSeason(r: Record<string, unknown>): Season {
  return {
    ...r,
    number: Number(r.number),
    episode_count: r.episode_count == null ? null : Number(r.episode_count),
  } as Season;
}
function mapLanguage(r: Record<string, unknown>): SeriesLanguage {
  return { ...r, published: r.published == null ? null : bool(r.published), cost_usd: r.cost_usd == null ? null : Number(r.cost_usd) } as SeriesLanguage;
}
function mapTranslation(r: Record<string, unknown>): Translation {
  return { ...r, edited: r.edited == null ? null : bool(r.edited) } as Translation;
}
function mapNode(r: Record<string, unknown>): StoryNode {
  return {
    ...r,
    is_start: bool(r.is_start),
    is_ending: bool(r.is_ending),
    episode_number: r.episode_number == null ? null : Number(r.episode_number),
    script_doc: typeof r.script_doc === "string" ? JSON.parse(r.script_doc) : (r.script_doc ?? null),
    montage: typeof r.montage === "string" ? JSON.parse(r.montage) : (r.montage ?? null),
    continuity_sheets: typeof r.continuity_sheets === "string" ? JSON.parse(r.continuity_sheets) : (r.continuity_sheets ?? null),
    // Storyboard visual (0021_storyboard_visual.sql).
    scene_setups: typeof r.scene_setups === "string" ? JSON.parse(r.scene_setups) : (r.scene_setups ?? null),
  } as StoryNode;
}
function mapShot(r: Record<string, unknown>): Shot {
  const cids = r.character_ids;
  const refUrls = r.reference_image_urls;
  const refAudioUrls = r.reference_audio_urls;
  const propIds = r.prop_ids;
  const looks = r.wardrobe_looks;
  // Fotograma de inicio unificado en `start_frame_url` (migración 0010 copia el antiguo frame_image_url).
  const { frame_image_url: legacyFrame, ...rest } = r;
  return {
    ...rest,
    start_frame_url: (r.start_frame_url as string | null | undefined) ?? (legacyFrame as string | null | undefined) ?? null,
    requires_lip_sync: bool(r.requires_lip_sync),
    clip_stale: bool(r.clip_stale),
    cost_usd: Number(r.cost_usd ?? 0),
    playback_speed: Number(r.playback_speed ?? 1.0),
    character_ids: typeof cids === "string" ? JSON.parse(cids) : (cids ?? null),
    reference_image_urls: typeof refUrls === "string" ? JSON.parse(refUrls) : (refUrls ?? null),
    reference_audio_urls: typeof refAudioUrls === "string" ? JSON.parse(refAudioUrls) : (refAudioUrls ?? null),
    prop_ids: typeof propIds === "string" ? JSON.parse(propIds) : (propIds ?? null),
    wardrobe_looks: typeof looks === "string" ? JSON.parse(looks) : (looks ?? null),
    continuity_check: typeof r.continuity_check === "string" ? JSON.parse(r.continuity_check) : (r.continuity_check ?? null),
    timeline: typeof r.timeline === "string" ? JSON.parse(r.timeline) : (r.timeline ?? null),
    scene_review: typeof r.scene_review === "string" ? JSON.parse(r.scene_review) : (r.scene_review ?? null),
    beat_ids: typeof r.beat_ids === "string" ? JSON.parse(r.beat_ids) : (r.beat_ids ?? null),
    continuity_states: typeof r.continuity_states === "string" ? JSON.parse(r.continuity_states) : (r.continuity_states ?? null),
    take_reviews: typeof r.take_reviews === "string" ? JSON.parse(r.take_reviews) : (r.take_reviews ?? null),
    clip_cut_check: typeof r.clip_cut_check === "string" ? JSON.parse(r.clip_cut_check) : (r.clip_cut_check ?? null),
    audio_stems: typeof r.audio_stems === "string" ? JSON.parse(r.audio_stems) : (r.audio_stems ?? null),
    // Storyboard visual (0021_storyboard_visual.sql).
    state: typeof r.state === "string" ? JSON.parse(r.state) : (r.state ?? null),
    keyframe: typeof r.keyframe === "string" ? JSON.parse(r.keyframe) : (r.keyframe ?? null),
  } as Shot;
}
/** Frases: columnas JSON del doblaje (migración 0020: timing, translations). */
function mapLine(r: DialogueLine | Record<string, unknown>): DialogueLine {
  const x = r as Record<string, unknown>;
  return {
    ...x,
    timing: typeof x.timing === "string" ? JSON.parse(x.timing) : (x.timing ?? null),
    translations: typeof x.translations === "string" ? JSON.parse(x.translations) : (x.translations ?? null),
  } as DialogueLine;
}
function mapLocation(r: Record<string, unknown>): SeriesLocation {
  const refs = r.ref_image_urls;
  const views = r.sheet_views;
  return {
    ...r,
    ref_image_urls: typeof refs === "string" ? JSON.parse(refs) : (refs ?? null),
    sheet_views: typeof views === "string" ? JSON.parse(views) : (views ?? null),
  } as SeriesLocation;
}
function mapSeries(r: Record<string, unknown>): Series {
  const clues = r.clues;
  const visualStyleSpec = r.visual_style_spec;
  const productionSettings = r.production_settings;
  const wizard = r.wizard;
  return {
    ...r,
    clues: typeof clues === "string" ? JSON.parse(clues) : (clues ?? null),
    visual_style_spec: typeof visualStyleSpec === "string" ? JSON.parse(visualStyleSpec) : (visualStyleSpec ?? null),
    production_settings: typeof productionSettings === "string" ? JSON.parse(productionSettings) : (productionSettings ?? null),
    wizard: typeof wizard === "string" ? JSON.parse(wizard) : (wizard ?? null),
    music_spec: typeof r.music_spec === "string" ? JSON.parse(r.music_spec) : (r.music_spec ?? null),
  } as Series;
}
function mapCharacter(r: Record<string, unknown>): Character {
  const variants = r.wardrobe_variants;
  const voice = r.voice;
  return {
    ...r,
    wardrobe_variants: typeof variants === "string" ? JSON.parse(variants) : (variants ?? null),
    voice: typeof voice === "string" ? JSON.parse(voice) : (voice ?? null),
  } as Character;
}
function mapJob(r: Record<string, unknown>): Job {
  const payload = r.payload;
  const requestDebug = r.request_debug;
  const target = r.target;
  const deps = r.depends_on_job_ids;
  return {
    ...r,
    attempts: Number(r.attempts ?? 0),
    cost_usd: Number(r.cost_usd ?? 0),
    cost_real_usd: r.cost_real_usd == null ? null : Number(r.cost_real_usd),
    payload: typeof payload === "string" ? JSON.parse(payload) : (payload ?? null),
    request_debug: typeof requestDebug === "string" ? JSON.parse(requestDebug) : (requestDebug ?? null),
    target: typeof target === "string" ? JSON.parse(target) : (target ?? null),
    depends_on_job_ids: typeof deps === "string" ? JSON.parse(deps) : (deps ?? null),
  } as Job;
}
function mapJobBatch(r: Record<string, unknown>): JobBatch {
  return {
    ...r,
    total_jobs: Number(r.total_jobs ?? 0),
    done_jobs: Number(r.done_jobs ?? 0),
    failed_jobs: Number(r.failed_jobs ?? 0),
    cost_estimated_usd: Number(r.cost_estimated_usd ?? 0),
    cost_real_usd: Number(r.cost_real_usd ?? 0),
  } as JobBatch;
}

export class MysqlRepo implements Repo {
  async listSeries() {
    return (await q("SELECT * FROM dedalo_series ORDER BY updated_at DESC")).map(mapSeries);
  }
  async getSeries(sid: string) {
    const r = (await q("SELECT * FROM dedalo_series WHERE id=:id", { id: sid }))[0];
    return r ? mapSeries(r) : null;
  }
  async createSeries(i: Partial<Series> & { title: string }) {
    // NOTA: requiere db/migrations/0005_skill_micro_series.sql (columnas de la skill micro-series,
    // más `visual_style`, que existe en types.ts desde el inicio pero nunca se migró en MySQL).
    const row = {
      id: i.id ?? id(), title: i.title, logline: i.logline ?? null, synopsis: i.synopsis ?? null,
      genre: i.genre ?? null, tone: i.tone ?? null, visual_style: i.visual_style ?? null,
      format: i.format ?? "interactive",
      type: i.type ?? "serie", age_rating: i.age_rating ?? null,
      language: i.language ?? "es-ES", aspect_ratio: i.aspect_ratio ?? "9:16",
      status: i.status ?? "draft", cover_url: i.cover_url ?? null, owner: i.owner ?? null,
      skill: i.skill ?? null,
      protagonist: i.protagonist ?? null, protagonist_desire: i.protagonist_desire ?? null,
      secret: i.secret ?? null, clues: i.clues ? JSON.stringify(i.clues) : null,
      truth: i.truth ?? null, era: i.era ?? null,
      visual_style_spec: i.visual_style_spec ? JSON.stringify(i.visual_style_spec) : null,
      episode_count: i.episode_count ?? null, episode_duration_seconds: i.episode_duration_seconds ?? null,
      production_settings: i.production_settings ? JSON.stringify(i.production_settings) : null,
      wizard: i.wizard ? JSON.stringify(i.wizard) : null,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_series (id,title,logline,synopsis,genre,tone,visual_style,format,type,age_rating,language,aspect_ratio,status,cover_url,owner,skill,protagonist,protagonist_desire,secret,clues,truth,era,visual_style_spec,episode_count,episode_duration_seconds,production_settings,wizard,created_by,updated_by)
             VALUES (:id,:title,:logline,:synopsis,:genre,:tone,:visual_style,:format,:type,:age_rating,:language,:aspect_ratio,:status,:cover_url,:owner,:skill,:protagonist,:protagonist_desire,:secret,:clues,:truth,:era,:visual_style_spec,:episode_count,:episode_duration_seconds,:production_settings,:wizard,:created_by,:updated_by)`, row);
    await writeAudit("create", "series", row.id, row.id, { title: row.title });
    return (await this.getSeries(row.id))!;
  }
  async updateSeries(sid: string, patch: Partial<Series>) {
    const p: Record<string, unknown> = { ...patch, ...auditFields(false) };
    if ("clues" in p && p.clues) p.clues = JSON.stringify(p.clues);
    if ("visual_style_spec" in p && p.visual_style_spec) p.visual_style_spec = JSON.stringify(p.visual_style_spec);
    if ("production_settings" in p && p.production_settings) p.production_settings = JSON.stringify(p.production_settings);
    if ("wizard" in p && p.wizard) p.wizard = JSON.stringify(p.wizard);
    if ("music_spec" in p) p.music_spec = p.music_spec ? JSON.stringify(p.music_spec) : null;
    await updateRow("dedalo_series", sid, p);
    await writeAudit("update", "series", sid, sid, { keys: Object.keys(patch) });
    return (await this.getSeries(sid))!;
  }

  async listCharacters(seriesId: string) {
    return (await q("SELECT * FROM dedalo_characters WHERE series_id=:s ORDER BY created_at", { s: seriesId })).map(mapCharacter);
  }
  async createCharacter(i: Partial<Character> & { series_id: string; name: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, name: i.name, alias: i.alias ?? null, kind: i.kind ?? "character",
      age: i.age ?? null, role: i.role ?? null,
      description: i.description ?? null, image_prompt: i.image_prompt ?? null,
      base_image_url: i.base_image_url ?? null, voice_id: i.voice_id ?? null,
      personality: i.personality ?? null, face: i.face ?? null, hair: i.hair ?? null,
      build: i.build ?? null, wardrobe: i.wardrobe ?? null, distinctive_trait: i.distinctive_trait ?? null,
      voice_description: i.voice_description ?? null, locked_prompt: i.locked_prompt ?? null,
      portrait_url: i.portrait_url ?? null, sheet_url: i.sheet_url ?? null,
      wardrobe_variants: i.wardrobe_variants ? JSON.stringify(i.wardrobe_variants) : null,
      voice: i.voice ? JSON.stringify(i.voice) : null,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_characters (id,series_id,name,alias,kind,age,role,description,image_prompt,base_image_url,voice_id,personality,face,hair,build,wardrobe,distinctive_trait,voice_description,locked_prompt,portrait_url,sheet_url,wardrobe_variants,voice,created_by,updated_by)
             VALUES (:id,:series_id,:name,:alias,:kind,:age,:role,:description,:image_prompt,:base_image_url,:voice_id,:personality,:face,:hair,:build,:wardrobe,:distinctive_trait,:voice_description,:locked_prompt,:portrait_url,:sheet_url,:wardrobe_variants,:voice,:created_by,:updated_by)`, row);
    await writeAudit("create", "character", row.id, row.series_id, { name: row.name });
    return mapCharacter((await q("SELECT * FROM dedalo_characters WHERE id=:id", { id: row.id }))[0]);
  }
  async updateCharacter(cid: string, patch: Partial<Character>) {
    const c = (await q<Character>("SELECT series_id FROM dedalo_characters WHERE id=:id", { id: cid }))[0];
    const p: Record<string, unknown> = { ...patch, ...auditFields(false) };
    if ("wardrobe_variants" in p && p.wardrobe_variants) p.wardrobe_variants = JSON.stringify(p.wardrobe_variants);
    if ("voice" in p) p.voice = p.voice ? JSON.stringify(p.voice) : null;
    await updateRow("dedalo_characters", cid, p);
    await writeAudit("update", "character", cid, c?.series_id ?? null, { keys: Object.keys(patch) });
    return mapCharacter((await q("SELECT * FROM dedalo_characters WHERE id=:id", { id: cid }))[0]);
  }
  async deleteCharacter(cid: string) {
    const c = (await q<Character>("SELECT series_id FROM dedalo_characters WHERE id=:id", { id: cid }))[0];
    await q("DELETE FROM dedalo_characters WHERE id=:id", { id: cid });
    if (c) await writeAudit("delete", "character", cid, c.series_id);
  }

  async listLocations(seriesId: string) {
    return (await q("SELECT * FROM dedalo_locations WHERE series_id=:s", { s: seriesId })).map(mapLocation);
  }
  async createLocation(i: Partial<SeriesLocation> & { series_id: string; name: string }) {
    // NOTA: si la tabla es anterior a los ángulos múltiples de localización, aplicar:
    //   ALTER TABLE dedalo_locations ADD COLUMN ref_image_urls JSON NULL;
    //   ALTER TABLE dedalo_locations ADD COLUMN sheet_views JSON NULL;   (hoja leída, sheet-views.ts)
    const row = {
      id: i.id ?? id(), series_id: i.series_id, name: i.name, alias: i.alias ?? null, description: i.description ?? null,
      image_prompt: i.image_prompt ?? null, image_url: i.image_url ?? null,
      ref_image_urls: i.ref_image_urls ? JSON.stringify(i.ref_image_urls) : null,
      kind: i.kind ?? null, era_state: i.era_state ?? null, default_light: i.default_light ?? null,
      atmosphere: i.atmosphere ?? null, fixed_elements: i.fixed_elements ?? null,
      locked_prompt: i.locked_prompt ?? null, sheet_url: i.sheet_url ?? null,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_locations (id,series_id,name,alias,description,image_prompt,image_url,ref_image_urls,kind,era_state,default_light,atmosphere,fixed_elements,locked_prompt,sheet_url,created_by,updated_by)
             VALUES (:id,:series_id,:name,:alias,:description,:image_prompt,:image_url,:ref_image_urls,:kind,:era_state,:default_light,:atmosphere,:fixed_elements,:locked_prompt,:sheet_url,:created_by,:updated_by)`, row);
    await writeAudit("create", "location", row.id, row.series_id, { name: row.name });
    return (await q("SELECT * FROM dedalo_locations WHERE id=:id", { id: row.id })).map(mapLocation)[0];
  }
  async updateLocation(lid: string, patch: Partial<SeriesLocation>) {
    const l = (await q<SeriesLocation>("SELECT series_id FROM dedalo_locations WHERE id=:id", { id: lid }))[0];
    const p: Record<string, unknown> = { ...patch };
    if ("ref_image_urls" in p && p.ref_image_urls) p.ref_image_urls = JSON.stringify(p.ref_image_urls);
    if ("sheet_views" in p && p.sheet_views) p.sheet_views = JSON.stringify(p.sheet_views);
    await updateRow("dedalo_locations", lid, { ...p, ...auditFields(false) });
    await writeAudit("update", "location", lid, l?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q("SELECT * FROM dedalo_locations WHERE id=:id", { id: lid })).map(mapLocation)[0];
  }
  async deleteLocation(lid: string) {
    const l = (await q<SeriesLocation>("SELECT series_id FROM dedalo_locations WHERE id=:id", { id: lid }))[0];
    await q("DELETE FROM dedalo_locations WHERE id=:id", { id: lid });
    if (l) await writeAudit("delete", "location", lid, l.series_id);
  }

  async listProps(seriesId: string) {
    return q<Prop>("SELECT * FROM dedalo_props WHERE series_id=:s", { s: seriesId });
  }
  async createProp(i: Partial<Prop> & { series_id: string; name: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, name: i.name, alias: i.alias ?? null, description: i.description ?? null,
      image_prompt: i.image_prompt ?? null, image_url: i.image_url ?? null,
      plot_role: i.plot_role ?? null, shape_size: i.shape_size ?? null, materials: i.materials ?? null,
      distinctive_trait: i.distinctive_trait ?? null, state: i.state ?? null,
      locked_prompt: i.locked_prompt ?? null, sheet_url: i.sheet_url ?? null,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_props (id,series_id,name,alias,description,image_prompt,image_url,plot_role,shape_size,materials,distinctive_trait,state,locked_prompt,sheet_url,created_by,updated_by)
             VALUES (:id,:series_id,:name,:alias,:description,:image_prompt,:image_url,:plot_role,:shape_size,:materials,:distinctive_trait,:state,:locked_prompt,:sheet_url,:created_by,:updated_by)`, row);
    await writeAudit("create", "prop", row.id, row.series_id, { name: row.name });
    return (await q<Prop>("SELECT * FROM dedalo_props WHERE id=:id", { id: row.id }))[0];
  }
  async updateProp(pid: string, patch: Partial<Prop>) {
    const p = (await q<Prop>("SELECT series_id FROM dedalo_props WHERE id=:id", { id: pid }))[0];
    await updateRow("dedalo_props", pid, { ...patch, ...auditFields(false) });
    await writeAudit("update", "prop", pid, p?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q<Prop>("SELECT * FROM dedalo_props WHERE id=:id", { id: pid }))[0];
  }
  async deleteProp(pid: string) {
    const p = (await q<Prop>("SELECT series_id FROM dedalo_props WHERE id=:id", { id: pid }))[0];
    await q("DELETE FROM dedalo_props WHERE id=:id", { id: pid });
    if (p) await writeAudit("delete", "prop", pid, p.series_id);
  }

  async listVariables(seriesId: string) {
    return q<Variable>("SELECT * FROM dedalo_variables WHERE series_id=:s", { s: seriesId });
  }
  async createVariable(i: Partial<Variable> & { series_id: string; name: string }) {
    const row = { id: i.id ?? id(), series_id: i.series_id, name: i.name, initial_value: i.initial_value ?? null, description: i.description ?? null, ...auditFields(true) };
    await q(`INSERT INTO dedalo_variables (id,series_id,name,initial_value,description,created_by,updated_by) VALUES (:id,:series_id,:name,:initial_value,:description,:created_by,:updated_by)`, row);
    await writeAudit("create", "variable", row.id, row.series_id, { name: row.name });
    return (await q<Variable>("SELECT * FROM dedalo_variables WHERE id=:id", { id: row.id }))[0];
  }
  async updateVariable(vid: string, patch: Partial<Variable>) {
    const v = (await q<Variable>("SELECT series_id FROM dedalo_variables WHERE id=:id", { id: vid }))[0];
    await updateRow("dedalo_variables", vid, { ...patch, ...auditFields(false) });
    await writeAudit("update", "variable", vid, v?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q<Variable>("SELECT * FROM dedalo_variables WHERE id=:id", { id: vid }))[0];
  }
  async deleteVariable(vid: string) {
    const v = (await q<Variable>("SELECT series_id FROM dedalo_variables WHERE id=:id", { id: vid }))[0];
    await q("DELETE FROM dedalo_variables WHERE id=:id", { id: vid });
    if (v) await writeAudit("delete", "variable", vid, v.series_id);
  }

  async listSeasons(seriesId: string) {
    return (await q("SELECT * FROM dedalo_seasons WHERE series_id=:s ORDER BY kind, number", { s: seriesId })).map(mapSeason);
  }
  async getSeason(sid: string) {
    const r = (await q("SELECT * FROM dedalo_seasons WHERE id=:id", { id: sid }))[0];
    return r ? mapSeason(r) : null;
  }
  async createSeason(i: Partial<Season> & { series_id: string; number: number }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, kind: i.kind ?? "season", number: i.number,
      title: i.title ?? null, logline: i.logline ?? null, arc: i.arc ?? null, finale_hook: i.finale_hook ?? null,
      episode_count: i.episode_count ?? null, status: i.status ?? "planning", cover_url: i.cover_url ?? null,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_seasons (id,series_id,kind,number,title,logline,arc,finale_hook,episode_count,status,cover_url,created_by,updated_by)
             VALUES (:id,:series_id,:kind,:number,:title,:logline,:arc,:finale_hook,:episode_count,:status,:cover_url,:created_by,:updated_by)`, row);
    await writeAudit("create", "season", row.id, row.series_id, { kind: row.kind, number: row.number, title: row.title });
    return (await this.getSeason(row.id))!;
  }
  async updateSeason(sid: string, patch: Partial<Season>) {
    const s = await this.getSeason(sid);
    if (!s) throw new Error(`temporada ${sid} no existe`);
    const { id: _id, series_id: _sid, created_at: _c, updated_at: _u, ...rest } = patch;
    void _id; void _sid; void _c; void _u;
    await updateRow("dedalo_seasons", sid, { ...rest, ...auditFields(false) });
    await writeAudit("update", "season", sid, s.series_id, { keys: Object.keys(rest) });
    return (await this.getSeason(sid))!;
  }
  async deleteSeason(sid: string) {
    const s = await this.getSeason(sid);
    // Los episodios no se borran: quedan sin agrupar.
    await q("UPDATE dedalo_nodes SET season_id=NULL, episode_number=NULL WHERE season_id=:s", { s: sid });
    await q("DELETE FROM dedalo_seasons WHERE id=:id", { id: sid });
    if (s) await writeAudit("delete", "season", sid, s.series_id);
  }

  // Idiomas y textos traducidos (db/migrations/0020_dubbing.sql).
  async listSeriesLanguages(seriesId: string) {
    return sortLanguages((await q("SELECT * FROM dedalo_series_languages WHERE series_id=:s", { s: seriesId })).map(mapLanguage));
  }
  async listLanguageVersions(lang: string) {
    return (await q("SELECT * FROM dedalo_series_languages WHERE lang=:l", { l: lang })).map(mapLanguage);
  }
  async upsertSeriesLanguage(seriesId: string, lang: string, patch: Partial<SeriesLanguage>) {
    const { id: _i, series_id: _s, lang: _l, created_at: _c, updated_at: _u, ...rest } = patch;
    void _i; void _s; void _l; void _c; void _u;
    const cur = (await q("SELECT id FROM dedalo_series_languages WHERE series_id=:s AND lang=:l", { s: seriesId, l: lang }))[0];
    if (cur) {
      await updateRow("dedalo_series_languages", String(cur.id), rest);
      await writeAudit("update", "series_language", String(cur.id), seriesId, { keys: Object.keys(rest) });
    } else {
      const row = {
        id: id(), series_id: seriesId, lang, role: rest.role ?? "dub", status: rest.status ?? null, published: rest.published ? 1 : 0,
        cover_url: rest.cover_url ?? null, cover_source_url: rest.cover_source_url ?? null, cover_title_text: rest.cover_title_text ?? null,
        error: rest.error ?? null, cost_usd: rest.cost_usd ?? null,
      };
      await q(`INSERT INTO dedalo_series_languages (id,series_id,lang,role,status,published,cover_url,cover_source_url,cover_title_text,error,cost_usd)
               VALUES (:id,:series_id,:lang,:role,:status,:published,:cover_url,:cover_source_url,:cover_title_text,:error,:cost_usd)`, row);
      await writeAudit("create", "series_language", row.id, seriesId, { lang, role: row.role });
    }
    return (await this.listSeriesLanguages(seriesId)).find((l) => l.lang === lang)!;
  }
  async deleteSeriesLanguage(seriesId: string, lang: string) {
    await q("DELETE FROM dedalo_series_languages WHERE series_id=:s AND lang=:l", { s: seriesId, l: lang });
    await writeAudit("delete", "series_language", `${seriesId}:${lang}`, seriesId, { lang });
  }
  async listTranslations(seriesId: string, lang?: string) {
    const rows = lang
      ? await q("SELECT * FROM dedalo_translations WHERE series_id=:s AND lang=:l", { s: seriesId, l: lang })
      : await q("SELECT * FROM dedalo_translations WHERE series_id=:s", { s: seriesId });
    return rows.map(mapTranslation);
  }
  async upsertTranslation(i: Omit<Translation, "id" | "updated_at">) {
    const row = { id: id(), series_id: i.series_id, lang: i.lang, entity: i.entity, entity_id: i.entity_id, field: i.field, text: i.text, source_text: i.source_text ?? null, edited: i.edited ? 1 : 0 };
    await q(`INSERT INTO dedalo_translations (id,series_id,lang,entity,entity_id,field,text,source_text,edited)
             VALUES (:id,:series_id,:lang,:entity,:entity_id,:field,:text,:source_text,:edited)
             ON DUPLICATE KEY UPDATE text=VALUES(text), source_text=VALUES(source_text), edited=VALUES(edited)`, row);
    const r = (await q("SELECT * FROM dedalo_translations WHERE entity=:entity AND entity_id=:entity_id AND field=:field AND lang=:lang", row))[0];
    return mapTranslation(r);
  }
  async deleteTranslations(seriesId: string, lang: string, filter?: { entity: TranslationEntity; entity_id: string; field?: TranslationField }) {
    if (filter) {
      await q(
        `DELETE FROM dedalo_translations WHERE series_id=:s AND lang=:l AND entity=:e AND entity_id=:id${filter.field ? " AND field=:f" : ""}`,
        { s: seriesId, l: lang, e: filter.entity, id: filter.entity_id, f: filter.field ?? null },
      );
    }
    else await q("DELETE FROM dedalo_translations WHERE series_id=:s AND lang=:l", { s: seriesId, l: lang });
  }

  async listNodes(seriesId: string) {
    return (await q("SELECT * FROM dedalo_nodes WHERE series_id=:s", { s: seriesId })).map(mapNode);
  }
  async getNode(nid: string) {
    const r = (await q("SELECT * FROM dedalo_nodes WHERE id=:id", { id: nid }))[0];
    return r ? mapNode(r) : null;
  }
  async getNodeByCode(seriesId: string, code: string) {
    const r = (await q("SELECT * FROM dedalo_nodes WHERE series_id=:s AND code=:c", { s: seriesId, c: code }))[0];
    return r ? mapNode(r) : null;
  }
  async createNode(i: Partial<StoryNode> & { series_id: string; code: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, season_id: i.season_id ?? null, episode_number: i.episode_number ?? null,
      code: i.code, title: i.title ?? null, summary: i.summary ?? null,
      script: i.script ?? null, location_id: i.location_id ?? null, is_start: i.is_start ? 1 : 0,
      is_ending: i.is_ending ? 1 : 0, ending_label: i.ending_label ?? null,
      decision_prompt: i.decision_prompt ?? null, decision_cue: i.decision_cue ?? "end",
      cliffhanger: i.cliffhanger ?? null,
      pos_x: i.pos_x ?? 0, pos_y: i.pos_y ?? 0,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_nodes (id,series_id,season_id,episode_number,code,title,summary,script,location_id,is_start,is_ending,ending_label,decision_prompt,decision_cue,cliffhanger,pos_x,pos_y,created_by,updated_by)
             VALUES (:id,:series_id,:season_id,:episode_number,:code,:title,:summary,:script,:location_id,:is_start,:is_ending,:ending_label,:decision_prompt,:decision_cue,:cliffhanger,:pos_x,:pos_y,:created_by,:updated_by)`, row);
    await writeAudit("create", "node", row.id, row.series_id, { code: row.code, title: row.title });
    return (await this.getNode(row.id))!;
  }
  async updateNode(nid: string, patch: Partial<StoryNode>) {
    const n = (await q("SELECT series_id FROM dedalo_nodes WHERE id=:id", { id: nid }))[0] as { series_id: string } | undefined;
    const p: Record<string, unknown> = { ...patch, ...auditFields(false) };
    if ("is_start" in p) p.is_start = p.is_start ? 1 : 0;
    if ("is_ending" in p) p.is_ending = p.is_ending ? 1 : 0;
    if ("script_doc" in p) p.script_doc = p.script_doc ? JSON.stringify(p.script_doc) : null;
    if ("montage" in p) p.montage = p.montage ? JSON.stringify(p.montage) : null;
    if ("continuity_sheets" in p) p.continuity_sheets = p.continuity_sheets ? JSON.stringify(p.continuity_sheets) : null;
    if ("scene_setups" in p) p.scene_setups = p.scene_setups ? JSON.stringify(p.scene_setups) : null; // 0021_storyboard_visual.sql
    await updateRow("dedalo_nodes", nid, p);
    await writeAudit("update", "node", nid, n?.series_id ?? null, { keys: Object.keys(patch) });
    return (await this.getNode(nid))!;
  }
  async deleteNode(nid: string) {
    const n = (await q("SELECT series_id FROM dedalo_nodes WHERE id=:id", { id: nid }))[0] as { series_id: string } | undefined;
    // cascada: decisiones entrantes/salientes, planos y líneas del nodo
    await q("DELETE FROM dedalo_choices WHERE from_node_id=:n OR to_node_id=:n", { n: nid });
    await q("DELETE FROM dedalo_shots WHERE node_id=:n", { n: nid });
    await q("DELETE FROM dedalo_lines WHERE node_id=:n", { n: nid });
    await q("DELETE FROM dedalo_nodes WHERE id=:n", { n: nid });
    if (n) await writeAudit("delete", "node", nid, n.series_id, { cascade: true });
  }

  async listChoices(seriesId: string) {
    return q<Choice>("SELECT * FROM dedalo_choices WHERE series_id=:s ORDER BY order_index", { s: seriesId });
  }
  async createChoice(i: Partial<Choice> & { series_id: string; from_node_id: string; to_node_id: string; label: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, from_node_id: i.from_node_id, to_node_id: i.to_node_id,
      label: i.label, effect: i.effect ?? null, order_index: i.order_index ?? 0,
      ...auditFields(true),
    };
    await q(`INSERT INTO dedalo_choices (id,series_id,from_node_id,to_node_id,label,effect,order_index,created_by,updated_by)
             VALUES (:id,:series_id,:from_node_id,:to_node_id,:label,:effect,:order_index,:created_by,:updated_by)`, row);
    await writeAudit("create", "choice", row.id, row.series_id, { from: row.from_node_id, to: row.to_node_id, label: row.label });
    return (await q<Choice>("SELECT * FROM dedalo_choices WHERE id=:id", { id: row.id }))[0];
  }
  async updateChoice(cid: string, patch: Partial<Choice>) {
    const c = (await q<Choice>("SELECT series_id FROM dedalo_choices WHERE id=:id", { id: cid }))[0];
    await updateRow("dedalo_choices", cid, { ...patch, ...auditFields(false) });
    await writeAudit("update", "choice", cid, c?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q<Choice>("SELECT * FROM dedalo_choices WHERE id=:id", { id: cid }))[0];
  }
  async deleteChoice(cid: string) {
    const c = (await q<Choice>("SELECT series_id FROM dedalo_choices WHERE id=:id", { id: cid }))[0];
    await q("DELETE FROM dedalo_choices WHERE id=:id", { id: cid });
    if (c) await writeAudit("delete", "choice", cid, c.series_id);
  }

  async listShots(seriesId: string) {
    return (await q("SELECT * FROM dedalo_shots WHERE series_id=:s ORDER BY order_index", { s: seriesId })).map(mapShot);
  }
  async createShot(i: Partial<Shot> & { series_id: string; node_id: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, node_id: i.node_id, order_index: i.order_index ?? 0,
      shot_type: i.shot_type ?? null, duration_seconds: i.duration_seconds ?? 5, description: i.description ?? null,
      frame_prompt: i.frame_prompt ?? null, motion_prompt: i.motion_prompt ?? null,
      tech_prompt: i.tech_prompt ?? null, aspect_ratio: i.aspect_ratio ?? null, dialogue: i.dialogue ?? null,
      character_ids: i.character_ids ? JSON.stringify(i.character_ids) : null, camera_motion: i.camera_motion ?? null,
      requires_lip_sync: i.requires_lip_sync ? 1 : 0, provider: i.provider ?? null,
      model: i.model ?? null, resolution: i.resolution ?? null, reference_mode: i.reference_mode ?? null,
      reference_image_urls: i.reference_image_urls ? JSON.stringify(i.reference_image_urls) : null,
      playback_speed: i.playback_speed ?? 1.0,
      generation_mode: i.generation_mode ?? null,
      start_frame_url: i.start_frame_url ?? null,
      end_frame_url: i.end_frame_url ?? null,
      last_frame_url: i.last_frame_url ?? null,
      last_frame_context: i.last_frame_context ?? null,
      timeline: i.timeline ? JSON.stringify(i.timeline) : null,
      sound: i.sound ?? null,
      on_screen_text: i.on_screen_text ?? null,
      continuity_check: i.continuity_check ? JSON.stringify(i.continuity_check) : null,
      scene_review: i.scene_review ? JSON.stringify(i.scene_review) : null,
      reference_audio_urls: i.reference_audio_urls ? JSON.stringify(i.reference_audio_urls) : null,
      transition: i.transition ?? "continue",
      context: i.context ?? null,
      location_id: i.location_id ?? null,
      clip_stale: i.clip_stale ? 1 : 0,
      prop_ids: i.prop_ids ? JSON.stringify(i.prop_ids) : null,
      wardrobe_looks: i.wardrobe_looks ? JSON.stringify(i.wardrobe_looks) : null,
      music_override: i.music_override ?? null,
      audio_mode: i.audio_mode ?? "model",
      scene_id: i.scene_id ?? null,
      beat_ids: i.beat_ids ? JSON.stringify(i.beat_ids) : null,
      continuity_states: i.continuity_states ? JSON.stringify(i.continuity_states) : null,
      state: i.state ? JSON.stringify(i.state) : null,
      keyframe: i.keyframe ? JSON.stringify(i.keyframe) : null,
      status: i.status ?? "planned", cost_usd: i.cost_usd ?? 0,
      ...auditFields(true),
    };
    // NOTA: requiere
    //   ALTER TABLE dedalo_shots ADD COLUMN transition VARCHAR(16) NULL DEFAULT 'continue';
    //   ALTER TABLE dedalo_shots ADD COLUMN context TEXT NULL;
    //   ALTER TABLE dedalo_shots ADD COLUMN location_id VARCHAR(64) NULL;
    //   ALTER TABLE dedalo_shots ADD COLUMN clip_stale TINYINT(1) NOT NULL DEFAULT 0;
    //   ALTER TABLE dedalo_shots ADD COLUMN tech_prompt TEXT NULL;
    //   ALTER TABLE dedalo_shots ADD COLUMN aspect_ratio VARCHAR(16) NULL;
    //   db/migrations/0010_shot_start_end_frames.sql (start_frame_url, end_frame_url)
    //   db/migrations/0011_shot_last_frame_context.sql (last_frame_context, continuity_check)
    //   db/migrations/0012_shot_timeline_sound_text.sql (timeline, sound, on_screen_text)
    //   db/migrations/0013_shot_scene_review.sql (scene_review)
    //   db/migrations/0014_estudio.sql (scene_id, beat_ids, continuity_states, take_reviews)
    //   db/migrations/0015_shot_clip_cut_check.sql (clip_cut_check: lo escribe el motor al terminar el clip)
    //   db/migrations/0021_storyboard_visual.sql (state, keyframe)
    await q(`INSERT INTO dedalo_shots (id,series_id,node_id,order_index,shot_type,duration_seconds,description,frame_prompt,motion_prompt,tech_prompt,aspect_ratio,dialogue,character_ids,camera_motion,requires_lip_sync,provider,model,resolution,reference_mode,reference_image_urls,playback_speed,generation_mode,start_frame_url,end_frame_url,last_frame_url,last_frame_context,timeline,sound,on_screen_text,continuity_check,scene_review,reference_audio_urls,transition,context,location_id,clip_stale,prop_ids,wardrobe_looks,music_override,audio_mode,scene_id,beat_ids,continuity_states,state,keyframe,status,cost_usd,created_by,updated_by)
             VALUES (:id,:series_id,:node_id,:order_index,:shot_type,:duration_seconds,:description,:frame_prompt,:motion_prompt,:tech_prompt,:aspect_ratio,:dialogue,:character_ids,:camera_motion,:requires_lip_sync,:provider,:model,:resolution,:reference_mode,:reference_image_urls,:playback_speed,:generation_mode,:start_frame_url,:end_frame_url,:last_frame_url,:last_frame_context,:timeline,:sound,:on_screen_text,:continuity_check,:scene_review,:reference_audio_urls,:transition,:context,:location_id,:clip_stale,:prop_ids,:wardrobe_looks,:music_override,:audio_mode,:scene_id,:beat_ids,:continuity_states,:state,:keyframe,:status,:cost_usd,:created_by,:updated_by)`, row);
    await writeAudit("create", "shot", row.id, row.series_id, { node_id: row.node_id, order_index: row.order_index });
    return (await q("SELECT * FROM dedalo_shots WHERE id=:id", { id: row.id })).map(mapShot)[0];
  }
  async updateShot(sid: string, patch: Partial<Shot>) {
    const s = (await q("SELECT series_id, clip_video_url FROM dedalo_shots WHERE id=:id", { id: sid }))[0] as
      | { series_id: string; clip_video_url: string | null }
      | undefined;
    patch = withApprovalRules({ clip_video_url: s?.clip_video_url ?? null }, patch, currentActor().login ?? null);
    const p: Record<string, unknown> = { ...patch, ...auditFields(false) };
    if ("character_ids" in p && p.character_ids) p.character_ids = JSON.stringify(p.character_ids);
    if ("reference_image_urls" in p && p.reference_image_urls) p.reference_image_urls = JSON.stringify(p.reference_image_urls);
    if ("reference_audio_urls" in p && p.reference_audio_urls) p.reference_audio_urls = JSON.stringify(p.reference_audio_urls);
    if ("prop_ids" in p && p.prop_ids) p.prop_ids = JSON.stringify(p.prop_ids);
    if ("wardrobe_looks" in p && p.wardrobe_looks) p.wardrobe_looks = JSON.stringify(p.wardrobe_looks);
    if ("continuity_check" in p && p.continuity_check) p.continuity_check = JSON.stringify(p.continuity_check);
    if ("scene_review" in p && p.scene_review) p.scene_review = JSON.stringify(p.scene_review);
    if ("beat_ids" in p) p.beat_ids = p.beat_ids ? JSON.stringify(p.beat_ids) : null;
    if ("continuity_states" in p) p.continuity_states = p.continuity_states ? JSON.stringify(p.continuity_states) : null;
    if ("take_reviews" in p) p.take_reviews = p.take_reviews ? JSON.stringify(p.take_reviews) : null;
    if ("clip_cut_check" in p) p.clip_cut_check = p.clip_cut_check ? JSON.stringify(p.clip_cut_check) : null;
    if ("audio_stems" in p) p.audio_stems = p.audio_stems ? JSON.stringify(p.audio_stems) : null; // 0020_dubbing.sql
    if ("state" in p) p.state = p.state ? JSON.stringify(p.state) : null; // 0021_storyboard_visual.sql
    if ("keyframe" in p) p.keyframe = p.keyframe ? JSON.stringify(p.keyframe) : null;
    if ("timeline" in p && p.timeline) p.timeline = JSON.stringify(p.timeline);
    if ("requires_lip_sync" in p) p.requires_lip_sync = p.requires_lip_sync ? 1 : 0;
    if ("clip_stale" in p) p.clip_stale = p.clip_stale ? 1 : 0;
    await updateRow("dedalo_shots", sid, p);
    await writeAudit("update", "shot", sid, s?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q("SELECT * FROM dedalo_shots WHERE id=:id", { id: sid })).map(mapShot)[0];
  }
  async deleteShot(sid: string) {
    const s = (await q("SELECT series_id FROM dedalo_shots WHERE id=:id", { id: sid }))[0] as { series_id: string } | undefined;
    await q("DELETE FROM dedalo_lines WHERE shot_id=:id", { id: sid }); // cascada: el habla cuelga del plano
    await q("DELETE FROM dedalo_shots WHERE id=:id", { id: sid });
    if (s) await writeAudit("delete", "shot", sid, s.series_id);
  }

  async listLines(seriesId: string) {
    return (await q<DialogueLine>("SELECT * FROM dedalo_lines WHERE series_id=:s ORDER BY order_index", { s: seriesId })).map(mapLine);
  }
  async createLine(i: Partial<DialogueLine> & { series_id: string; node_id: string; text: string }) {
    const row = {
      id: i.id ?? id(), series_id: i.series_id, node_id: i.node_id, shot_id: i.shot_id ?? null, order_index: i.order_index ?? 0,
      kind: i.kind ?? "dialogue", character_id: i.character_id ?? null, speaker: i.speaker ?? null,
      text: i.text, voice_id: i.voice_id ?? null, direction: i.direction ?? null, voice_fx: i.voice_fx ?? null,
      timing: i.timing ? JSON.stringify(i.timing) : null,
      translations: i.translations ? JSON.stringify(i.translations) : null,
      audio_url: i.audio_url ?? null, status: i.status ?? "pending", cost_usd: i.cost_usd ?? 0,
      ...auditFields(true),
    };
    // NOTA: requiere columna `shot_id` en dedalo_lines (ALTER TABLE dedalo_lines ADD COLUMN shot_id VARCHAR(40) NULL)
    // y db/migrations/0020_dubbing.sql (timing, translations).
    await q(`INSERT INTO dedalo_lines (id,series_id,node_id,shot_id,order_index,kind,character_id,speaker,text,voice_id,direction,voice_fx,timing,translations,audio_url,status,cost_usd,created_by,updated_by)
             VALUES (:id,:series_id,:node_id,:shot_id,:order_index,:kind,:character_id,:speaker,:text,:voice_id,:direction,:voice_fx,:timing,:translations,:audio_url,:status,:cost_usd,:created_by,:updated_by)`, row);
    await writeAudit("create", "line", row.id, row.series_id, { node_id: row.node_id, speaker: row.speaker });
    return (await q<DialogueLine>("SELECT * FROM dedalo_lines WHERE id=:id", { id: row.id })).map(mapLine)[0];
  }
  async updateLine(lid: string, patch: Partial<DialogueLine>) {
    const l = (await q<DialogueLine>("SELECT series_id FROM dedalo_lines WHERE id=:id", { id: lid }))[0];
    const p: Record<string, unknown> = { ...patch, ...auditFields(false) };
    if ("timing" in p) p.timing = p.timing ? JSON.stringify(p.timing) : null;
    if ("translations" in p) p.translations = p.translations ? JSON.stringify(p.translations) : null;
    await updateRow("dedalo_lines", lid, p);
    await writeAudit("update", "line", lid, l?.series_id ?? null, { keys: Object.keys(patch) });
    return (await q<DialogueLine>("SELECT * FROM dedalo_lines WHERE id=:id", { id: lid })).map(mapLine)[0];
  }
  async deleteLine(lid: string) {
    const l = (await q<DialogueLine>("SELECT series_id FROM dedalo_lines WHERE id=:id", { id: lid }))[0];
    await q("DELETE FROM dedalo_lines WHERE id=:id", { id: lid });
    if (l) await writeAudit("delete", "line", lid, l.series_id);
  }
  async deleteLinesOfShot(shotId: string) {
    await q("DELETE FROM dedalo_lines WHERE shot_id=:id", { id: shotId });
  }

  async listCharacterRefs(characterId: string) {
    return q<CharacterRef>("SELECT * FROM dedalo_character_refs WHERE character_id=:c ORDER BY created_at", { c: characterId });
  }
  async createCharacterRef(i: Partial<CharacterRef> & { character_id: string; kind: CharacterRef["kind"]; url: string }) {
    const row = {
      id: i.id ?? id(), character_id: i.character_id, kind: i.kind, url: i.url, note: i.note ?? null,
    };
    await q(`INSERT INTO dedalo_character_refs (id,character_id,kind,url,note) VALUES (:id,:character_id,:kind,:url,:note)`, row);
    return (await q<CharacterRef>("SELECT * FROM dedalo_character_refs WHERE id=:id", { id: row.id }))[0];
  }
  async updateCharacterRef(rid: string, patch: Partial<CharacterRef>) {
    await updateRow("dedalo_character_refs", rid, patch);
    return (await q<CharacterRef>("SELECT * FROM dedalo_character_refs WHERE id=:id", { id: rid }))[0];
  }
  async deleteCharacterRef(rid: string) {
    await q("DELETE FROM dedalo_character_refs WHERE id=:id", { id: rid });
  }

  async listJobs(seriesId: string) {
    return (await q("SELECT * FROM dedalo_jobs WHERE series_id=:s ORDER BY created_at DESC", { s: seriesId })).map(mapJob);
  }
  async getJob(jid: string) {
    const r = (await q("SELECT * FROM dedalo_jobs WHERE id=:id", { id: jid }))[0];
    return r ? mapJob(r) : null;
  }
  async createJob(i: Partial<Job> & { series_id: string; kind: Job["kind"] }) {
    const actor = currentActor();
    const row = {
      id: i.id ?? id(), series_id: i.series_id, kind: i.kind, provider: i.provider ?? null,
      model: i.model ?? null, payload: i.payload ? JSON.stringify(i.payload) : null,
      request_debug: i.request_debug ? JSON.stringify(i.request_debug) : null,
      label: i.label ?? null, target: i.target ? JSON.stringify(i.target) : null,
      batch_id: i.batch_id ?? null, order_index: i.order_index ?? null,
      depends_on_job_ids: i.depends_on_job_ids ? JSON.stringify(i.depends_on_job_ids) : null,
      ext_job_id: i.ext_job_id ?? null, execution_id: i.execution_id ?? null,
      status: i.status ?? "queued", error_code: i.error_code ?? null, attempts: i.attempts ?? 0,
      cost_usd: i.cost_usd ?? 0, cost_real_usd: i.cost_real_usd ?? null,
      raw_result_url: i.raw_result_url ?? null, result_url: i.result_url ?? null, error: i.error ?? null,
      node_id: i.node_id ?? null, shot_id: i.shot_id ?? null,
      locked_by: i.locked_by ?? null, locked_until: i.locked_until ?? null,
      submitted_at: i.submitted_at ?? null, started_at: i.started_at ?? null,
      finished_at: i.finished_at ?? null, reported_at: i.reported_at ?? null,
      created_by: actor.login,
    };
    await q(`INSERT INTO dedalo_jobs
             (id,series_id,kind,provider,model,payload,request_debug,label,target,batch_id,order_index,depends_on_job_ids,
              ext_job_id,execution_id,status,error_code,attempts,cost_usd,cost_real_usd,raw_result_url,result_url,
              error,node_id,shot_id,locked_by,locked_until,submitted_at,started_at,finished_at,reported_at,created_by)
             VALUES
             (:id,:series_id,:kind,:provider,:model,:payload,:request_debug,:label,:target,:batch_id,:order_index,:depends_on_job_ids,
              :ext_job_id,:execution_id,:status,:error_code,:attempts,:cost_usd,:cost_real_usd,:raw_result_url,:result_url,
              :error,:node_id,:shot_id,:locked_by,:locked_until,:submitted_at,:started_at,:finished_at,:reported_at,:created_by)`, row);
    await writeAudit("create", "job", row.id, row.series_id, { kind: row.kind });
    return (await this.getJob(row.id))!;
  }
  async updateJob(jid: string, patch: Partial<Job>) {
    const p: Record<string, unknown> = { ...patch };
    if ("payload" in p && p.payload) p.payload = JSON.stringify(p.payload);
    if ("request_debug" in p) p.request_debug = p.request_debug ? JSON.stringify(p.request_debug) : null;
    if ("target" in p) p.target = p.target ? JSON.stringify(p.target) : null;
    if ("depends_on_job_ids" in p) p.depends_on_job_ids = p.depends_on_job_ids ? JSON.stringify(p.depends_on_job_ids) : null;
    await updateRow("dedalo_jobs", jid, p);
    // No se audita updateJob porque son actualizaciones del sistema (status, result_url, etc.)
    return (await this.getJob(jid))!;
  }
  async listActiveJobs() {
    const placeholders = ACTIVE_JOB_STATUSES.map((_, idx) => `:s${idx}`).join(",");
    const params = Object.fromEntries(ACTIVE_JOB_STATUSES.map((s, idx) => [`s${idx}`, s]));
    return (await q(`SELECT * FROM dedalo_jobs WHERE status IN (${placeholders})`, params)).map(mapJob);
  }
  async listJobsByBatch(batchId: string) {
    return (await q("SELECT * FROM dedalo_jobs WHERE batch_id=:b ORDER BY order_index ASC", { b: batchId })).map(mapJob);
  }
  async listJobBatches(seriesId: string) {
    return (await q("SELECT * FROM dedalo_job_batches WHERE series_id=:s ORDER BY created_at DESC", { s: seriesId })).map(mapJobBatch);
  }
  async getJobBatch(bid: string) {
    const r = (await q("SELECT * FROM dedalo_job_batches WHERE id=:id", { id: bid }))[0];
    return r ? mapJobBatch(r) : null;
  }
  async createJobBatch(i: Partial<JobBatch> & { series_id: string; label: string }) {
    const actor = currentActor();
    const row = {
      id: i.id ?? id(), series_id: i.series_id, label: i.label, status: i.status ?? "active",
      total_jobs: i.total_jobs ?? 0, done_jobs: i.done_jobs ?? 0, failed_jobs: i.failed_jobs ?? 0,
      cost_estimated_usd: i.cost_estimated_usd ?? 0, cost_real_usd: i.cost_real_usd ?? 0,
      auto_reported_at: i.auto_reported_at ?? null, created_by: actor.login,
    };
    await q(`INSERT INTO dedalo_job_batches (id,series_id,label,status,total_jobs,done_jobs,failed_jobs,cost_estimated_usd,cost_real_usd,auto_reported_at,created_by)
             VALUES (:id,:series_id,:label,:status,:total_jobs,:done_jobs,:failed_jobs,:cost_estimated_usd,:cost_real_usd,:auto_reported_at,:created_by)`, row);
    await writeAudit("create", "job_batch", row.id, row.series_id, { label: row.label });
    return (await this.getJobBatch(row.id))!;
  }
  async updateJobBatch(bid: string, patch: Partial<JobBatch>) {
    await updateRow("dedalo_job_batches", bid, patch as Record<string, unknown>);
    return (await this.getJobBatch(bid))!;
  }
  async listActiveJobBatches() {
    return (await q("SELECT * FROM dedalo_job_batches WHERE status='active'")).map(mapJobBatch);
  }
  async deleteJob(jid: string) {
    const j = (await q("SELECT series_id FROM dedalo_jobs WHERE id=:id", { id: jid }))[0] as { series_id: string } | undefined;
    await q("DELETE FROM dedalo_jobs WHERE id=:id", { id: jid });
    if (j) await writeAudit("delete", "job", jid, j.series_id);
  }

  async getGraph(seriesId: string): Promise<SeriesGraph | null> {
    const series = await this.getSeries(seriesId);
    if (!series) return null;
    const characters = await this.listCharacters(seriesId);
    const character_refs: Record<string, import("@/lib/types").CharacterRef[]> = {};
    for (const c of characters) character_refs[c.id] = await this.listCharacterRefs(c.id);
    return {
      series,
      characters,
      locations: await this.listLocations(seriesId),
      props: await this.listProps(seriesId),
      variables: await this.listVariables(seriesId),
      seasons: await this.listSeasons(seriesId),
      nodes: await this.listNodes(seriesId),
      choices: await this.listChoices(seriesId),
      shots: await this.listShots(seriesId),
      lines: await this.listLines(seriesId),
      languages: await this.listSeriesLanguages(seriesId),
      translations: await this.listTranslations(seriesId),
      character_refs,
    };
  }

  async createSession(i: Partial<ChatSession>) {
    const row = { id: i.id ?? id(), series_id: i.series_id ?? null, title: i.title ?? null, llm_ref: i.llm_ref ?? null, cost_usd: i.cost_usd ?? 0 };
    await q(`INSERT INTO dedalo_sessions (id,series_id,title,llm_ref,cost_usd) VALUES (:id,:series_id,:title,:llm_ref,:cost_usd)`, row);
    return (await q<ChatSession>("SELECT * FROM dedalo_sessions WHERE id=:id", { id: row.id }))[0];
  }
  async getSession(sid: string) {
    return (await q<ChatSession>("SELECT * FROM dedalo_sessions WHERE id=:id", { id: sid }))[0] ?? null;
  }
  async listSessions(seriesId: string) {
    return q<ChatSession>("SELECT * FROM dedalo_sessions WHERE series_id=:s ORDER BY created_at", { s: seriesId });
  }
  async addSessionCost(sid: string, delta: number) {
    await q("UPDATE dedalo_sessions SET cost_usd = cost_usd + :d WHERE id=:id", { d: delta, id: sid });
  }
  async linkSessionToSeries(sid: string, seriesId: string) {
    await q("UPDATE dedalo_sessions SET series_id = :sr WHERE id = :id AND series_id IS NULL", { sr: seriesId, id: sid });
  }
  async appendMessage(sessionId: string, role: ChatMessage["role"], content: unknown) {
    const row = { id: id(), session_id: sessionId, role, content: JSON.stringify(content) };
    await q(`INSERT INTO dedalo_messages (id,session_id,role,content) VALUES (:id,:session_id,:role,:content)`, row);
    return { ...row, content, created_at: new Date().toISOString() } as ChatMessage;
  }
  async listMessages(sessionId: string) {
    const rows = await q("SELECT * FROM dedalo_messages WHERE session_id=:s ORDER BY created_at", { s: sessionId });
    return rows.map((r) => ({ ...r, content: typeof r.content === "string" ? JSON.parse(r.content) : r.content })) as ChatMessage[];
  }

  // Provider Auth (OAuth) — cifrado opcional con DEDALO_SECRET_KEY
  async getProviderAuth(provider: string): Promise<ProviderAuth | null> {
    const rows = await q("SELECT * FROM dedalo_provider_auth WHERE provider=:p", { p: provider });
    if (rows.length === 0) return null;
    const row = rows[0];
    return decryptProviderAuthMySQL({
      provider: String(row.provider),
      client_information: typeof row.client_information === "string" ? JSON.parse(row.client_information) : row.client_information,
      tokens: typeof row.tokens === "string" ? JSON.parse(row.tokens) : row.tokens,
      code_verifier: row.code_verifier ? String(row.code_verifier) : null,
      account: row.account ? String(row.account) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    });
  }

  async saveProviderAuth(provider: string, patch: Partial<ProviderAuth>): Promise<ProviderAuth> {
    const existing = await this.getProviderAuth(provider);
    const row: ProviderAuth = {
      provider,
      client_information: patch.client_information !== undefined ? patch.client_information : (existing?.client_information ?? null),
      tokens: patch.tokens !== undefined ? patch.tokens : (existing?.tokens ?? null),
      code_verifier: patch.code_verifier !== undefined ? patch.code_verifier : (existing?.code_verifier ?? null),
      account: patch.account !== undefined ? patch.account : (existing?.account ?? null),
      created_at: existing?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Cifra antes de guardar
    const encrypted = encryptProviderAuthMySQL(row);
    const dbRow = {
      provider,
      client_information: encrypted.client_information ? JSON.stringify(encrypted.client_information) : null,
      tokens: encrypted.tokens ? JSON.stringify(encrypted.tokens) : null,
      code_verifier: encrypted.code_verifier,
      account: encrypted.account,
    };

    if (existing) {
      await q(`UPDATE dedalo_provider_auth SET client_information=:client_information, tokens=:tokens, code_verifier=:code_verifier, account=:account WHERE provider=:provider`, dbRow);
    } else {
      await q(`INSERT INTO dedalo_provider_auth (provider, client_information, tokens, code_verifier, account) VALUES (:provider, :client_information, :tokens, :code_verifier, :account)`, dbRow);
    }

    return row; // devuelve sin cifrar
  }

  async deleteProviderAuth(provider: string): Promise<void> {
    await q("DELETE FROM dedalo_provider_auth WHERE provider=:p", { p: provider });
  }

  // Audit (trazabilidad)
  async appendAudit(entry: Omit<AuditEntry, "id" | "created_at">): Promise<void> {
    await q(`INSERT INTO dedalo_audit (actor_login, actor_email, action, entity, entity_id, series_id, details)
             VALUES (:actor_login, :actor_email, :action, :entity, :entity_id, :series_id, :details)`, {
      actor_login: entry.actor_login ?? null,
      actor_email: entry.actor_email ?? null,
      action: entry.action,
      entity: entry.entity,
      entity_id: entry.entity_id,
      series_id: entry.series_id ?? null,
      details: entry.details ? JSON.stringify(entry.details) : null,
    });
  }

  async listAudit(seriesId: string, limit = 100): Promise<AuditEntry[]> {
    const rows = await q<AuditEntry>(
      `SELECT * FROM dedalo_audit WHERE series_id=:s ORDER BY created_at DESC LIMIT :limit`,
      { s: seriesId, limit }
    );
    return rows.map((r) => ({
      ...r,
      details: r.details && typeof r.details === "string" ? JSON.parse(r.details as string) : (r.details ?? null),
    }));
  }
}

/** UPDATE dinámico y seguro: solo columnas de una allowlist implícita (claves del patch). */
async function updateRow(table: string, rowId: string, patch: Record<string, unknown>) {
  const keys = Object.keys(patch).filter((k) => k !== "id" && /^[a-z_]+$/.test(k));
  if (keys.length === 0) return;
  const sets = keys.map((k) => `\`${k}\` = :${k}`).join(", ");
  await q(`UPDATE \`${table}\` SET ${sets} WHERE id = :__id`, { ...patch, __id: rowId });
}

// Cifrado opcional con AES-256-GCM (MySQL versión)
function encryptProviderAuthMySQL(auth: Partial<ProviderAuth>): Partial<ProviderAuth> {
  const secretKey = process.env.DEDALO_SECRET_KEY;
  if (!secretKey) {
    return auth;
  }

  return {
    ...auth,
    client_information: auth.client_information ? encryptFieldMySQL(JSON.stringify(auth.client_information), secretKey) as unknown as Record<string, unknown> : null,
    tokens: auth.tokens ? encryptFieldMySQL(JSON.stringify(auth.tokens), secretKey) as unknown as Record<string, unknown> : null,
  };
}

function decryptProviderAuthMySQL(auth: ProviderAuth): ProviderAuth {
  const secretKey = process.env.DEDALO_SECRET_KEY;
  if (!secretKey) {
    return auth;
  }

  return {
    ...auth,
    client_information: auth.client_information && typeof auth.client_information === "string"
      ? JSON.parse(decryptFieldMySQL(auth.client_information, secretKey))
      : auth.client_information,
    tokens: auth.tokens && typeof auth.tokens === "string"
      ? JSON.parse(decryptFieldMySQL(auth.tokens as unknown as string, secretKey))
      : auth.tokens,
  };
}

function encryptFieldMySQL(plaintext: string, secretKey: string): string {
  const crypto = require("crypto");
  const key = crypto.scryptSync(secretKey, "salt", 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

function decryptFieldMySQL(ciphertext: string, secretKey: string): string {
  const crypto = require("crypto");
  const [ivHex, authTagHex, encryptedHex] = ciphertext.split(":");
  const key = crypto.scryptSync(secretKey, "salt", 32);
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}
