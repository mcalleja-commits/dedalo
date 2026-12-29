import { promises as fs } from "fs";
import { withApprovalRules } from "../shot-approval";
import path from "path";
import { nanoid } from "nanoid";
import type { Repo } from "./types";
import type {
  Series, Character, SeriesLocation, Prop, Variable, Season, StoryNode, Choice, Shot,
  DialogueLine, CharacterRef, SeriesLanguage, Translation, TranslationEntity, TranslationField, Job, JobBatch, ChatSession, ChatMessage, SeriesGraph, ProviderAuth, AuditEntry,
} from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import { planLinearSeasonMigration, sortSeasons } from "@/lib/seasons";
import { sortLanguages } from "@/lib/i18n/languages";
import { currentActor } from "@/lib/auth/actor-context";

/**
 * Backend de datos basado en un único fichero JSON (.data/db.json).
 * Cero dependencias nativas. Pensado para desarrollo local / demo monousuario.
 */

interface DB {
  series: Series[];
  characters: Character[];
  locations: SeriesLocation[];
  props: Prop[];
  variables: Variable[];
  seasons: Season[];
  nodes: StoryNode[];
  choices: Choice[];
  shots: Shot[];
  lines: DialogueLine[];
  series_languages: SeriesLanguage[];
  translations: Translation[];
  character_refs: CharacterRef[];
  jobs: Job[];
  job_batches: JobBatch[];
  sessions: ChatSession[];
  messages: ChatMessage[];
  provider_auth: ProviderAuth[];
  audit: AuditEntry[];
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const EMPTY: DB = {
  series: [], characters: [], locations: [], props: [], variables: [], seasons: [],
  nodes: [], choices: [], shots: [], lines: [], series_languages: [], translations: [], character_refs: [], jobs: [],
  job_batches: [],
  sessions: [], messages: [], provider_auth: [], audit: [],
};

/** Migra en memoria los jobs con el estado antiguo ("pending"/"running" sin lease) al modelo nuevo. */
/**
 * Planos guardados antes de unificar el fotograma de inicio: el antiguo `frame_image_url` pasa a
 * `start_frame_url` (en memoria; se persiste con la siguiente escritura). Ver `Shot.start_frame_url`.
 */
function migrateLegacyShotFrames(db: DB): void {
  for (const s of db.shots) {
    const legacy = s as Shot & { frame_image_url?: string | null };
    if (legacy.frame_image_url !== undefined) {
      if (!legacy.start_frame_url && legacy.frame_image_url) legacy.start_frame_url = legacy.frame_image_url;
      delete legacy.frame_image_url;
    }
  }
}

/**
 * Series lineales anteriores a las temporadas (migración 0016): todo lo que tienen pasa a ser la
 * «Temporada 1», con los episodios numerados en orden de lectura. En memoria; se persiste con la
 * siguiente escritura (igual que el resto de migraciones de este fichero).
 */
function migrateLinearSeasons(db: DB): void {
  for (const series of db.series) {
    const plan = planLinearSeasonMigration(series, db.seasons, db.nodes, db.choices);
    if (!plan) continue;
    const ts = series.created_at ?? new Date().toISOString();
    db.seasons.push({ ...plan.season, created_at: ts, updated_at: ts });
    for (const e of plan.episodes) {
      const n = db.nodes.find((x) => x.id === e.node_id);
      if (n && !n.season_id) {
        n.season_id = plan.season.id;
        n.episode_number = e.episode_number;
      }
    }
  }
}

function migrateLegacyJobStatus(db: DB): void {
  for (const j of db.jobs) {
    // "pending" (MVP anterior) → "queued" (aún no se ha intentado enviar al proveedor).
    if ((j.status as string) === "pending") j.status = "queued";
  }
}

// Estado del repo COMPARTIDO por todo el proceso vía globalThis. Next compila este módulo más de una
// vez en el mismo proceso (bundle de instrumentation/motor de jobs vs. bundles de rutas, y en dev cada
// recarga en caliente): con estado por módulo cada copia tenía su propia caché y su propio volcado
// diferido, y la última en escribir pisaba los cambios de la otra (p. ej. se perdía el mensaje del
// asistente con un tool_use mientras el motor actualizaba jobs → tool_result huérfano → 400).
interface JsonRepoState {
  cache: DB | null;
  cacheMtimeMs: number; // mtime del fichero que corresponde a la caché actual
  writeTimer: ReturnType<typeof setTimeout> | null;
  dirty: boolean;
  flushChain: Promise<void>;
  tmpSeq: number;
  exitHookInstalled: boolean;
  /** Escrituras PROPIAS en curso (writeFile → rename → stat). Mientras > 0, el mtime del fichero no
   * coincide aún con `cacheMtimeMs` y un load() creería que lo cambió otro proceso: recargaba del disco
   * en mitad de una operación y su cambio se perdía (jobs «encolados» que no existían, 22-12-2026). */
  writing?: number;
  /** Recarga del disco en curso, compartida por todos los load() que coincidan. */
  loading?: Promise<DB> | null;
}
const G = globalThis as typeof globalThis & { __dedaloJsonRepo?: JsonRepoState };
const S: JsonRepoState = (G.__dedaloJsonRepo ??= {
  cache: null, cacheMtimeMs: 0, writeTimer: null, dirty: false,
  flushChain: Promise.resolve(), tmpSeq: 0, exitHookInstalled: false,
});

// Escrituras: la caché en memoria es la fuente de verdad (persist() la actualiza al instante y
// devuelve enseguida); el volcado a disco se COALESCE con un debounce corto, para que una ráfaga de
// escrituras (p. ej. varias tools del Director en el mismo turno) produzca UN solo fichero reescrito
// en vez de uno por cada cambio. El fichero es grande (ya ~14 MB): además se escribe compacto (sin
// indentar) y de forma atómica (fichero temporal + rename), para no corromperlo si el proceso muere
// a mitad de escritura. Se fuerza un volcado final al salir del proceso (`beforeExit`).
const WRITE_DEBOUNCE_MS = 150;

/**
 * Colecciones añadidas después de que una caché ya estuviera cargada (recarga en caliente del módulo
 * con el proceso vivo): se crean vacías y se aplican sus migraciones en memoria.
 */
function ensureCollections(db: DB): DB {
  if (!Array.isArray(db.seasons)) {
    db.seasons = [];
    migrateLinearSeasons(db);
  }
  if (!Array.isArray(db.series_languages)) db.series_languages = [];
  if (!Array.isArray(db.translations)) db.translations = [];
  migrateLegacyDubs(db);
  return db;
}

/**
 * `series.dubs` (borrador del doblaje, 24-12-2026, nunca llegó a datos reales) → `series_languages`. En
 * memoria; se persiste con la siguiente escritura.
 */
function migrateLegacyDubs(db: DB): void {
  for (const series of db.series) {
    const legacy = series as Series & { dubs?: Partial<SeriesLanguage>[] | null };
    if (!("dubs" in legacy)) continue;
    for (const d of legacy.dubs ?? []) {
      if (!d.lang || db.series_languages.some((l) => l.series_id === series.id && l.lang === d.lang)) continue;
      db.series_languages.push({
        id: nanoid(16), series_id: series.id, lang: d.lang, role: "dub", status: d.status ?? "text", published: false,
        error: d.error ?? null, cost_usd: d.cost_usd ?? null, created_at: d.created_at ?? new Date().toISOString(), updated_at: d.updated_at ?? null,
      });
    }
    delete legacy.dubs;
  }
}

async function load(): Promise<DB> {
  return ensureCollections(await loadRaw());
}

async function loadRaw(): Promise<DB> {
  try {
    const stat = await fs.stat(DB_FILE);
    // Invalida la caché si el fichero cambió por fuera (seeds, otro proceso, edición manual).
    // Sin esto, el server arranca con un snapshot y nunca ve series creadas externamente → 404 fantasma.
    // Solo un fichero MÁS NUEVO que nuestra última escritura viene de fuera. Un stat que vuelve con el
    // mtime anterior (lanzado antes de nuestro rename) no debe provocar una recarga.
    if (S.cache && stat.mtimeMs <= S.cacheMtimeMs) return S.cache;
    // Con cambios en memoria aún sin volcar, la memoria manda: recargar del disco los perdería.
    if (S.cache && S.dirty) return S.cache;
    // Escritura propia a medias: el mtime nuevo es nuestro, no de otro proceso.
    if (S.cache && (S.writing ?? 0) > 0) return S.cache;
    // Una sola recarga a la vez: varias lecturas en paralelo creaban cachés distintas y la última en
    // llegar pisaba los cambios hechos sobre la primera (jobs «encolados» que desaparecían).
    if (!S.loading) {
      S.loading = reloadFromDisk(stat.mtimeMs).finally(() => {
        S.loading = null;
      });
    }
    return await S.loading;
  } catch {
    if (!S.cache) S.cache = structuredClone(EMPTY);
  }
  return S.cache!;
}

async function reloadFromDisk(mtimeMs: number): Promise<DB> {
  const before = S.cache;
  const raw = await fs.readFile(DB_FILE, "utf8");
  // Si mientras se leía alguien cambió la caché o empezó a escribir, la lectura ya es vieja.
  if (S.cache !== before || S.dirty || (S.writing ?? 0) > 0) return S.cache ?? structuredClone(EMPTY);
  const parsed: DB = { ...EMPTY, ...JSON.parse(raw) };
  migrateLegacyJobStatus(parsed);
  migrateLegacyShotFrames(parsed);
  migrateLinearSeasons(parsed);
  S.cache = parsed;
  S.cacheMtimeMs = mtimeMs;
  return parsed;
}

/** Vuelca `S.cache` a disco: compacto, atómico (temp + rename). Serializado con `S.flushChain`. */
async function writeToDisk(db: DB): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.${S.tmpSeq++}.tmp`;
  S.writing = (S.writing ?? 0) + 1;
  try {
    await fs.writeFile(tmp, JSON.stringify(db), "utf8");
    await fs.rename(tmp, DB_FILE);
    // Sella el mtime de nuestra propia escritura para no recargar innecesariamente en el próximo load().
    try {
      S.cacheMtimeMs = (await fs.stat(DB_FILE)).mtimeMs;
    } catch {
      /* noop */
    }
  } finally {
    S.writing = Math.max(0, (S.writing ?? 1) - 1);
  }
}

/** Vuelca ya mismo si hay cambios pendientes (debounce o no). Usado por el timer y por el flush de salida. */
async function flushNow(): Promise<void> {
  if (S.writeTimer) {
    clearTimeout(S.writeTimer);
    S.writeTimer = null;
  }
  if (!S.dirty || !S.cache) return;
  S.dirty = false;
  const db = S.cache;
  S.flushChain = S.flushChain.then(() => writeToDisk(db));
  await S.flushChain;
}

function scheduleFlush(): void {
  S.dirty = true;
  if (S.writeTimer) return;
  S.writeTimer = setTimeout(() => {
    S.writeTimer = null;
    void flushNow().catch((err) => console.error("[repo/json] error al escribir db.json:", err));
  }, WRITE_DEBOUNCE_MS);
  S.writeTimer.unref?.();
}

function installExitHook(): void {
  if (S.exitHookInstalled || typeof process === "undefined") return;
  S.exitHookInstalled = true;
  // beforeExit permite trabajo async antes de que el proceso termine (a diferencia de "exit").
  process.on("beforeExit", () => {
    void flushNow().catch((err) => console.error("[repo/json] error al volcar db.json al salir:", err));
  });
}

/**
 * Actualiza la caché en memoria (fuente de verdad: los `load()` posteriores la ven al instante) y
 * programa el volcado a disco (coalescido). No espera a que el fichero quede escrito.
 */
async function persist(db: DB): Promise<void> {
  S.cache = db;
  installExitHook();
  scheduleFlush();
}

const now = () => new Date().toISOString();
const id = () => nanoid(16);

/**
 * Sella created_by y updated_by en un objeto con el actor actual.
 * Para create: sella ambos; para update: solo updated_by.
 */
function sealAuditFields(obj: any, isCreate: boolean) {
  const actor = currentActor();
  const login = actor.login;
  if (isCreate) {
    obj.created_by = login;
  }
  obj.updated_by = login;
}

/**
 * Escribe una entrada de auditoría en el log.
 */
async function writeAudit(
  db: DB,
  action: "create" | "update" | "delete",
  entity: string,
  entityId: string,
  seriesId: string | null,
  details?: Record<string, unknown>
) {
  const actor = currentActor();
  const entry: AuditEntry = {
    id: id(),
    actor_login: actor.login,
    actor_email: actor.correo,
    action,
    entity,
    entity_id: entityId,
    series_id: seriesId,
    details: details ?? null,
    created_at: now(),
  };
  db.audit.push(entry);
}

export class JsonRepo implements Repo {
  async listSeries() {
    const db = await load();
    return [...db.series].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  }
  async getSeries(sid: string) {
    const db = await load();
    return db.series.find((s) => s.id === sid) ?? null;
  }
  async createSeries(input: Partial<Series> & { title: string }) {
    const db = await load();
    const row: Series = {
      id: input.id ?? id(),
      title: input.title,
      logline: input.logline ?? null,
      synopsis: input.synopsis ?? null,
      genre: input.genre ?? null,
      tone: input.tone ?? null,
      visual_style: input.visual_style ?? null,
      format: input.format ?? "interactive",
      type: input.type ?? "serie",
      age_rating: input.age_rating ?? null,
      language: input.language ?? "es-ES",
      aspect_ratio: input.aspect_ratio ?? "9:16",
      status: input.status ?? "draft",
      cover_url: input.cover_url ?? null,
      owner: input.owner ?? null,
      skill: input.skill ?? null,
      protagonist: input.protagonist ?? null,
      protagonist_desire: input.protagonist_desire ?? null,
      secret: input.secret ?? null,
      clues: input.clues ?? null,
      truth: input.truth ?? null,
      era: input.era ?? null,
      visual_style_spec: input.visual_style_spec ?? null,
      episode_count: input.episode_count ?? null,
      episode_duration_seconds: input.episode_duration_seconds ?? null,
      production_settings: input.production_settings ?? null,
      wizard: input.wizard ?? null,
      storyboard_approved_at: input.storyboard_approved_at ?? null,
      created_at: now(),
      updated_at: now(),
    };
    sealAuditFields(row, true);
    db.series.push(row);
    await writeAudit(db, "create", "series", row.id, row.id, { title: row.title });
    await persist(db);
    return row;
  }
  async updateSeries(sid: string, patch: Partial<Series>) {
    const db = await load();
    const row = db.series.find((s) => s.id === sid);
    if (!row) throw new Error(`series ${sid} no existe`);
    sealAuditFields(row, false);
    Object.assign(row, patch, { updated_at: now() });
    sealAuditFields(row, false); // aplicar después del assign por si patch trae created_by/updated_by
    await writeAudit(db, "update", "series", sid, sid, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }

  async listCharacters(seriesId: string) {
    const db = await load();
    return db.characters.filter((c) => c.series_id === seriesId);
  }
  async createCharacter(input: Partial<Character> & { series_id: string; name: string }) {
    const db = await load();
    const row: Character = {
      id: input.id ?? id(),
      series_id: input.series_id,
      name: input.name,
      alias: input.alias ?? null,
      kind: input.kind ?? "character",
      age: input.age ?? null,
      role: input.role ?? null,
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      base_image_url: input.base_image_url ?? null,
      voice_id: input.voice_id ?? null,
      personality: input.personality ?? null,
      face: input.face ?? null,
      hair: input.hair ?? null,
      build: input.build ?? null,
      wardrobe: input.wardrobe ?? null,
      distinctive_trait: input.distinctive_trait ?? null,
      voice_description: input.voice_description ?? null,
      locked_prompt: input.locked_prompt ?? null,
      portrait_url: input.portrait_url ?? null,
      sheet_url: input.sheet_url ?? null,
      wardrobe_variants: input.wardrobe_variants ?? null,
      voice: input.voice ?? null,
      created_at: now(),
    };
    sealAuditFields(row, true);
    db.characters.push(row);
    await writeAudit(db, "create", "character", row.id, row.series_id, { name: row.name });
    await persist(db);
    return row;
  }
  async updateCharacter(cid: string, patch: Partial<Character>) {
    const db = await load();
    const row = db.characters.find((c) => c.id === cid);
    if (!row) throw new Error(`character ${cid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "character", cid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteCharacter(cid: string) {
    const db = await load();
    const row = db.characters.find((c) => c.id === cid);
    if (row) {
      await writeAudit(db, "delete", "character", cid, row.series_id);
    }
    db.characters = db.characters.filter((c) => c.id !== cid);
    await persist(db);
  }

  async listLocations(seriesId: string) {
    const db = await load();
    return db.locations.filter((l) => l.series_id === seriesId);
  }
  async createLocation(input: Partial<SeriesLocation> & { series_id: string; name: string }) {
    const db = await load();
    const row: SeriesLocation = {
      id: input.id ?? id(),
      series_id: input.series_id,
      name: input.name,
      alias: input.alias ?? null,
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      image_url: input.image_url ?? null,
      ref_image_urls: input.ref_image_urls ?? null,
      kind: input.kind ?? null,
      era_state: input.era_state ?? null,
      default_light: input.default_light ?? null,
      atmosphere: input.atmosphere ?? null,
      fixed_elements: input.fixed_elements ?? null,
      layout: input.layout ?? null,
      locked_prompt: input.locked_prompt ?? null,
      sheet_url: input.sheet_url ?? null,
      created_at: now(),
    };
    sealAuditFields(row, true);
    db.locations.push(row);
    await writeAudit(db, "create", "location", row.id, row.series_id, { name: row.name });
    await persist(db);
    return row;
  }
  async updateLocation(lid: string, patch: Partial<SeriesLocation>) {
    const db = await load();
    const row = db.locations.find((l) => l.id === lid);
    if (!row) throw new Error(`location ${lid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "location", lid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteLocation(lid: string) {
    const db = await load();
    const row = db.locations.find((l) => l.id === lid);
    if (row) {
      await writeAudit(db, "delete", "location", lid, row.series_id);
    }
    db.locations = db.locations.filter((l) => l.id !== lid);
    await persist(db);
  }

  async listProps(seriesId: string) {
    const db = await load();
    return db.props.filter((p) => p.series_id === seriesId);
  }
  async createProp(input: Partial<Prop> & { series_id: string; name: string }) {
    const db = await load();
    const row: Prop = {
      id: input.id ?? id(),
      series_id: input.series_id,
      name: input.name,
      alias: input.alias ?? null,
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      image_url: input.image_url ?? null,
      plot_role: input.plot_role ?? null,
      shape_size: input.shape_size ?? null,
      materials: input.materials ?? null,
      distinctive_trait: input.distinctive_trait ?? null,
      state: input.state ?? null,
      locked_prompt: input.locked_prompt ?? null,
      sheet_url: input.sheet_url ?? null,
      created_at: now(),
    };
    sealAuditFields(row, true);
    db.props.push(row);
    await writeAudit(db, "create", "prop", row.id, row.series_id, { name: row.name });
    await persist(db);
    return row;
  }
  async updateProp(pid: string, patch: Partial<Prop>) {
    const db = await load();
    const row = db.props.find((p) => p.id === pid);
    if (!row) throw new Error(`prop ${pid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "prop", pid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteProp(pid: string) {
    const db = await load();
    const row = db.props.find((p) => p.id === pid);
    if (row) {
      await writeAudit(db, "delete", "prop", pid, row.series_id);
    }
    db.props = db.props.filter((p) => p.id !== pid);
    await persist(db);
  }

  async listVariables(seriesId: string) {
    const db = await load();
    return db.variables.filter((v) => v.series_id === seriesId);
  }
  async createVariable(input: Partial<Variable> & { series_id: string; name: string }) {
    const db = await load();
    const row: Variable = {
      id: input.id ?? id(),
      series_id: input.series_id,
      name: input.name,
      initial_value: input.initial_value ?? null,
      description: input.description ?? null,
    };
    sealAuditFields(row, true);
    db.variables.push(row);
    await writeAudit(db, "create", "variable", row.id, row.series_id, { name: row.name });
    await persist(db);
    return row;
  }
  async updateVariable(vid: string, patch: Partial<Variable>) {
    const db = await load();
    const row = db.variables.find((v) => v.id === vid);
    if (!row) throw new Error(`variable ${vid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "variable", vid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteVariable(vid: string) {
    const db = await load();
    const row = db.variables.find((v) => v.id === vid);
    if (row) {
      await writeAudit(db, "delete", "variable", vid, row.series_id);
    }
    db.variables = db.variables.filter((v) => v.id !== vid);
    await persist(db);
  }

  async listSeasons(seriesId: string) {
    const db = await load();
    return sortSeasons(db.seasons.filter((s) => s.series_id === seriesId));
  }
  async getSeason(sid: string) {
    const db = await load();
    return db.seasons.find((s) => s.id === sid) ?? null;
  }
  async createSeason(input: Partial<Season> & { series_id: string; number: number }) {
    const db = await load();
    const kind = input.kind ?? "season";
    if (db.seasons.some((s) => s.series_id === input.series_id && s.kind === kind && s.number === input.number)) {
      throw new Error(`ya existe ${kind === "season" ? "la temporada" : "el acto"} ${input.number} en la serie ${input.series_id}`);
    }
    const row: Season = {
      id: input.id ?? id(),
      series_id: input.series_id,
      kind,
      number: input.number,
      title: input.title ?? null,
      logline: input.logline ?? null,
      arc: input.arc ?? null,
      finale_hook: input.finale_hook ?? null,
      episode_count: input.episode_count ?? null,
      status: input.status ?? "planning",
      cover_url: input.cover_url ?? null,
      created_at: now(),
      updated_at: now(),
    };
    sealAuditFields(row, true);
    db.seasons.push(row);
    await writeAudit(db, "create", "season", row.id, row.series_id, { kind: row.kind, number: row.number, title: row.title });
    await persist(db);
    return row;
  }
  async updateSeason(sid: string, patch: Partial<Season>) {
    const db = await load();
    const row = db.seasons.find((s) => s.id === sid);
    if (!row) throw new Error(`temporada ${sid} no existe`);
    const { id: _id, series_id: _sid, created_at: _c, ...rest } = patch;
    void _id; void _sid; void _c;
    Object.assign(row, rest, { updated_at: now() });
    sealAuditFields(row, false);
    await writeAudit(db, "update", "season", sid, row.series_id, { keys: Object.keys(rest) });
    await persist(db);
    return row;
  }
  async deleteSeason(sid: string) {
    const db = await load();
    const row = db.seasons.find((s) => s.id === sid);
    if (row) await writeAudit(db, "delete", "season", sid, row.series_id);
    db.seasons = db.seasons.filter((s) => s.id !== sid);
    for (const n of db.nodes) {
      if (n.season_id === sid) {
        n.season_id = null;
        n.episode_number = null;
      }
    }
    await persist(db);
  }

  async listNodes(seriesId: string) {
    const db = await load();
    return db.nodes.filter((n) => n.series_id === seriesId);
  }
  async getNode(nid: string) {
    const db = await load();
    return db.nodes.find((n) => n.id === nid) ?? null;
  }
  async getNodeByCode(seriesId: string, code: string) {
    const db = await load();
    return db.nodes.find((n) => n.series_id === seriesId && n.code === code) ?? null;
  }
  async createNode(input: Partial<StoryNode> & { series_id: string; code: string }) {
    const db = await load();
    const row: StoryNode = {
      id: input.id ?? id(),
      series_id: input.series_id,
      season_id: input.season_id ?? null,
      episode_number: input.episode_number ?? null,
      code: input.code,
      title: input.title ?? null,
      summary: input.summary ?? null,
      script: input.script ?? null,
      location_id: input.location_id ?? null,
      is_start: input.is_start ?? false,
      is_ending: input.is_ending ?? false,
      ending_label: input.ending_label ?? null,
      decision_prompt: input.decision_prompt ?? null,
      decision_cue: input.decision_cue ?? "end",
      cliffhanger: input.cliffhanger ?? null,
      pos_x: input.pos_x ?? 0,
      pos_y: input.pos_y ?? 0,
      created_at: now(),
      updated_at: now(),
    };
    sealAuditFields(row, true);
    db.nodes.push(row);
    await writeAudit(db, "create", "node", row.id, row.series_id, { code: row.code, title: row.title });
    await persist(db);
    return row;
  }
  async updateNode(nid: string, patch: Partial<StoryNode>) {
    const db = await load();
    const row = db.nodes.find((n) => n.id === nid);
    if (!row) throw new Error(`node ${nid} no existe`);
    Object.assign(row, patch, { updated_at: now() });
    sealAuditFields(row, false);
    await writeAudit(db, "update", "node", nid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteNode(nid: string) {
    const db = await load();
    const row = db.nodes.find((n) => n.id === nid);
    // borra el nodo y, en cascada, sus decisiones (entrantes/salientes) y planos
    if (row) {
      await writeAudit(db, "delete", "node", nid, row.series_id, { cascade: true });
    }
    db.nodes = db.nodes.filter((n) => n.id !== nid);
    db.choices = db.choices.filter((c) => c.from_node_id !== nid && c.to_node_id !== nid);
    db.shots = db.shots.filter((s) => s.node_id !== nid);
    db.lines = db.lines.filter((l) => l.node_id !== nid);
    await persist(db);
  }

  async listChoices(seriesId: string) {
    const db = await load();
    return db.choices.filter((c) => c.series_id === seriesId);
  }
  async createChoice(input: Partial<Choice> & { series_id: string; from_node_id: string; to_node_id: string; label: string }) {
    const db = await load();
    const row: Choice = {
      id: input.id ?? id(),
      series_id: input.series_id,
      from_node_id: input.from_node_id,
      to_node_id: input.to_node_id,
      label: input.label,
      effect: input.effect ?? null,
      order_index: input.order_index ?? 0,
      created_at: now(),
    };
    sealAuditFields(row, true);
    db.choices.push(row);
    await writeAudit(db, "create", "choice", row.id, row.series_id, { from: row.from_node_id, to: row.to_node_id, label: row.label });
    await persist(db);
    return row;
  }
  async updateChoice(cid: string, patch: Partial<Choice>) {
    const db = await load();
    const row = db.choices.find((c) => c.id === cid);
    if (!row) throw new Error(`choice ${cid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "choice", cid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteChoice(cid: string) {
    const db = await load();
    const row = db.choices.find((c) => c.id === cid);
    if (row) {
      await writeAudit(db, "delete", "choice", cid, row.series_id);
    }
    db.choices = db.choices.filter((c) => c.id !== cid);
    await persist(db);
  }

  async listShots(seriesId: string) {
    const db = await load();
    return db.shots.filter((s) => s.series_id === seriesId).sort((a, b) => a.order_index - b.order_index);
  }
  async createShot(input: Partial<Shot> & { series_id: string; node_id: string }) {
    const db = await load();
    const row: Shot = {
      id: input.id ?? id(),
      series_id: input.series_id,
      node_id: input.node_id,
      order_index: input.order_index ?? 0,
      shot_type: input.shot_type ?? null,
      duration_seconds: input.duration_seconds ?? 5,
      description: input.description ?? null,
      frame_prompt: input.frame_prompt ?? null,
      motion_prompt: input.motion_prompt ?? null,
      tech_prompt: input.tech_prompt ?? null,
      aspect_ratio: input.aspect_ratio ?? null,
      dialogue: input.dialogue ?? null,
      character_ids: input.character_ids ?? null,
      wardrobe_looks: input.wardrobe_looks ?? null,
      camera_motion: input.camera_motion ?? null,
      requires_lip_sync: input.requires_lip_sync ?? false,
      clip_video_url: input.clip_video_url ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      resolution: input.resolution ?? null,
      reference_mode: input.reference_mode ?? null,
      reference_image_urls: input.reference_image_urls ?? null,
      playback_speed: input.playback_speed ?? 1.0,
      generation_mode: input.generation_mode ?? null,
      start_frame_url: input.start_frame_url ?? null,
      end_frame_url: input.end_frame_url ?? null,
      last_frame_url: input.last_frame_url ?? null,
      last_frame_context: input.last_frame_context ?? null,
      start_context: input.start_context ?? null,
      state_after: input.state_after ?? null,
      axis: input.axis ?? null,
      clip_kind: input.clip_kind ?? "scene", // escena montada por defecto en todo plano nuevo
      timeline: input.timeline ?? null,
      sound: input.sound ?? null,
      on_screen_text: input.on_screen_text ?? null,
      continuity_check: input.continuity_check ?? null,
      scene_review: input.scene_review ?? null,
      reference_audio_urls: input.reference_audio_urls ?? null,
      transition: input.transition ?? "continue",
      context: input.context ?? null,
      location_id: input.location_id ?? null,
      clip_stale: input.clip_stale ?? false,
      prop_ids: input.prop_ids ?? null,
      music_override: input.music_override ?? null,
      audio_mode: input.audio_mode ?? "references", // voces siempre por referencia (27-12-2026)
      scene_id: input.scene_id ?? null,
      beat_ids: input.beat_ids ?? null,
      continuity_states: input.continuity_states ?? null,
      take_reviews: input.take_reviews ?? null,
      status: input.status ?? "planned",
      cost_usd: input.cost_usd ?? 0,
      created_at: now(),
      updated_at: now(),
    };
    sealAuditFields(row, true);
    db.shots.push(row);
    await writeAudit(db, "create", "shot", row.id, row.series_id, { node_id: row.node_id, order_index: row.order_index });
    await persist(db);
    return row;
  }
  async updateShot(sid: string, patch: Partial<Shot>) {
    const db = await load();
    const row = db.shots.find((s) => s.id === sid);
    if (!row) throw new Error(`shot ${sid} no existe`);
    patch = withApprovalRules(row, patch, currentActor().login ?? null);
    Object.assign(row, patch, { updated_at: now() });
    sealAuditFields(row, false);
    await writeAudit(db, "update", "shot", sid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteShot(sid: string) {
    const db = await load();
    const row = db.shots.find((s) => s.id === sid);
    if (row) {
      await writeAudit(db, "delete", "shot", sid, row.series_id);
    }
    db.shots = db.shots.filter((s) => s.id !== sid);
    // Cascada: el habla (narración/diálogos) cuelga del plano.
    db.lines = db.lines.filter((l) => l.shot_id !== sid);
    await persist(db);
  }

  async listLines(seriesId: string) {
    const db = await load();
    return db.lines.filter((l) => l.series_id === seriesId).sort((a, b) => a.order_index - b.order_index);
  }
  async createLine(input: Partial<DialogueLine> & { series_id: string; node_id: string; text: string }) {
    const db = await load();
    const row: DialogueLine = {
      id: input.id ?? id(),
      series_id: input.series_id,
      node_id: input.node_id,
      shot_id: input.shot_id ?? null,
      beat_index: input.beat_index ?? null,
      order_index: input.order_index ?? 0,
      kind: input.kind ?? "dialogue",
      character_id: input.character_id ?? null,
      speaker: input.speaker ?? null,
      text: input.text,
      voice_id: input.voice_id ?? null,
      direction: input.direction ?? null,
      voice_fx: input.voice_fx ?? null,
      timing: input.timing ?? null,
      translations: input.translations ?? null,
      audio_url: input.audio_url ?? null,
      status: input.status ?? "pending",
      cost_usd: input.cost_usd ?? 0,
      created_at: now(),
    };
    sealAuditFields(row, true);
    db.lines.push(row);
    await writeAudit(db, "create", "line", row.id, row.series_id, { node_id: row.node_id, speaker: row.speaker });
    await persist(db);
    return row;
  }
  async updateLine(lid: string, patch: Partial<DialogueLine>) {
    const db = await load();
    const row = db.lines.find((l) => l.id === lid);
    if (!row) throw new Error(`line ${lid} no existe`);
    Object.assign(row, patch);
    sealAuditFields(row, false);
    await writeAudit(db, "update", "line", lid, row.series_id, { keys: Object.keys(patch) });
    await persist(db);
    return row;
  }
  async deleteLine(lid: string) {
    const db = await load();
    const row = db.lines.find((l) => l.id === lid);
    if (row) {
      await writeAudit(db, "delete", "line", lid, row.series_id);
    }
    db.lines = db.lines.filter((l) => l.id !== lid);
    await persist(db);
  }
  async deleteLinesOfShot(shotId: string) {
    const db = await load();
    db.lines = db.lines.filter((l) => l.shot_id !== shotId);
    await persist(db);
  }

  async listSeriesLanguages(seriesId: string) {
    const db = await load();
    return sortLanguages(db.series_languages.filter((l) => l.series_id === seriesId));
  }
  async listLanguageVersions(lang: string) {
    const db = await load();
    return db.series_languages.filter((l) => l.lang === lang);
  }
  async upsertSeriesLanguage(seriesId: string, lang: string, patch: Partial<SeriesLanguage>) {
    const db = await load();
    let row = db.series_languages.find((l) => l.series_id === seriesId && l.lang === lang);
    const { id: _i, series_id: _s, lang: _l, created_at: _c, ...rest } = patch;
    void _i; void _s; void _l; void _c;
    if (row) {
      Object.assign(row, rest, { updated_at: now() });
      await writeAudit(db, "update", "series_language", row.id, seriesId, rest);
    } else {
      row = {
        id: id(), series_id: seriesId, lang, role: rest.role ?? "dub", status: null, published: false,
        cover_url: null, cover_source_url: null, cover_title_text: null, error: null, cost_usd: null,
        ...rest, created_at: now(), updated_at: now(),
      } as SeriesLanguage;
      db.series_languages.push(row);
      await writeAudit(db, "create", "series_language", row.id, seriesId, { lang, role: row.role });
    }
    await persist(db);
    return row;
  }
  async deleteSeriesLanguage(seriesId: string, lang: string) {
    const db = await load();
    const row = db.series_languages.find((l) => l.series_id === seriesId && l.lang === lang);
    if (!row) return;
    db.series_languages = db.series_languages.filter((l) => l !== row);
    await writeAudit(db, "delete", "series_language", row.id, seriesId, { lang });
    await persist(db);
  }
  async listTranslations(seriesId: string, lang?: string) {
    const db = await load();
    return db.translations.filter((t) => t.series_id === seriesId && (!lang || t.lang === lang));
  }
  async upsertTranslation(input: Omit<Translation, "id" | "updated_at">) {
    const db = await load();
    let row = db.translations.find(
      (t) => t.lang === input.lang && t.entity === input.entity && t.entity_id === input.entity_id && t.field === input.field,
    );
    if (row) Object.assign(row, input, { updated_at: now() });
    else {
      row = { ...input, id: id(), updated_at: now() };
      db.translations.push(row);
    }
    await persist(db);
    return row;
  }
  async deleteTranslations(seriesId: string, lang: string, filter?: { entity: TranslationEntity; entity_id: string; field?: TranslationField }) {
    const db = await load();
    db.translations = db.translations.filter(
      (t) => !(t.series_id === seriesId && t.lang === lang && (!filter || (t.entity === filter.entity && t.entity_id === filter.entity_id && (!filter.field || t.field === filter.field)))),
    );
    await persist(db);
  }

  async listCharacterRefs(characterId: string) {
    const db = await load();
    return db.character_refs.filter((r) => r.character_id === characterId);
  }
  async createCharacterRef(input: Partial<CharacterRef> & { character_id: string; kind: CharacterRef["kind"]; url: string }) {
    const db = await load();
    const row: CharacterRef = {
      id: input.id ?? id(),
      character_id: input.character_id,
      kind: input.kind,
      url: input.url,
      note: input.note ?? null,
      created_at: now(),
    };
    db.character_refs.push(row);
    await persist(db);
    return row;
  }
  async updateCharacterRef(rid: string, patch: Partial<CharacterRef>) {
    const db = await load();
    const row = db.character_refs.find((r) => r.id === rid);
    if (!row) throw new Error(`character_ref ${rid} no existe`);
    Object.assign(row, patch);
    await persist(db);
    return row;
  }
  async deleteCharacterRef(rid: string) {
    const db = await load();
    db.character_refs = db.character_refs.filter((r) => r.id !== rid);
    await persist(db);
  }

  async listJobs(seriesId: string) {
    const db = await load();
    return db.jobs.filter((j) => j.series_id === seriesId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }
  async getJob(jid: string) {
    const db = await load();
    return db.jobs.find((j) => j.id === jid) ?? null;
  }
  async createJob(input: Partial<Job> & { series_id: string; kind: Job["kind"] }) {
    const db = await load();
    const row: Job = {
      id: input.id ?? id(),
      series_id: input.series_id,
      kind: input.kind,
      provider: input.provider ?? null,
      model: input.model ?? null,
      payload: input.payload ?? null,
      request_debug: input.request_debug ?? null,
      label: input.label ?? null,
      target: input.target ?? null,
      batch_id: input.batch_id ?? null,
      order_index: input.order_index ?? null,
      depends_on_job_ids: input.depends_on_job_ids ?? null,
      ext_job_id: input.ext_job_id ?? null,
      execution_id: input.execution_id ?? null,
      status: input.status ?? "queued",
      error_code: input.error_code ?? null,
      attempts: input.attempts ?? 0,
      cost_usd: input.cost_usd ?? 0,
      cost_real_usd: input.cost_real_usd ?? null,
      raw_result_url: input.raw_result_url ?? null,
      result_url: input.result_url ?? null,
      error: input.error ?? null,
      node_id: input.node_id ?? null,
      shot_id: input.shot_id ?? null,
      locked_by: input.locked_by ?? null,
      locked_until: input.locked_until ?? null,
      submitted_at: input.submitted_at ?? null,
      started_at: input.started_at ?? null,
      finished_at: input.finished_at ?? null,
      reported_at: input.reported_at ?? null,
      created_at: now(),
      updated_at: now(),
    };
    // Jobs solo sellan created_by (no se actualizan manualmente)
    const actor = currentActor();
    row.created_by = actor.login;
    db.jobs.push(row);
    await writeAudit(db, "create", "job", row.id, row.series_id, { kind: row.kind });
    await persist(db);
    return row;
  }
  async updateJob(jid: string, patch: Partial<Job>) {
    const db = await load();
    const row = db.jobs.find((j) => j.id === jid);
    if (!row) throw new Error(`job ${jid} no existe`);
    Object.assign(row, patch, { updated_at: now() });
    // No se audita updateJob porque son actualizaciones del sistema (status, result_url, etc.)
    await persist(db);
    return row;
  }
  async listActiveJobs() {
    const db = await load();
    return db.jobs.filter((j) => isActiveJobStatus(j.status));
  }
  async listJobsByBatch(batchId: string) {
    const db = await load();
    return db.jobs.filter((j) => j.batch_id === batchId);
  }
  async listJobBatches(seriesId: string) {
    const db = await load();
    return db.job_batches.filter((b) => b.series_id === seriesId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }
  async getJobBatch(bid: string) {
    const db = await load();
    return db.job_batches.find((b) => b.id === bid) ?? null;
  }
  async createJobBatch(input: Partial<JobBatch> & { series_id: string; label: string }) {
    const db = await load();
    const actor = currentActor();
    const row: JobBatch = {
      id: input.id ?? id(),
      series_id: input.series_id,
      label: input.label,
      status: input.status ?? "active",
      total_jobs: input.total_jobs ?? 0,
      done_jobs: input.done_jobs ?? 0,
      failed_jobs: input.failed_jobs ?? 0,
      cost_estimated_usd: input.cost_estimated_usd ?? 0,
      cost_real_usd: input.cost_real_usd ?? 0,
      auto_reported_at: input.auto_reported_at ?? null,
      created_by: actor.login,
      created_at: now(),
      updated_at: now(),
      canceled_at: input.canceled_at ?? null,
    };
    db.job_batches.push(row);
    await writeAudit(db, "create", "job_batch", row.id, row.series_id, { label: row.label });
    await persist(db);
    return row;
  }
  async updateJobBatch(bid: string, patch: Partial<JobBatch>) {
    const db = await load();
    const row = db.job_batches.find((b) => b.id === bid);
    if (!row) throw new Error(`lote ${bid} no existe`);
    Object.assign(row, patch, { updated_at: now() });
    await persist(db);
    return row;
  }
  async listActiveJobBatches() {
    const db = await load();
    return db.job_batches.filter((b) => b.status === "active");
  }
  async deleteJob(jid: string) {
    const db = await load();
    const row = db.jobs.find((j) => j.id === jid);
    if (row) {
      await writeAudit(db, "delete", "job", jid, row.series_id);
    }
    db.jobs = db.jobs.filter((j) => j.id !== jid);
    await persist(db);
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

  async createSession(input: Partial<ChatSession>) {
    const db = await load();
    const row: ChatSession = {
      id: input.id ?? id(),
      series_id: input.series_id ?? null,
      title: input.title ?? null,
      llm_ref: input.llm_ref ?? null,
      cost_usd: input.cost_usd ?? 0,
      created_at: now(),
    };
    db.sessions.push(row);
    await persist(db);
    return row;
  }
  async getSession(sid: string) {
    const db = await load();
    return db.sessions.find((s) => s.id === sid) ?? null;
  }
  async listSessions(seriesId: string) {
    const db = await load();
    return db.sessions
      .filter((s) => s.series_id === seriesId)
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  }
  async addSessionCost(sid: string, delta: number) {
    const db = await load();
    const row = db.sessions.find((s) => s.id === sid);
    if (row) { row.cost_usd = Number((row.cost_usd + delta).toFixed(4)); await persist(db); }
  }
  async linkSessionToSeries(sid: string, seriesId: string) {
    const db = await load();
    const row = db.sessions.find((s) => s.id === sid);
    if (row && !row.series_id) { row.series_id = seriesId; await persist(db); }
  }
  async appendMessage(sessionId: string, role: ChatMessage["role"], content: unknown) {
    const db = await load();
    const row: ChatMessage = { id: id(), session_id: sessionId, role, content, created_at: now() };
    db.messages.push(row);
    await persist(db);
    return row;
  }
  async listMessages(sessionId: string) {
    const db = await load();
    return db.messages.filter((m) => m.session_id === sessionId);
  }

  // Provider Auth (OAuth) — cifrado opcional con DEDALO_SECRET_KEY
  async getProviderAuth(provider: string): Promise<ProviderAuth | null> {
    const db = await load();
    const row = db.provider_auth.find((a) => a.provider === provider);
    if (!row) return null;
    // Descifra si está cifrado
    return decryptProviderAuth(row);
  }

  async saveProviderAuth(provider: string, patch: Partial<ProviderAuth>): Promise<ProviderAuth> {
    const db = await load();
    const idx = db.provider_auth.findIndex((a) => a.provider === provider);
    const existing = idx >= 0 ? db.provider_auth[idx] : null;

    const row: ProviderAuth = {
      provider,
      client_information: patch.client_information !== undefined ? patch.client_information : (existing?.client_information ?? null),
      tokens: patch.tokens !== undefined ? patch.tokens : (existing?.tokens ?? null),
      code_verifier: patch.code_verifier !== undefined ? patch.code_verifier : (existing?.code_verifier ?? null),
      account: patch.account !== undefined ? patch.account : (existing?.account ?? null),
      created_at: existing?.created_at ?? now(),
      updated_at: now(),
    };

    // Cifra antes de guardar
    const encrypted = encryptProviderAuth(row);
    if (idx >= 0) {
      db.provider_auth[idx] = encrypted;
    } else {
      db.provider_auth.push(encrypted);
    }
    await persist(db);
    return row; // devuelve sin cifrar
  }

  async deleteProviderAuth(provider: string): Promise<void> {
    const db = await load();
    db.provider_auth = db.provider_auth.filter((a) => a.provider !== provider);
    await persist(db);
  }

  // Audit (trazabilidad)
  async appendAudit(entry: Omit<AuditEntry, "id" | "created_at">): Promise<void> {
    const db = await load();
    const row: AuditEntry = {
      id: id(),
      actor_login: entry.actor_login ?? null,
      actor_email: entry.actor_email ?? null,
      action: entry.action,
      entity: entry.entity,
      entity_id: entry.entity_id,
      series_id: entry.series_id ?? null,
      details: entry.details ?? null,
      created_at: now(),
    };
    db.audit.push(row);
    await persist(db);
  }

  async listAudit(seriesId: string, limit = 100): Promise<AuditEntry[]> {
    const db = await load();
    return db.audit
      .filter((a) => a.series_id === seriesId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, limit);
  }
}

// Cifrado opcional con AES-256-GCM (node:crypto)
// Si process.env.DEDALO_SECRET_KEY está definido, cifra client_information y tokens.
// Si no, se guardan en claro (TODO en producción).
function encryptProviderAuth(auth: ProviderAuth): ProviderAuth {
  const secretKey = process.env.DEDALO_SECRET_KEY;
  if (!secretKey) {
    // Sin clave: guarda en claro (modo desarrollo)
    return auth;
  }

  // Cifra client_information y tokens
  return {
    ...auth,
    client_information: auth.client_information ? encryptField(JSON.stringify(auth.client_information), secretKey) as unknown as Record<string, unknown> : null,
    tokens: auth.tokens ? encryptField(JSON.stringify(auth.tokens), secretKey) as unknown as Record<string, unknown> : null,
  };
}

function decryptProviderAuth(auth: ProviderAuth): ProviderAuth {
  const secretKey = process.env.DEDALO_SECRET_KEY;
  if (!secretKey) {
    // Sin clave: en claro
    return auth;
  }

  // Descifra client_information y tokens
  return {
    ...auth,
    client_information: auth.client_information ? JSON.parse(decryptField(auth.client_information as unknown as string, secretKey)) : null,
    tokens: auth.tokens ? JSON.parse(decryptField(auth.tokens as unknown as string, secretKey)) : null,
  };
}

function encryptField(plaintext: string, secretKey: string): string {
  const crypto = require("crypto");
  // Deriva una clave de 32 bytes a partir del secretKey
  const key = crypto.scryptSync(secretKey, "salt", 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();
  // Formato: iv:authTag:ciphertext
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

function decryptField(ciphertext: string, secretKey: string): string {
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
