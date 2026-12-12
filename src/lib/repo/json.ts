import { promises as fs } from "fs";
import path from "path";
import { nanoid } from "nanoid";
import type { Repo } from "./types";
import type {
  Series, Character, SeriesLocation, Prop, Variable, StoryNode, Choice, Shot,
  DialogueLine, CharacterRef, Job, ChatSession, ChatMessage, SeriesGraph, ProviderAuth, AuditEntry,
} from "@/lib/types";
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
  nodes: StoryNode[];
  choices: Choice[];
  shots: Shot[];
  lines: DialogueLine[];
  character_refs: CharacterRef[];
  jobs: Job[];
  sessions: ChatSession[];
  messages: ChatMessage[];
  provider_auth: ProviderAuth[];
  audit: AuditEntry[];
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const EMPTY: DB = {
  series: [], characters: [], locations: [], props: [], variables: [],
  nodes: [], choices: [], shots: [], lines: [], character_refs: [], jobs: [],
  sessions: [], messages: [], provider_auth: [], audit: [],
};

let cache: DB | null = null;
let cacheMtimeMs = 0; // mtime del fichero que corresponde a la caché actual
let writeChain: Promise<void> = Promise.resolve();

async function load(): Promise<DB> {
  try {
    const stat = await fs.stat(DB_FILE);
    // Invalida la caché si el fichero cambió por fuera (seeds, otro proceso, edición manual).
    // Sin esto, el server arranca con un snapshot y nunca ve series creadas externamente → 404 fantasma.
    if (cache && stat.mtimeMs === cacheMtimeMs) return cache;
    const raw = await fs.readFile(DB_FILE, "utf8");
    cache = { ...EMPTY, ...JSON.parse(raw) };
    cacheMtimeMs = stat.mtimeMs;
  } catch {
    if (!cache) cache = structuredClone(EMPTY);
  }
  return cache!;
}

async function persist(db: DB): Promise<void> {
  cache = db;
  // serializa las escrituras para no corromper el fichero
  writeChain = writeChain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf8");
    // Sella el mtime de nuestra propia escritura para no recargar innecesariamente en el próximo load().
    try { cacheMtimeMs = (await fs.stat(DB_FILE)).mtimeMs; } catch { /* noop */ }
  });
  return writeChain;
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
      format: input.format ?? "interactive",
      type: input.type ?? "serie",
      age_rating: input.age_rating ?? null,
      language: input.language ?? "es-ES",
      aspect_ratio: input.aspect_ratio ?? "9:16",
      status: input.status ?? "draft",
      cover_url: input.cover_url ?? null,
      owner: input.owner ?? null,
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
      age: input.age ?? null,
      role: input.role ?? null,
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      base_image_url: input.base_image_url ?? null,
      voice_id: input.voice_id ?? null,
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
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      image_url: input.image_url ?? null,
      ref_image_urls: input.ref_image_urls ?? null,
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
      description: input.description ?? null,
      image_prompt: input.image_prompt ?? null,
      image_url: input.image_url ?? null,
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
      camera_motion: input.camera_motion ?? null,
      requires_lip_sync: input.requires_lip_sync ?? false,
      frame_image_url: input.frame_image_url ?? null,
      clip_video_url: input.clip_video_url ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      resolution: input.resolution ?? null,
      reference_mode: input.reference_mode ?? null,
      reference_image_urls: input.reference_image_urls ?? null,
      playback_speed: input.playback_speed ?? 1.0,
      generation_mode: input.generation_mode ?? null,
      last_frame_url: input.last_frame_url ?? null,
      reference_audio_urls: input.reference_audio_urls ?? null,
      transition: input.transition ?? "continue",
      context: input.context ?? null,
      location_id: input.location_id ?? null,
      clip_stale: input.clip_stale ?? false,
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
      order_index: input.order_index ?? 0,
      kind: input.kind ?? "dialogue",
      character_id: input.character_id ?? null,
      speaker: input.speaker ?? null,
      text: input.text,
      voice_id: input.voice_id ?? null,
      direction: input.direction ?? null,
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
      ext_job_id: input.ext_job_id ?? null,
      status: input.status ?? "pending",
      attempts: input.attempts ?? 0,
      cost_usd: input.cost_usd ?? 0,
      result_url: input.result_url ?? null,
      error: input.error ?? null,
      node_id: input.node_id ?? null,
      shot_id: input.shot_id ?? null,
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
      nodes: await this.listNodes(seriesId),
      choices: await this.listChoices(seriesId),
      shots: await this.listShots(seriesId),
      lines: await this.listLines(seriesId),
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
