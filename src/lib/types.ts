// Modelo de dominio de DEDALO (espejo de db/migrations/0001_init.sql)

export type SeriesFormat = "interactive" | "linear";
export type SeriesType = "serie" | "cuento" | "audiolibro";
export type SeriesStatus = "draft" | "writing" | "producing" | "ready" | "published";

export interface Series {
  id: string;
  title: string;
  logline?: string | null;
  synopsis?: string | null;
  genre?: string | null;
  tone?: string | null;
  /**
   * Estilo visual / anclaje de época y vestuario de TODA la serie. Se añade a cada prompt de
   * fotograma (y vídeo) para que la IA no "modernice" ropa, atrezo ni escenario. P. ej.:
   * "Antigua Roma, siglo I d.C. Vestuario romano auténtico (túnicas, estolas, togas); arquitectura y
   * atrezo romanos; foto fija cinematográfica 35mm. SIN ropa, objetos ni escenarios modernos."
   */
  visual_style?: string | null;
  format: SeriesFormat;
  type: SeriesType;
  age_rating?: string | null;
  language: string;
  aspect_ratio: string;
  status: SeriesStatus;
  cover_url?: string | null;
  owner?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Character {
  id: string;
  series_id: string;
  name: string;
  age?: number | null;
  role?: string | null;
  description?: string | null;
  /** Prompt que usaría (o usó) la generación para crear la imagen base del personaje. */
  image_prompt?: string | null;
  base_image_url?: string | null;
  voice_id?: string | null;
  /** Clip de avatar hablante con lip-sync (temporal: voz propia del modelo, hoy en inglés). */
  avatar_clip_url?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

export interface SeriesLocation {
  id: string;
  series_id: string;
  name: string;
  description?: string | null;
  /** Prompt que usaría (o usó) la generación para crear la imagen de la localización. */
  image_prompt?: string | null;
  image_url?: string | null;
  /** Ángulos/assets adicionales de la misma localización (hasta 2 extra), permanentes. */
  ref_image_urls?: string[] | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

export interface Variable {
  id: string;
  series_id: string;
  name: string;
  initial_value?: string | null;
  description?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
}

export interface StoryNode {
  id: string;
  series_id: string;
  code: string;
  title?: string | null;
  summary?: string | null;
  script?: string | null;
  location_id?: string | null;
  is_start: boolean;
  is_ending: boolean;
  ending_label?: string | null;
  /** Prompt de decisión que se muestra al espectador antes de elegir. */
  decision_prompt?: string | null;
  /** Momento en que se pausa para mostrar las opciones: 'end' (final), 'start' (inicio), o timestamp. */
  decision_cue: string;
  /**
   * Nota de continuidad de la ESCENA: localización, momento del día, luz y vestuario/estado que deben
   * mantenerse IGUALES en todos los planos del nodo. Se añade a cada prompt de fotograma y vídeo para
   * evitar saltos (un clip de día y el siguiente de noche, o el personaje cambiando de sitio/ropa).
   * P. ej.: "Atardecer rojizo · callejón de la Subura · Marco con túnica de lino arena manchada de barro · luz de antorcha".
   */
  continuity?: string | null;
  /** Fotograma cinematográfico de la escena (poster del clip). */
  frame_image_url?: string | null;
  /** Clip de vídeo de la escena (ImageToVideo). */
  clip_video_url?: string | null;
  pos_x: number;
  pos_y: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Choice {
  id: string;
  series_id: string;
  from_node_id: string;
  to_node_id: string;
  label: string;
  effect?: string | null;
  order_index: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

export type ShotStatus = "planned" | "framing" | "animating" | "done" | "failed";
export type GenerationMode = "t2v" | "i2v" | "r2v" | "first_last";

export interface Shot {
  id: string;
  series_id: string;
  node_id: string;
  order_index: number;
  shot_type?: string | null;
  duration_seconds: number;
  description?: string | null;
  frame_prompt?: string | null;
  motion_prompt?: string | null;
  // Guión del clip: el texto único que se envía al proveedor (acción + habla + referencias
  // compiladas). Si es null, se compila automáticamente desde la escena; si tiene valor, es
  // el guión editado a mano y se envía tal cual. Es la "fuente de verdad" del prompt del clip.
  tech_prompt?: string | null;
  aspect_ratio?: string | null; // ratio del clip (por defecto, el de la serie)
  dialogue?: string | null;
  character_ids?: string[] | null;
  camera_motion?: string | null;
  requires_lip_sync: boolean;
  frame_image_url?: string | null;
  clip_video_url?: string | null;
  provider?: string | null;
  model?: string | null;
  resolution?: string | null;
  reference_mode?: string | null;
  reference_image_urls?: string[] | null;
  playback_speed: number;
  generation_mode?: GenerationMode | null;
  last_frame_url?: string | null;
  reference_audio_urls?: string[] | null;
  // Transición desde el plano anterior al montar: "continue" = empieza en su último fotograma
  // (continuidad visual); "cut" = corte de cámara (empieza limpio). Por defecto "continue".
  transition?: "continue" | "cut" | null;
  /**
   * Contexto visual de ESTE plano (localización, hora del día, luz, vestuario/estado). Es la unidad
   * de CONTINUIDAD: los planos que comparten contexto deben verse coherentes entre sí. Si es null, el
   * plano hereda la continuidad del nodo (`StoryNode.continuity`) — pertenece al contexto dominante de
   * la escena. Se rellena SOLO cuando el plano cambia de contexto a propósito (otro lugar, un salto
   * temporal, de día a noche…) para que la IA no lo fuerce a parecerse a los planos anteriores.
   * P. ej.: "Noche cerrada · pasadizo de esclavos bajo el palacio · antorcha única · Lucio con capa oscura".
   */
  context?: string | null;
  /**
   * Localización de ESTE plano (id de SeriesLocation). Es la referencia visual del LUGAR del clip: su
   * imagen base se adjunta como referencia a la generación. Si es null, el plano hereda la localización
   * del nodo (`StoryNode.location_id`). Se fija cuando un plano transcurre en un lugar distinto al
   * dominante del nodo (p. ej. dentro de una casa: salón, cocina, sótano son localizaciones distintas).
   */
  location_id?: string | null;
  // El clip quedó desfasado respecto a sus fronteras (p. ej. se regeneró el plano anterior y su
  // fotograma inicial ya no cuadra): hay que regenerarlo para recuperar la continuidad del montaje.
  clip_stale?: boolean | null;
  status: ShotStatus;
  cost_usd: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type LineKind = "narration" | "dialogue";

/** Una línea del guion hablado: narración (voz en off) o diálogo de un personaje. */
export interface DialogueLine {
  id: string;
  series_id: string;
  node_id: string;
  /** Plano/clip al que pertenece el habla (narración en off o diálogo). null = heredada a nivel de escena (legacy). */
  shot_id?: string | null;
  order_index: number;
  kind: LineKind;
  /** Personaje que habla (null en narración). */
  character_id?: string | null;
  /** Nombre mostrado del hablante (denormalizado; "Narrador" para la voz en off). */
  speaker?: string | null;
  text: string;
  /** Voz TTS para esta línea (si se fija aquí, pisa la del personaje). */
  voice_id?: string | null;
  /** Dirección de interpretación / tono (opcional, guía para el TTS). */
  direction?: string | null;
  audio_url?: string | null;
  status: "pending" | "done" | "failed";
  cost_usd: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

/** Prop (objeto): elemento de la biblia, igual que Location. */
export interface Prop {
  id: string;
  series_id: string;
  name: string;
  description?: string | null;
  image_prompt?: string | null;
  image_url?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

export type CharacterRefKind = "face" | "body" | "wardrobe" | "emotion";

/** Referencia visual de un personaje (cara, cuerpo, vestuario, emoción). */
export interface CharacterRef {
  id: string;
  character_id: string;
  kind: CharacterRefKind;
  url: string;
  note?: string | null;
  created_at: string;
}

export type JobKind = "image" | "video" | "audio" | "merge";
export type JobStatus = "pending" | "running" | "done" | "failed";

/** Job de la cola provider-agnóstica (imagen, vídeo, audio, merge). */
export interface Job {
  id: string;
  series_id: string;
  kind: JobKind;
  provider?: string | null;
  model?: string | null;
  payload?: Record<string, unknown> | null;
  ext_job_id?: string | null;
  status: JobStatus;
  attempts: number;
  cost_usd: number;
  result_url?: string | null;
  error?: string | null;
  node_id?: string | null;
  shot_id?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatSession {
  id: string;
  series_id?: string | null;
  title?: string | null;
  llm_ref?: string | null;
  cost_usd: number;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "tool";
  content: unknown;
  created_at: string;
}

/** Credencial OAuth de un proveedor (server-side, secreto). */
export interface ProviderAuth {
  provider: string; // "buzzy", "vulcano", etc.
  client_information?: Record<string, unknown> | null; // DCR: client_id, etc.
  tokens?: Record<string, unknown> | null; // access_token, refresh_token, expires_in, issuer, etc.
  code_verifier?: string | null; // transitorio (PKCE)
  account?: string | null; // identificador de cuenta (email, user id, etc.)
  created_at: string;
  updated_at: string;
}

/** Entrada de auditoría: log de operaciones create/update/delete. */
export interface AuditEntry {
  id: string | number;
  actor_login?: string | null;
  actor_email?: string | null;
  action: "create" | "update" | "delete";
  entity: string;
  entity_id: string;
  series_id?: string | null;
  details?: Record<string, unknown> | null;
  created_at: string;
}

/** Vista completa de una serie (lo que consume el grafo y el Director). */
export interface SeriesGraph {
  series: Series;
  characters: Character[];
  locations: SeriesLocation[];
  props: Prop[];
  variables: Variable[];
  nodes: StoryNode[];
  choices: Choice[];
  shots: Shot[];
  lines: DialogueLine[];
  /** Referencias visuales por personaje (cara, cuerpo, ángulos…). Clave = character_id. */
  character_refs: Record<string, CharacterRef[]>;
}
