import type {
  Series, Character, SeriesLocation, Prop, Variable, Season, StoryNode, Choice, Shot,
  DialogueLine, CharacterRef, SeriesLanguage, Translation, TranslationEntity, TranslationField, Job, JobBatch, ChatSession, ChatMessage, SeriesGraph, ProviderAuth, AuditEntry,
} from "@/lib/types";

/** Contrato de persistencia. Lo implementan el backend JSON (demo) y MySQL (argo). */
export interface Repo {
  // Series
  listSeries(): Promise<Series[]>;
  getSeries(id: string): Promise<Series | null>;
  createSeries(input: Partial<Series> & { title: string }): Promise<Series>;
  updateSeries(id: string, patch: Partial<Series>): Promise<Series>;

  // Characters
  listCharacters(seriesId: string): Promise<Character[]>;
  createCharacter(input: Partial<Character> & { series_id: string; name: string }): Promise<Character>;
  updateCharacter(id: string, patch: Partial<Character>): Promise<Character>;
  deleteCharacter(id: string): Promise<void>;

  // Locations
  listLocations(seriesId: string): Promise<SeriesLocation[]>;
  createLocation(input: Partial<SeriesLocation> & { series_id: string; name: string }): Promise<SeriesLocation>;
  updateLocation(id: string, patch: Partial<SeriesLocation>): Promise<SeriesLocation>;
  deleteLocation(id: string): Promise<void>;

  // Props
  listProps(seriesId: string): Promise<Prop[]>;
  createProp(input: Partial<Prop> & { series_id: string; name: string }): Promise<Prop>;
  updateProp(id: string, patch: Partial<Prop>): Promise<Prop>;
  deleteProp(id: string): Promise<void>;

  // Variables
  listVariables(seriesId: string): Promise<Variable[]>;
  createVariable(input: Partial<Variable> & { series_id: string; name: string }): Promise<Variable>;
  updateVariable(id: string, patch: Partial<Variable>): Promise<Variable>;
  deleteVariable(id: string): Promise<void>;

  // Seasons (temporadas de una serie lineal / actos de un film interactivo)
  listSeasons(seriesId: string): Promise<Season[]>;
  getSeason(id: string): Promise<Season | null>;
  createSeason(input: Partial<Season> & { series_id: string; number: number }): Promise<Season>;
  updateSeason(id: string, patch: Partial<Season>): Promise<Season>;
  /** Borra la temporada; sus episodios NO se borran: quedan sin agrupar (season_id = null). */
  deleteSeason(id: string): Promise<void>;

  // Nodes
  listNodes(seriesId: string): Promise<StoryNode[]>;
  getNode(id: string): Promise<StoryNode | null>;
  getNodeByCode(seriesId: string, code: string): Promise<StoryNode | null>;
  createNode(input: Partial<StoryNode> & { series_id: string; code: string }): Promise<StoryNode>;
  updateNode(id: string, patch: Partial<StoryNode>): Promise<StoryNode>;
  deleteNode(id: string): Promise<void>;

  // Choices
  listChoices(seriesId: string): Promise<Choice[]>;
  createChoice(input: Partial<Choice> & { series_id: string; from_node_id: string; to_node_id: string; label: string }): Promise<Choice>;
  updateChoice(id: string, patch: Partial<Choice>): Promise<Choice>;
  deleteChoice(id: string): Promise<void>;

  // Shots
  listShots(seriesId: string): Promise<Shot[]>;
  createShot(input: Partial<Shot> & { series_id: string; node_id: string }): Promise<Shot>;
  updateShot(id: string, patch: Partial<Shot>): Promise<Shot>;
  deleteShot(id: string): Promise<void>;

  // Dialogue lines (narración + diálogos)
  listLines(seriesId: string): Promise<DialogueLine[]>;
  createLine(input: Partial<DialogueLine> & { series_id: string; node_id: string; text: string }): Promise<DialogueLine>;
  updateLine(id: string, patch: Partial<DialogueLine>): Promise<DialogueLine>;
  deleteLine(id: string): Promise<void>;
  /** Borra todas las líneas (narración/diálogo) de un plano, p. ej. antes de replanificarlas con `plan_shots`. */
  deleteLinesOfShot(shotId: string): Promise<void>;

  // Idiomas de la serie y textos traducidos (multidioma, migración 0020; ver SeriesLanguage en types.ts)
  /** Idiomas de una serie (original incluido si ya tiene fila). */
  listSeriesLanguages(seriesId: string): Promise<SeriesLanguage[]>;
  /** Idiomas de TODAS las series en `lang` (portal: «qué hay en francés»). */
  listLanguageVersions(lang: string): Promise<SeriesLanguage[]>;
  /** Crea o cambia la fila de un idioma (única por serie+lang). */
  upsertSeriesLanguage(seriesId: string, lang: string, patch: Partial<SeriesLanguage> & { role?: SeriesLanguage["role"] }): Promise<SeriesLanguage>;
  deleteSeriesLanguage(seriesId: string, lang: string): Promise<void>;
  /** Textos traducidos de una serie (de un idioma, o de todos). */
  listTranslations(seriesId: string, lang?: string): Promise<Translation[]>;
  /** Crea o cambia un texto (único por entity+entity_id+field+lang). */
  upsertTranslation(input: Omit<Translation, "id" | "updated_at">): Promise<Translation>;
  /** Borra textos de un idioma (todos, o los de una entidad). */
  deleteTranslations(seriesId: string, lang: string, filter?: { entity: TranslationEntity; entity_id: string; field?: TranslationField }): Promise<void>;

  // Character refs (referencias visuales)
  listCharacterRefs(characterId: string): Promise<CharacterRef[]>;
  createCharacterRef(input: Partial<CharacterRef> & { character_id: string; kind: CharacterRef["kind"]; url: string }): Promise<CharacterRef>;
  updateCharacterRef(id: string, patch: Partial<CharacterRef>): Promise<CharacterRef>;
  deleteCharacterRef(id: string): Promise<void>;

  // Jobs (cola de producción; motor en src/lib/jobs/engine.ts)
  listJobs(seriesId: string): Promise<Job[]>;
  getJob(id: string): Promise<Job | null>;
  createJob(input: Partial<Job> & { series_id: string; kind: Job["kind"] }): Promise<Job>;
  updateJob(id: string, patch: Partial<Job>): Promise<Job>;
  deleteJob(id: string): Promise<void>;
  /** Todos los jobs en estado NO terminal, de cualquier serie (recuperación/bucle del motor). */
  listActiveJobs(): Promise<Job[]>;
  /** Todos los jobs de un lote (terminales incluidos; para recalcular sus totales). */
  listJobsByBatch(batchId: string): Promise<Job[]>;

  // Lotes de producción (JobBatch)
  listJobBatches(seriesId: string): Promise<JobBatch[]>;
  getJobBatch(id: string): Promise<JobBatch | null>;
  createJobBatch(input: Partial<JobBatch> & { series_id: string; label: string }): Promise<JobBatch>;
  updateJobBatch(id: string, patch: Partial<JobBatch>): Promise<JobBatch>;
  /** Lotes con status "active", de cualquier serie (bucle del motor). */
  listActiveJobBatches(): Promise<JobBatch[]>;

  // Graph
  getGraph(seriesId: string): Promise<SeriesGraph | null>;

  // Sessions & messages
  createSession(input: Partial<ChatSession>): Promise<ChatSession>;
  getSession(id: string): Promise<ChatSession | null>;
  listSessions(seriesId: string): Promise<ChatSession[]>;
  addSessionCost(id: string, deltaUsd: number): Promise<void>;
  /** Vincula una sesión a la serie que se creó durante la conversación (solo si aún no tenía serie). */
  linkSessionToSeries(id: string, seriesId: string): Promise<void>;
  appendMessage(sessionId: string, role: ChatMessage["role"], content: unknown): Promise<ChatMessage>;
  listMessages(sessionId: string): Promise<ChatMessage[]>;

  // Provider Auth (OAuth)
  getProviderAuth(provider: string): Promise<ProviderAuth | null>;
  saveProviderAuth(provider: string, patch: Partial<ProviderAuth>): Promise<ProviderAuth>;
  deleteProviderAuth(provider: string): Promise<void>;

  // Audit (trazabilidad)
  appendAudit(entry: Omit<AuditEntry, "id" | "created_at">): Promise<void>;
  listAudit(seriesId: string, limit?: number): Promise<AuditEntry[]>;
}
