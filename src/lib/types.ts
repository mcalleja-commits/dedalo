import type { VoiceFx } from "./voice-fx";
// Modelo de dominio de DEDALO (espejo de db/migrations/0001_init.sql)

export type SeriesFormat = "interactive" | "linear";
/** Dedalo solo crea micro-series: el campo se conserva (columna de la BD) pero su único valor es "serie". */
export type SeriesType = "serie";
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
  /** Skill activa del Director para esta serie (p. ej. "micro-series"). */
  skill?: string | null;
  // Guion base (paso 1 del asistente)
  /** Protagonista de la serie. */
  protagonist?: string | null;
  /** Qué quiere conseguir el protagonista (motor de la trama). */
  protagonist_desire?: string | null;
  /** Secreto que sostiene la intriga. */
  secret?: string | null;
  /** Pistas que se van revelando sobre el secreto. */
  clues?: string[] | null;
  /** Verdad final que resuelve el secreto. */
  truth?: string | null;
  /** Época/ambientación de la serie. */
  era?: string | null;
  /**
   * Estilo visual estructurado (paso 2 del asistente). `visual_style` (texto) se mantiene: es la
   * versión compilada que ya usa el pipeline; `set_visual_style` rellena ambos.
   */
  visual_style_spec?: VisualStyleSpec | null;
  // Plan de episodios (paso 6 del asistente)
  /** Número de episodios planificados. */
  episode_count?: number | null;
  /** Duración objetivo de cada episodio, en segundos. */
  episode_duration_seconds?: number | null;
  /** Ajustes de producción (paso 7 del asistente): proveedor, modelo, resolución, banda sonora. */
  production_settings?: ProductionSettings | null;
  /** Estado del asistente (wizard) del Director para esta serie. */
  wizard?: WizardState | null;
  /**
   * Momento en que el usuario validó explícitamente el storyboard completo (guion, episodios,
   * planificación de planos). Mientras esté a null, el Director NO puede generar vídeo/imagen de
   * producción (`generate_shot`/`generate_episode`) por iniciativa propia ni aunque el usuario lo
   * pida sin haber visto antes el coste. Cualquier tool que modifique el contenido narrativo o de
   * producción después de la aprobación la resetea a null (ver `runner.ts`, `MUTATING_TOOLS`).
   */
  storyboard_approved_at?: string | null;
  /**
   * Kit musical de la serie (departamento de música, ver `docs/estudio-cinematografico.md`): tema
   * principal, leitmotivs y paleta de cues por función dramática. Lo propone el Director en la fase de
   * estilo y lo aprueba el usuario; el montador elige el cue de cada escena según `ScriptScene.music`.
   */
  music_spec?: MusicKit | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ───────────────────────── Estudio: doblaje ─────────────────────────

/** Un doblaje de la serie: idioma (BCP-47, p. ej. "fr-FR") y en qué punto está. */
/**
 * IDIOMAS DE UNA SERIE (24-12-2026, ver `docs/doblaje-y-voces.md` § Modelo multidioma). Una fila por serie
 * e idioma, el original incluido (`role: "original"`, = `series.language`): es el índice de «en qué idiomas
 * está esta serie» y lo que consulta el portal (`dedalo_series_languages`). Dónde está cada cosa de un idioma:
 * - textos de cara al espectador (ficha, temporadas, episodios) → `Translation` (`dedalo_translations`); en
 *   el original, los campos de siempre (`series.title`, `season.logline`, `node.summary`…);
 * - portada → `SeriesLanguage.cover_url` (en el original, `series.cover_url`);
 * - frases dichas (texto + toma de voz) → `line.translations[lang]`;
 * - rótulos del vídeo → `node.montage.title_translations[lang]`;
 * - vídeo montado con sus subtítulos → `node.montage.outputs[lang]` (el original, el montaje de siempre).
 * `lib/i18n/localize.ts` lo junta todo (`localizeSeries`) para el portal y el export.
 */
export type SeriesLanguageRole = "original" | "dub";

export interface SeriesLanguage {
  id: string;
  series_id: string;
  /** BCP-47 canónico (`fr-FR`, `en-US`…). */
  lang: string;
  role: SeriesLanguageRole;
  /** Estado del doblaje: "text" = traducido (revisable); "voiced" = voces generadas. null en el original. */
  status?: "translating" | "text" | "voicing" | "voiced" | "failed" | null;
  /** Visible en el portal en este idioma. */
  published?: boolean | null;
  /** Portada con el título en este idioma (la original editada: misma ilustración). null en el original. */
  cover_url?: string | null;
  /** Portada original de la que sale `cover_url`: si ya no es `series.cover_url`, la del idioma está vieja. */
  cover_source_url?: string | null;
  /** Título que lleva dibujado `cover_url`. */
  cover_title_text?: string | null;
  error?: string | null;
  /** Gastado en este idioma (traducción, voces, portada). */
  cost_usd?: number | null;
  created_at: string;
  updated_at?: string | null;
}

/** Un doblaje es un idioma de la serie con `role: "dub"` (alias de compatibilidad). */
export type SeriesDub = SeriesLanguage;

export type TranslationEntity = "series" | "season" | "episode" | "choice";
export type TranslationField = "title" | "logline" | "synopsis" | "genre" | "summary" | "decision_prompt" | "ending_label" | "label";

/** Campos traducibles de cada entidad (lo que ve el espectador). */
export const TRANSLATABLE_FIELDS: Record<TranslationEntity, TranslationField[]> = {
  series: ["title", "logline", "synopsis", "genre"],
  season: ["title", "logline"],
  episode: ["title", "summary", "decision_prompt", "ending_label"],
  /** Texto de una opción de un film interactivo. */
  choice: ["label"],
};

/**
 * Un texto de cara al espectador en un idioma que no es el original (`dedalo_translations`, única por
 * entity+entity_id+field+lang). `source_text`: el original del que sale; si el original cambia, la
 * traducción queda vieja y se rehace en la siguiente pasada, salvo que se editara a mano (`edited`).
 */
export interface Translation {
  id: string;
  series_id: string;
  lang: string;
  entity: TranslationEntity;
  /** series.id, season.id, node.id o choice.id. */
  entity_id: string;
  field: TranslationField;
  text: string;
  source_text?: string | null;
  edited?: boolean | null;
  updated_at: string;
}

/**
 * Separación del audio de UN clip (se hace una vez y vale para todos los idiomas): la voz aislada
 * (ElevenLabs Audio Isolation por Wiro) y, para los doblajes, el fondo sin voz (efectos y ambiente propios
 * del clip). Si el clip se regenera (`clip_url` distinto del actual), deja de valer.
 */
export interface AudioStems {
  clip_url: string;
  /** Voz aislada (en nuestro S3: la URL temporal del proveedor caduca). */
  voice_url: string;
  /** Tramos con habla dentro del clip (s), medidos en la voz aislada. */
  speech: [number, number][];
  /** Fondo sin voz (solo hace falta para los doblajes; se calcula la primera vez que se dobla). */
  background_url?: string | null;
  /**
   * Golpes o sonidos propios del clip que sonaban DEBAJO de una frase y que el fondo pierde al quitar la
   * voz (s dentro del clip). El doblaje los repone con un efecto (`MontageAmbience.dub_only`).
   */
  under_voice_events?: { at: number; level_db: number }[] | null;
  cost_usd?: number | null;
  built_at: string;
}

/** Inicio y fin REALES de una frase dentro de su clip (s), medidos en la voz aislada. */
export interface LineTiming {
  clip_url: string;
  start: number;
  end: number;
  /** "voice" = medido en la voz aislada; "estimate" = no se oyó (se estimó por el guion). */
  source: "voice" | "estimate";
}

/** Una frase en un idioma de doblaje: texto (revisable) y su toma de voz. */
export interface LineTranslation {
  text: string;
  /**
   * Texto ORIGINAL del que salió esta traducción: si la frase original cambia, la traducción queda vieja
   * y `create_dub` la vuelve a traducir (salvo que esté `edited`).
   */
  source_text?: string | null;
  /** El usuario la editó a mano: no se vuelve a traducir. */
  edited?: boolean | null;
  /** Toma de voz ya limpia (silencios recortados, pausas comprimidas), en nuestro S3. */
  audio_url?: string | null;
  duration?: number | null;
  /** Texto con el que se generó `audio_url` (si el texto cambia, la toma queda vieja). */
  voiced_text?: string | null;
  /** Comprobación de la toma: lo que se oye (transcripción) y si coincide con el texto. */
  qa?: { heard: string; ok: boolean; attempts: number } | null;
  status: "text" | "voicing" | "voiced" | "failed";
  cost_usd?: number | null;
}

// ───────────────────────── Estudio: música ─────────────────────────

/**
 * Función dramática de un cue. Lista abierta: estas son las habituales, pero una serie puede añadir las
 * suyas (p. ej. "rock" en una serie de acción moderna). Cada función lleva SU instrumentación.
 */
export type MusicFunction =
  | "calma" | "canto" | "batalla" | "tension" | "revelacion" | "emocion"
  | "accion" | "misterio" | "humor" | "romance" | "rock" | "gancho" | (string & {});

/** Audio ya generado y guardado (S3) de un cue, tema, ambiente o narración. */
export interface AudioAsset {
  url: string;
  duration_seconds: number;
  /** Modelo usado (p. ej. "music_v2_5", "sound_effects", "eleven_v3"). */
  model?: string | null;
  /** Prompt EXACTO enviado. */
  prompt?: string | null;
  cost_usd?: number | null;
  job_id?: string | null;
  created_at: string;
}

/** Leitmotiv: un motivo musical asociado a un personaje, pueblo, lugar o idea. */
export interface Leitmotif {
  id: string;
  label: string;
  owner: { kind: "character" | "location" | "people" | "idea"; id?: string | null; name?: string | null };
  /** Cómo suena (melodía, intervalo, carácter), en inglés para el modelo. */
  description: string;
  instruments: string;
}

/** Un cue de la paleta: música para una función dramática, con su instrumentación propia. */
export interface MusicCue {
  id: string;
  function: MusicFunction;
  label: string;
  /**
   * Prompt EN INGLÉS para el modelo de música: estilo, instrumentos, tempo, carácter. NUNCA nombres de
   * obras, bandas sonoras ni compositores reales.
   */
  prompt: string;
  instruments: string;
  tempo_bpm?: number | null;
  /** 1 (muy suave) a 5 (máxima tensión/épica). */
  intensity: 1 | 2 | 3 | 4 | 5;
  leitmotif_ids?: string[] | null;
  /** Cue de prueba generado (opcional): para escuchar la paleta antes de montar. */
  demo?: AudioAsset | null;
}

/** Kit musical de la serie (`Series.music_spec`). */
export interface MusicKit {
  /** Identidad sonora de la serie en una frase (género, época, orquestación base). */
  identity: string;
  main_theme: { description: string; instruments: string; demo?: AudioAsset | null };
  leitmotifs: Leitmotif[];
  cues: MusicCue[];
  /** Música diegética (la que suena DENTRO de la escena: un bardo, una radio): notas de uso. */
  source_music_notes?: string | null;
  approved_at?: string | null;
  updated_at: string;
}

/** Estilo visual estructurado de una serie, obtenido por catálogo o por análisis de una imagen. */
export interface VisualStyleSpec {
  /** Id del catálogo (`skills/micro-series/assets/visual-styles.json`), si se eligió de ahí. */
  style_id?: string | null;
  /** Imagen de referencia analizada para obtener este estilo. */
  source_image_url?: string | null;
  medium: string;
  palette: string;
  light: string;
  texture: string;
  references: string;
  identity: string;
  era_world?: string | null;
  avoid?: string | null;
  /**
   * Cómo se dibujan/filman los PERSONAJES (ojos, proporciones, luz en el pelo…), sin nombrar a ninguno.
   * En los clips solo se envía si sale algún personaje en cuadro.
   */
  characters?: string | null;
  /** Efectos propios del estilo (auras, líneas de velocidad, marcas de comedia…). En los clips, solo con personajes en cuadro. */
  effects?: string | null;
}

/** Límites del modelo de generación de vídeo elegido (duración, resoluciones, aspect ratios…). */
export interface ModelLimits {
  min_duration_seconds: number;
  max_duration_seconds: number;
  resolutions: string[];
  aspect_ratios: string[];
  native_audio: boolean;
  cost_per_second?: number | null;
}

/** Ajustes de producción elegidos para una serie: proveedor, modelo, formato y banda sonora. */
export interface ProductionSettings {
  provider: string;
  model: string;
  model_limits?: ModelLimits | null;
  resolution: string;
  /** Se sincroniza también con Series.aspect_ratio. */
  aspect_ratio: string;
  soundtrack: { enabled: boolean; description?: string | null };
  /**
   * Dónde va la voz en off (narración): "montage" (por defecto) = pista TTS aparte en el montaje, el
   * clip no la lleva; "clip" = dentro del clip como hasta ahora (series antiguas).
   */
  narration_mode?: "montage" | "clip" | null;
  /**
   * Revisión automática de cada toma al terminar (ver `autoTakeReviewMode` en clip-qa.ts): "vision" (por
   * defecto), "free" (solo comprobaciones fijas, gratis) u "off". Con "retake", la escena se para.
   */
  auto_take_review?: "vision" | "free" | "off" | null;
  /**
   * Orden de generación de los clips de un episodio (25-12-2026, decidido con el usuario): "strict" (por
   * defecto) = de uno en uno, 1 → 2 → … → N, cada uno espera al anterior (también al cambiar de escena) y una
   * toma rechazada para todo lo que viene detrás; "by_scene" = en orden dentro de cada escena y las escenas
   * en paralelo (más rápido); "plan" = storyboard visual (docs/storyboard-visual-y-continuidad.md): cada clip
   * se mide contra su fotograma aprobado y su estado, así que solo esperan los "continue" (caso A); los demás
   * van en paralelo. Es el orden efectivo de un episodio con storyboard visual (`storyboardActive`).
   */
  generation_order?: "strict" | "by_scene" | "plan" | null;
  /**
   * Storyboard visual (25-12-2026): "on" = antes de rodar, imagen maestra por escena y fotograma aprobado por
   * plano; el vídeo lleva ese fotograma como «así empieza» y se revisa contra él y contra `Shot.state`.
   * null/"off" = como hasta ahora (continuidad contra el clip anterior real).
   */
  visual_storyboard?: "on" | "off" | null;
  /**
   * «Fotograma primero» (26-12-2026): "auto" (por defecto) = al generar, el decorado y la viñeta de cada corte
   * se hacen en la misma cadena que el vídeo y se aprueban solos al llegar (como Higgsfield o Buzzy: planificar
   * y rodar). "manual" = el usuario aprueba decorados y viñetas en la pestaña Fotogramas antes de rodar.
   */
  frame_review?: "auto" | "manual" | null;
  /**
   * Forma del prompt del vídeo con «fotograma primero» (26-12-2026, tras ver los prompts de Buzzy):
   * "sections" (por defecto) = apartados START FRAME, REFERENCES, KEEP, CAMERA, ACTION, DIALOGUE, SOUND, RULES;
   * "compact" = unas pocas líneas seguidas (imágenes, encuadre y cámara, acción con el diálogo, estilo y sonido),
   * sin la lista de prohibiciones. Para probar uno contra otro.
   */
  video_prompt_style?: "sections" | "compact" | null;
  /**
   * Último fotograma real del plano anterior como REFERENCIA en un corte dentro de la misma escena (no como
   * primer fotograma): por defecto (null o "cuts") en todos; "off" = en ninguno salvo los de
   * `continuity_frame_shot_ids`. Validado en la prueba A/B del 24-12-2026. En un "continue" ya viaja
   * siempre, como primer fotograma.
   */
  continuity_frame?: "cuts" | "off" | null;
  continuity_frame_shot_ids?: string[] | null;
  /**
   * Separar la voz del fondo de cada clip con diálogo al montar (0,02 $ por clip, una vez): subtítulos
   * exactos medidos en la voz aislada y base de los doblajes. Por defecto sí; "off" lo apaga.
   */
  voice_stems?: "auto" | "off" | null;
}

/** Pasos del asistente de creación de una micro-serie. */
export type WizardStepId =
  | "idea" | "visual_style" | "characters" | "locations" | "props" | "episodes" | "production" | "cover";
export type WizardStepStatus = "pending" | "in_progress" | "completed" | "skipped";

/** Estado del asistente (wizard) del Director para una serie. */
export interface WizardState {
  steps: Partial<Record<WizardStepId, WizardStepStatus>>;
  /**
   * Confirmación EXPLÍCITA del usuario (no inferida, no el valor por defecto) de las dos preguntas
   * obligatorias del paso 1: formato (interactiva/lineal) e idioma de la serie. Las fija
   * `set_series_format_and_language`; mientras falte alguna, `set_wizard_step` rechaza cerrar el paso
   * "idea" (ver `tool-groups/core.ts`). Series creadas antes de este campo no llevan `confirmed`, pero
   * si su paso "idea" ya estaba `completed` no se bloquean: solo se guarda la transición a completed.
   */
  confirmed?: { format?: boolean; language?: boolean };
  /**
   * Propuesta de portada que el Director le ENSEÑÓ al usuario (`propose_cover`, gratis): de qué se
   * compone, por partes, y el prompt exacto. `generate_cover` solo genera a partir de ella y solo después
   * de que el usuario haya contestado (23-12-2026: el Director pedía generar sin contar la idea).
   */
  cover_proposal?: CoverProposal | null;
}

export interface CoverProposal {
  title_text: string;
  concept_name: string;
  /** Lo que ve el usuario, en español y por partes (cada una se puede cambiar por separado). */
  summary: {
    scene: string;
    characters: string;
    place_light: string;
    title_design: string;
    why: string;
  };
  prompt: string;
  negative_prompt?: string | null;
  character_refs: { character_id: string; wardrobe_variant_name?: string }[];
  location_ids: string[];
  prop_ids: string[];
  cost_usd: number;
  proposed_at: string;
  /** Último mensaje del usuario cuando se propuso: para generar, el usuario tiene que haber hablado después. */
  proposed_after_user_text?: string | null;
  used_at?: string | null;
}

/**
 * Voz de un personaje (incluido el narrador, que es un `Character` con `kind: "narrator"`): lo que
 * describe la ficha (texto libre, guía para el modelo cuando no admite referencia de voz) y, si existen,
 * una muestra de audio y/o los IDs de voz ya dados de alta en cada proveedor. Ver
 * `references/14-dialogo-y-voz.md` y `src/lib/r2v/validator.ts` (quién puede usarse como referencia en
 * cada modelo).
 */
export interface CharacterVoice {
  /** Descripción libre y canónica de la voz (tono, ritmo, acento/variedad regional…). Texto que guía al
   * modelo cuando no hay referencia real, y base para escribir `voice_prompt`/`sample_text`. Ver
   * `design_character_voice`. */
  description?: string | null;
  /** URL permanente (S3) de la muestra de voz ELEGIDA (ver `choose_character_voice`). */
  sample_url?: string | null;
  /** Clave = id de proveedor ("xai", "imagerouter", "wiro", "elevenlabs"...), valor = voice_id de catálogo. */
  voice_ids?: Record<string, string> | null;
  /** Texto EXACTO con el que se generó `sample_url` (el `design.text` de la muestra elegida). */
  sample_text?: string | null;
  /** Motor usado para generar `sample_url` (hoy siempre `"voice_design"`, ElevenLabs Voice Design vía Vulcano). */
  engine?: string | null;
  /** Cuándo se generó/eligió `sample_url` (ISO 8601). */
  generated_at?: string | null;
  /**
   * Recorte de ≤ 8 s de `sample_url` (S3) que se envía como REFERENCIA de audio en vídeo: Seedance
   * admite como mucho ~30 s sumando todas las voces del plano. Ver `src/lib/voice-reference.ts`.
   */
  reference_url?: string | null;
  /** Duración real (s) de `reference_url`. */
  reference_duration_secs?: number | null;
  /** `sample_url` de la que salió `reference_url`: si cambia la muestra, el recorte se rehace. */
  reference_source_url?: string | null;
  /**
   * Último diseño de voz (ElevenLabs Voice Design vía Vulcano, `design_character_voice`): crea la voz
   * DESDE la descripción y devuelve 3 previews TEMPORALES (URLs firmadas que caducan). Nunca se guarda
   * en ElevenLabs (la cuenta de empresa tiene slots limitados: sin `name` ni `generated_voice_id` en
   * una segunda llamada). El usuario elige una con `choose_character_voice`, que la copia a nuestro S3
   * de forma permanente en `sample_url` y fija `chosen_index` aquí.
   */
  design?: {
    /** Descripción de la voz EN INGLÉS enviada a Voice Design (no confundir con `description`, libre). */
    prompt: string;
    /** Texto EN PERSONAJE con el que se generaron las 3 previews. */
    text: string;
    previews: { generated_voice_id: string; url: string; duration_secs: number | null }[];
    /** Cuándo se generaron estas previews (ISO 8601). */
    created_at: string;
    /** Cuál de las 3 (1|2|3) eligió el usuario; null/ausente mientras no haya elegido ninguna. */
    chosen_index?: number | null;
  } | null;
}

/** "narrator" = voz en off de la serie, modelada como personaje (sin retrato/hoja; ver alias.ts). */
export type CharacterKind = "character" | "narrator";

export interface Character {
  id: string;
  series_id: string;
  name: string;
  /**
   * Alias semántico del personaje para menciones `@alias` en el guión de un plano (`Shot.description`).
   * Minúsculas, sin acentos ni espacios (p. ej. "max", "narrador"). Único en toda la serie, también
   * frente a localizaciones y objetos (`src/lib/elements/alias.ts`). Se autogenera al crear y es editable.
   */
  alias?: string | null;
  /** "narrator" excluye al personaje de los huecos de retrato/hoja y de las referencias visuales. */
  kind?: CharacterKind | null;
  /**
   * Sexo del personaje: la AUTORIDAD para elegir su voz de catálogo (p. ej. Grok/xai, ver
   * `src/lib/character-gender.ts`). Rellénalo siempre al crear el personaje (`create_character`); si
   * falta (personajes antiguos), se infiere de la ficha (descripción de voz, rol, descripción, prompt
   * bloqueado, personalidad), pero esa inferencia puede fallar o quedar ambigua.
   */
  gender?: "male" | "female" | null;
  age?: number | null;
  role?: string | null;
  description?: string | null;
  /** Prompt que usaría (o usó) la generación para crear la imagen base del personaje. */
  image_prompt?: string | null;
  base_image_url?: string | null;
  voice_id?: string | null;
  /** Clip de avatar hablante con lip-sync (temporal: voz propia del modelo, hoy en inglés). */
  avatar_clip_url?: string | null;
  /** Personalidad del personaje (biblia de carácter). */
  personality?: string | null;
  /** Rasgos faciales (biblia de apariencia). */
  face?: string | null;
  /** Pelo (color, corte, peinado). */
  hair?: string | null;
  /** Complexión/constitución física. */
  build?: string | null;
  /** Vestuario por defecto. */
  wardrobe?: string | null;
  /** Rasgo distintivo que ancla la identidad visual (cicatriz, tatuaje, accesorio…). */
  distinctive_trait?: string | null;
  /** Descripción de la voz (tono, ritmo, acento) para guiar el TTS. */
  voice_description?: string | null;
  /** Prompt bloqueado (en inglés, un párrafo) que fija la identidad visual del personaje. */
  locked_prompt?: string | null;
  /** Imagen maestra del personaje. */
  portrait_url?: string | null;
  /** Hoja de referencia del personaje. Al guardarla, se copia también a `base_image_url` (compatibilidad). */
  sheet_url?: string | null;
  /** Variantes de vestuario del personaje, cada una con su propia hoja de referencia. */
  wardrobe_variants?: { name: string; wardrobe: string; sheet_url?: string | null }[] | null;
  /** Voz estructurada (descripción + muestra + IDs por proveedor). Sustituye en uso a `voice_id`/`voice_description`. */
  voice?: CharacterVoice | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
}

export interface SeriesLocation {
  id: string;
  series_id: string;
  name: string;
  /** Alias semántico para menciones `@alias` (ver `Character.alias`). */
  alias?: string | null;
  description?: string | null;
  /** Prompt que usaría (o usó) la generación para crear la imagen de la localización. */
  image_prompt?: string | null;
  image_url?: string | null;
  /** Ángulos/assets adicionales de la misma localización (hasta 2 extra), permanentes. */
  ref_image_urls?: string[] | null;
  /** Interior o exterior. */
  kind?: "interior" | "exterior" | null;
  /** Estado de la localización en esta época (desgaste, decoración, reformas…). */
  era_state?: string | null;
  /** Iluminación por defecto de la localización. */
  default_light?: string | null;
  /** Atmósfera (sonido ambiente, sensación, densidad del aire…). */
  atmosphere?: string | null;
  /** Elementos fijos que deben aparecer siempre (mobiliario, decorado, atrezo permanente). */
  fixed_elements?: string | null;
  /** Prompt bloqueado (en inglés, un párrafo) que fija la identidad visual de la localización. */
  locked_prompt?: string | null;
  /** Hoja de referencia de la localización. `image_url` sigue siendo la imagen maestra. */
  sheet_url?: string | null;
  /**
   * La hoja leída (src/lib/storyboard/sheet-views.ts): sus paneles recortados (las vistas 1-4 son las cámaras
   * de las escenas en este sitio) y el mapa de la habitación que sale de ellas. Se rehace si cambia `sheet_url`.
   */
  sheet_views?: LocationSheetViews | null;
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

/**
 * Nivel entre la serie y sus episodios (migración 0016).
 *  - `season`: temporada de una serie LINEAL. Un arco completo (planteamiento, escalada, gancho final);
 *    la siguiente arranca donde acabó esta.
 *  - `act`: acto de un film INTERACTIVO (varios finales, sin temporadas). Solo agrupa episodios para
 *    orientarse en el grafo; las decisiones pueden cruzar de un acto a otro.
 * Personajes, voces, localizaciones, objetos, estilo y música siguen siendo de la serie.
 */
export type SeasonKind = "season" | "act";
export type SeasonStatus = "planning" | "writing" | "producing" | "ready" | "published";

export interface Season {
  id: string;
  series_id: string;
  kind: SeasonKind;
  /** T1, T2… o Acto 1, 2… (único por serie y tipo). */
  number: number;
  title?: string | null;
  /** De qué va la temporada en una frase. */
  logline?: string | null;
  /** Arco: de dónde parte el protagonista, qué escala y cómo acaba. */
  arc?: string | null;
  /** Gancho del último episodio hacia la siguiente temporada (cliffhanger de temporada). */
  finale_hook?: string | null;
  /** Episodios planificados en esta temporada. */
  episode_count?: number | null;
  status: SeasonStatus;
  cover_url?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoryNode {
  id: string;
  series_id: string;
  /** Temporada (serie lineal) o acto (film interactivo) del episodio. null = sin agrupar. */
  season_id?: string | null;
  /** Número del episodio dentro de su temporada (T2·E3 → 3). */
  episode_number?: number | null;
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
  continuity?: string | null; // OBSOLETO (17-12-2026): ya no se escribe ni se usa en ningún prompt.
  /** Gancho con el que termina el nodo, para enganchar con el siguiente episodio. */
  cliffhanger?: string | null;
  /** Fotograma cinematográfico de la escena (poster del clip). */
  frame_image_url?: string | null;
  /** Clip de vídeo de la escena (ImageToVideo). */
  clip_video_url?: string | null;
  /**
   * Guion ESTRUCTURADO del episodio (sala de guion): escenas con objetivo, conflicto, cambio, beats,
   * diálogo y lo que sabe el espectador. Es la fuente de verdad narrativa: `plan_shots` planifica desde
   * aquí y exige `status: "approved"`. `script` (texto) queda como versión legible derivada.
   */
  script_doc?: EpisodeScript | null;
  /** Línea de tiempo de montaje y sonido del episodio (montador). */
  montage?: EpisodeMontage | null;
  /** Hojas de continuidad por escena (ver `src/lib/scene-continuity.ts`); caché por firma del guion. */
  continuity_sheets?: ContinuitySheet[] | null;
  /** Storyboard visual: decorado fijo e imagen maestra de cada escena (ver `SceneSetup`). */
  scene_setups?: SceneSetup[] | null;
  pos_x: number;
  pos_y: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ───────────────────────── Estudio: guion ─────────────────────────

/** Una frase hablada dentro de un beat del guion. */
export interface ScriptDialogue {
  /** Alias del personaje (`Character.alias`) o "narrador". */
  speaker: string;
  character_id?: string | null;
  text: string;
  /** Cómo se dice (susurra, grita, con rabia contenida…). */
  delivery?: string | null;
  /**
   * true = se ve a quien habla (va en el clip, con labios). false = voz en off / narración: va en el
   * montaje como pista aparte (TTS), no en el clip.
   */
  on_screen: boolean;
  /** Se oye por radio, teléfono, walkie… (solo esta frase; ver src/lib/voice-fx.ts). */
  voice_fx?: VoiceFx | null;
}

/** Un beat: la unidad mínima de acción del guion (≈ 2-6 s de pantalla). */
export interface ScriptBeat {
  id: string;
  /** Qué pasa, en presente y visible (lo que la cámara puede ver). */
  action: string;
  dialogue?: ScriptDialogue[] | null;
  /** Segundos estimados. */
  seconds: number;
  /** Qué debe entender el espectador con este beat (por qué está aquí). */
  purpose?: string | null;
}

/** Estado de un personaje u objeto al empezar o acabar una escena (continuidad). */
export interface ContinuityState {
  /** @alias del personaje, objeto o lugar. */
  ref: string;
  kind: "character" | "prop" | "location";
  /** Estado visible: "corona en la cabeza", "espada envainada", "capa rota", "petrificado hasta la cintura". */
  state: string;
  /** Vestuario (`Character.wardrobe_variants[].name` o "default"), solo personajes. */
  look?: string | null;
}

/** Música de una escena, según la sala de guion (el montador elige el cue del kit). */
export interface SceneMusic {
  /** Cue del kit (`MusicCue.id`); null = el montador lo elige por `function`. */
  cue_id?: string | null;
  function: MusicFunction;
  /** Matiz de esta escena ("tensión que crece hasta el golpe final"). */
  mood: string;
  intensity: 1 | 2 | 3 | 4 | 5;
  /** Silencio antes de una revelación o de la frase gancho. */
  silence_before?: boolean | null;
  /** Leitmotivs que deben sonar (`Leitmotif.id`). */
  leitmotif_ids?: string[] | null;
}

/** Una escena del guion del episodio. */
export interface ScriptScene {
  /** "S1", "S2"… estable dentro del episodio. */
  id: string;
  order_index: number;
  /** Encabezado: "EXT. VALLE DE LAS CENIZAS — AMANECER". */
  heading: string;
  location_id?: string | null;
  time_of_day?: string | null;
  character_ids: string[];
  /** Qué quiere el personaje en esta escena. */
  objective: string;
  /** Qué se lo impide. */
  conflict: string;
  /** Qué ha cambiado al acabar (si nada cambia, la escena sobra). */
  change: string;
  /** Lo que sabe el espectador al empezar la escena. */
  audience_before: string;
  /** Lo que sabe al acabar. */
  audience_after: string;
  /** Preguntas que se dejan abiertas A PROPÓSITO (no confusiones). */
  mysteries?: string[] | null;
  beats: ScriptBeat[];
  /** Presupuesto de tiempo de la escena (s). */
  duration_seconds: number;
  /** Rótulo de lugar/época, si lo hay (se incrusta en el montaje). */
  on_screen_text?: string | null;
  /** Ambiente continuo de la escena (montaje): "viento en un valle de ceniza, cuervos lejanos". */
  ambience?: string | null;
  music?: SceneMusic | null;
  states_start?: ContinuityState[] | null;
  states_end?: ContinuityState[] | null;
}

/** Hallazgo del editor de guion. */
export interface ScriptFinding {
  severity: "blocker" | "warning";
  scene_id?: string | null;
  beat_id?: string | null;
  /** "comprension" | "motivacion" | "causalidad" | "ritmo" | "personaje" | "gancho" | "continuidad"… */
  kind: string;
  message: string;
  fix?: string | null;
}

/**
 * Informe del editor de guion "a ciegas": lee SOLO el guion (sin la biblia de la serie) como lo vería un
 * espectador y cuenta qué ha entendido. Si lo que entiende no coincide con `audience_after`, hay hallazgo.
 */
export interface ScriptEditorReport {
  /** Firma del guion revisado: si cambia, hay que revisar otra vez. */
  hash: string;
  verdict: "approve" | "revise";
  /** Lo que ha entendido el editor, contado como un espectador. */
  viewer_summary: string;
  /** Preguntas que se hace el espectador y no se responden (ni se quieren dejar abiertas). */
  confusions: string[];
  findings: ScriptFinding[];
  model?: string | null;
  cost_usd?: number | null;
  checked_at: string;
}

/** Guion estructurado del episodio (`StoryNode.script_doc`). */
export interface EpisodeScript {
  version: number;
  /** De qué va el episodio en una frase. */
  logline: string;
  /** Qué engancha en los primeros 3 s. */
  hook: string;
  /** Qué quiere el protagonista en este episodio. */
  protagonist_goal: string;
  scenes: ScriptScene[];
  /** Gancho final (cliffhanger o decisión). */
  ending_hook: string;
  target_duration_seconds: number;
  status: "draft" | "in_review" | "approved";
  editor_report?: ScriptEditorReport | null;
  approved_at?: string | null;
  updated_at: string;
}

// ───────────────────────── Estudio: montaje ─────────────────────────

/** Tramo de un clip en el montaje: qué parte del clip entra y a qué velocidad. */
export interface MontageClip {
  shot_id: string;
  /** Segundos DENTRO del clip (recorte). */
  in: number;
  out: number;
  /** 0.75-1.25; fuera de eso se congela el último fotograma para rellenar. */
  speed?: number | null;
  /** Ganancia del audio propio del clip (diálogo en cuadro + efectos). */
  gain_db?: number | null;
  /** `clip_video_url` del plano cuando se montó: si el clip se regenera, el recorte deja de valer. */
  src_url?: string | null;
}

/** Elemento con posición en la línea de tiempo DEL EPISODIO (segundos tras recortes). */
interface MontageItemBase {
  id: string;
  from: number;
  to: number;
}

/** Ancla de un tramo del montaje a un plano: `offset` en segundos (ver `montage/anchors.ts`). */
export interface MontageAnchor {
  shot_id: string;
  offset: number;
}

/**
 * Rótulos, música y ambientes: plano donde empiezan (desfase desde su inicio) y, música y ambientes, donde
 * acaban (desfase desde su final). El render recalcula `from`/`to` con ellos al cambiar recortes o velocidades.
 */
interface AnchoredItem {
  start_anchor?: MontageAnchor | null;
  end_anchor?: MontageAnchor | null;
}

export interface MontageTitle extends MontageItemBase, AnchoredItem {
  text: string;
  kind: "place_time" | "title" | "chapter" | "end";
  position?: "top" | "center" | "bottom" | null;
}

export interface MontageSubtitle extends MontageItemBase {
  line_id?: string | null;
  /**
   * Plano cuya voz dice la frase. El render ajusta el subtítulo a la voz de ESE clip; sin él se deduce por
   * el tiempo guardado, que queda viejo al cambiar recortes o velocidades (22-12-2026: el subtítulo de
   * Malakar saltó al clip de Aeron al ralentizar el plano anterior).
   */
  shot_id?: string | null;
  speaker?: string | null;
  text: string;
  /** Tramo EXACTO de la voz de la frase en el episodio (s), si se midió en la voz aislada o es una toma. */
  voice_from?: number | null;
  voice_to?: number | null;
}

export interface MontageNarration extends MontageItemBase {
  line_id?: string | null;
  text: string;
  /** Voz (Character.alias, normalmente "narrador"). */
  speaker: string;
  /** Efecto de la frase (radio, teléfono…): el render lo aplica con FFmpeg (src/lib/voice-fx.ts). */
  voice_fx?: VoiceFx | null;
  asset?: AudioAsset | null;
  gain_db?: number | null;
}

export interface MontageAmbience extends MontageItemBase, AnchoredItem {
  scene_id?: string | null;
  /** "bed" (por defecto): ambiente de escena en bucle. "shot_sfx": efectos de UN plano cuyo clip llegó
   *  sin pista de audio, sincronizados con el plano y sin bucle (QA E1, 22-12-2026). */
  kind?: "bed" | "shot_sfx" | null;
  shot_id?: string | null;
  /** Notas de sonido originales (guion/plano) de las que sale `prompt` (diseño de sonido en inglés). */
  source_text?: string | null;
  /** shot_sfx de un impacto: segundos DENTRO del clip donde se coloca el golpe (detectados en el vídeo). */
  hits?: number[] | null;
  /** Prompt EN INGLÉS del ambiente (efectos de sonido, en bucle). */
  prompt: string;
  asset?: AudioAsset | null;
  gain_db?: number | null;
  /** Añadido a mano (update_montage.add_sfx), no sale de las escenas: se conserva al reconstruir el montaje. */
  manual?: boolean | null;
  /**
   * Solo en los doblajes: repone un golpe o sonido del clip que sonaba debajo de una frase y que el fondo
   * sin voz perdió (`AudioStems.under_voice_events`). El original ya lo tiene en el audio del clip.
   */
  dub_only?: boolean | null;
}

export interface MontageMusic extends MontageItemBase, AnchoredItem {
  cue_id?: string | null;
  scene_ids?: string[] | null;
  /** Prompt EXACTO del tramo (el del cue + matiz de la escena + duración). */
  prompt: string;
  asset?: AudioAsset | null;
  gain_db?: number | null;
  fade_in?: number | null;
  fade_out?: number | null;
}

/** Línea de tiempo de montaje y sonido del episodio (`StoryNode.montage`). */
/**
 * Hoja de continuidad de UNA escena (planificación, antes de generar): estado tras cada plano (quién está
 * dónde, vestuario, objetos, luz, sonidos que siguen) + fallos del guion entre planos + sonidos que deben
 * cruzar el corte (van al montaje con update_montage.add_sfx). Punto 3 del plan del 24-12-2026.
 */
export interface ContinuitySheet {
  scene_id: string;
  hash: string;
  rows: { after_order: number; blocking: string; wardrobe?: string | null; props?: string | null; light?: string | null; sounds?: string | null }[];
  findings: { order: number; severity: "blocker" | "warning"; where?: string | null; message: string; fix?: string | null }[];
  carry_sounds: { from_order: number; to_order: number; sound: string; prompt: string }[];
  /** El usuario decidió generar igualmente: sus bloqueos pasan a avisos (como `SceneReview.ignored`). */
  ignored?: boolean | null;
  model?: string | null;
  cost_usd?: number | null;
  checked_at: string;
}

/** Salida de un render del montaje (original o doblaje). */
export interface MontageOutput {
  url: string;
  duration_seconds: number;
  mode: "final" | "animatic";
  built_at: string;
  warnings?: string[] | null;
  voice_conflicts?: string[] | null;
  /** Subtítulos con los que se quemó este render (los del doblaje no pisan los del original). */
  subtitles?: MontageSubtitle[] | null;
}

export interface EpisodeMontage {
  version: number;
  clips: MontageClip[];
  titles: MontageTitle[];
  subtitles: MontageSubtitle[];
  narration: MontageNarration[];
  ambience: MontageAmbience[];
  music: MontageMusic[];
  mix?: {
    /** Baja la música/ambiente bajo la voz (sidechain). Por defecto true. */
    ducking?: boolean | null;
    /** Sonoridad final integrada. Por defecto −14 LUFS. */
    loudness_lufs?: number | null;
    /**
     * Subtítulos dibujados en la imagen, solo a mano (p. ej. una versión para redes). Por defecto false: el vídeo
     * va limpio y los subtítulos son pistas por idioma (lib/i18n/subtitles.ts), 24-12-2026.
     */
    burn_subtitles?: boolean | null;
  } | null;
  /** Render de cada doblaje (clave: BCP-47 del idioma). El original es `output`. */
  outputs?: Record<string, MontageOutput> | null;
  /** Rótulos y títulos traducidos: idioma → id del rótulo → texto. */
  title_translations?: Record<string, Record<string, string>> | null;
  /** Último render. */
  output?: {
    url: string;
    duration_seconds: number;
    mode: "final" | "animatic";
    built_at: string;
    /** Avisos del render (clip sin audio, frase cortada…). */
    warnings?: string[] | null;
    /** Solapes de voz que el render no pudo resolver (QA de sonido). */
    voice_conflicts?: string[] | null;
  } | null;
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
  /**
   * Vestuario de cada personaje en ESTE plano. Lo fija el planificador (plan_shots/update_shot) según
   * lo que cuenta la descripción. `looks` son nombres de `Character.wardrobe_variants[].name` o
   * "default" (vestuario por defecto). Dos looks = transformación: se adjuntan las dos hojas. Un
   * personaje que no aparece aquí va con su hoja por defecto.
   */
  wardrobe_looks?: { character_id: string; looks: string[] }[] | null;
  camera_motion?: string | null;
  requires_lip_sync: boolean;
  /**
   * Cómo se resuelve la voz de este clip (ver `references/14-dialogo-y-voz.md`):
   * - "model" (por defecto): no se adjunta ninguna referencia de audio; el modelo genera su propia voz
   *   y música/ambiente a partir de lo que describe el prompt (la ficha del personaje, en palabras).
   * - "references": se adjuntan las referencias de voz (`Character.voice`) de quienes hablan en este
   *   clip, si el modelo las admite; si no, o si a alguien le falta voz, el validador avisa y cae a
   *   describirla por texto (nunca en silencio: ver `src/lib/r2v/validator.ts`).
   */
  audio_mode?: "references" | "model" | null;
  clip_video_url?: string | null;
  provider?: string | null;
  model?: string | null;
  resolution?: string | null;
  reference_mode?: string | null;
  reference_image_urls?: string[] | null;
  playback_speed: number;
  /**
   * Modo del clip (ver `resolveClipMode` en `production.ts` y `references/07-produccion.md`). Solo dos
   * valores tienen efecto: "r2v" = Omni Reference (por defecto: ancla personajes, lugar, objetos y voces
   * con referencias) y "first_last" = Start & end frame (el vídeo va de `start_frame_url` a
   * `end_frame_url`). Cualquier otro valor guardado (t2v/i2v antiguos, o null) se trata como "r2v".
   */
  generation_mode?: GenerationMode | null;
  /**
   * Primer fotograma del clip (el ÚNICO campo de inicio del plano; sustituye al antiguo `frame_image_url`).
   * Se envía a Vulcano como `image` (ImageToVideo). Según el modo:
   * - Omni Reference + "continue": lo fija la continuidad (`applyContinuity`) con el último fotograma
   *   del clip anterior.
   * - Omni Reference + "cut": vacío (solo referencias), salvo con un modelo sin referencias o un clip
   *   sin `@menciones`, donde guarda el fotograma compuesto desde las fichas.
   * - Start & end frame: la imagen de inicio que elige el usuario (vacía en un "continue" → el último
   *   fotograma del anterior).
   */
  start_frame_url?: string | null;
  /** Start & end frame: imagen con la que TERMINA el clip (la elige el usuario). Obligatoria en ese modo. Va como `last_frame`. */
  end_frame_url?: string | null;
  /** Último fotograma EXTRAÍDO del clip ya generado (salida, no entrada): lo usa el siguiente plano "continue". */
  last_frame_url?: string | null;
  /**
   * «Así termina» (contexto del último fotograma): estado PREVISTO al final de este clip, lo escribe el
   * planificador junto al guion y va aparte de `description` para no ensuciarla. Quién se ve, dónde
   * (izquierda/centro/derecha), de pie o sentado, qué lleva en las manos, los objetos que importan
   * contados. El siguiente plano "continue" empieza aquí: el compilador lo usa como estado inicial de
   * ese plano mientras no haya una comprobación con el fotograma real (`continuity_check`).
   */
  last_frame_context?: string | null;
  /**
   * Línea de tiempo del clip: 1 o 2 tramos en un clip de 5–6 s (más, en clips largos) (segundos desde el inicio del clip) con lo que ocurre en cada
   * uno (acción, interpretación, qué hace la cámara). La escribe el planificador; el compilador la manda
   * en la sección TIMELINE y coloca cada frase de `lines` en su tramo. null = sin tramos.
   */
  timeline?: ShotBeat[] | null;
  /** Efectos de sonido y ambiente propios del clip (sin música: va en postproducción). Sección SOUND. */
  sound?: string | null;
  /**
   * Texto que debe verse en pantalla (rótulo de lugar/época, título): NO se envía al modelo de vídeo, se
   * incrusta en postproducción al montar el episodio. Los modelos escriben mal el texto.
   */
  on_screen_text?: string | null;
  /**
   * Comprobación de continuidad de ESTE plano "continue" contra el último fotograma REAL del anterior
   * (la hace el envío con un modelo de visión, ver `src/lib/continuity-check.ts`). `observed_state` es
   * lo que se ve en ese fotograma (pasa a ser el estado inicial del prompt) y `conflicts`, lo que el
   * guion de este plano contradice; con contradicciones el envío se bloquea salvo `ignored`.
   */
  continuity_check?: ContinuityCheck | null;
  /**
   * QA de la escena (ver `src/lib/scene-qa.ts`): revisión de coherencia del prompt compilado entero por un
   * modelo de texto antes de generar. Se reutiliza mientras no cambie el prompt (`hash`).
   */
  scene_review?: SceneReview | null;
  reference_audio_urls?: string[] | null;
  // Transición desde el plano anterior al montar: "continue" = empieza en su último fotograma
  // (continuidad visual); "cut" = corte de cámara (empieza limpio). Por defecto "continue".
  transition?: "continue" | "cut" | null;
  /**
   * OBSOLETO (17-12-2026): antiguo contexto de la escena del plano. Ya no se escribe ni se usa en ningún
   * prompt; la descripción de cada clip lleva el lugar y la luz. Se conserva solo por los datos antiguos.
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
  /** Objetos (Prop) que aparecen en este plano; sus `sheet_url` se adjuntan como referencia. */
  prop_ids?: string[] | null;
  /**
   * Música de este plano: null = usa el ajuste de la serie (`production_settings.soundtrack`);
   * "none" = sin música; cualquier otro texto = música personalizada para este plano.
   */
  music_override?: string | null;
  /** Escena del guion (`ScriptScene.id`) que cubre este plano. */
  scene_id?: string | null;
  /** Beats del guion (`ScriptBeat.id`) que cubre este plano. */
  beat_ids?: string[] | null;
  /**
   * Estado de personajes/objetos al EMPEZAR este plano (continuidad: corona puesta o no, espada
   * envainada, capa rota…). Lo fija el planificador a partir de `ScriptScene.states_*`.
   */
  continuity_states?: ContinuityState[] | null;
  /** Storyboard visual: estado estructurado del plano (ver `ShotState`). */
  state?: ShotState | null;
  /** Storyboard visual: fotograma aprobado del plano (ver `ShotKeyframe`). */
  keyframe?: ShotKeyframe | null;
  /**
   * Aprobación del CLIP actual por el usuario («está bien, no se toca»). Caduca sola si el clip cambia
   * (ver `src/lib/shot-approval.ts`). El Director no rehace un clip aprobado sin petición expresa.
   */
  approved_at?: string | null;
  /** Quién aprobó el clip (login). */
  approved_by?: string | null;
  /** Revisiones del clip GENERADO (revisión de rodaje), una por toma, la última al final. */
  take_reviews?: TakeReview[] | null;
  /**
   * Comprobación GRATUITA de cortes escondidos del clip generado (FFmpeg, `lib/hidden-cuts.ts`): segundos
   * con un salto aislado de imagen, donde el modelo pudo cortar y recomponer la escena. `[]` = continua.
   */
  clip_cut_check?: { clip_url: string; cuts_at: number[]; checked_at: string } | null;
  /** Voz y fondo separados del audio del clip (subtítulos exactos y doblaje; ver `AudioStems`). */
  audio_stems?: AudioStems | null;
  status: ShotStatus;
  cost_usd: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ───────────────────────── Storyboard visual (docs/storyboard-visual-y-continuidad.md) ─────────────────────────

/** Un elemento del decorado y cómo está: { item: "puerta del fondo", state: "abierta" }. */
export interface SetItem {
  item: string;
  state: string;
}

/** Imagen aprobable del storyboard (maestra de escena o fotograma de plano). */
export interface StoryboardImage {
  url: string | null;
  /** Prompt con el que se generó (o se generará). */
  prompt: string;
  approved_at?: string | null;
  approved_by?: string | null;
  /** Nota del usuario para rehacerla («la ventana va a la izquierda»): entra en el prompt de la siguiente. */
  notes?: string | null;
  cost_usd?: number | null;
  generated_at?: string | null;
}

/**
 * Decorado de UNA escena del guion (`StoryNode.scene_setups`): distribución fija, luz, estado del entorno al
 * empezar y su imagen maestra. Todos los fotogramas de la escena salen de la maestra.
 */
export interface SceneSetup {
  /** `ScriptScene.id` ("S3"). */
  scene_id: string;
  location_id?: string | null;
  /**
   * Distribución FIJA del decorado respecto a la HABITACIÓN, no al cuadro (vale para cualquier cámara): empieza por
   * la orientación («Mirando desde la puerta hacia la ventana:») y sitúa cada mueble por paredes y distancias
   * («pared del fondo: ventana redonda; delante de ella y paralelo, el banco de cobre…»). Es el inventario
   * cerrado: lo que no esté aquí ni en la imagen de la localización no existe.
   */
  layout: string;
  /**
   * Posiciones de cámara de la escena (2-3), situadas en la habitación: los planos eligen una con
   * `ShotState.view.camera`. Así un cambio de plano no gira el decorado ni cruza el eje.
   */
  cameras?: SceneCamera[] | null;
  /** Luz de la escena: «neón cian por la ventana, lámpara de cobre encendida sobre el banco». */
  lighting: string;
  /** Estado del entorno al EMPEZAR la escena (puertas, lámparas, pantallas, alarmas…). */
  environment: SetItem[];
  /** Sigue a la escena anterior en el mismo sitio y sin salto de tiempo: empieza con su estado final. */
  continues_previous_scene?: boolean | null;
  master?: StoryboardImage | null;
}

/** Posición de cámara de una escena («A»: «junto a la puerta corredera, a la altura de los ojos, mirando hacia la ventana»). */
export interface SceneCamera {
  /** Letra corta: «A», «B», «C». */
  id: string;
  /** Dónde está en la habitación y hacia dónde mira. */
  position: string;
  /** Panel de la hoja de la localización que ES esta cámara (1-4); el fotograma del plano parte de él. */
  view_index?: number | null;
  view_url?: string | null;
}

/** Un panel recortado de la hoja de referencia de una localización. */
export interface LocationView {
  /** 1 = vista general, 2 = ángulo inverso, 3 = lado izquierdo, 4 = lado derecho, 5 = elemento clave, 6 = detalle. */
  index: number;
  kind: "wide" | "reverse" | "left" | "right" | "feature" | "detail";
  url: string;
}

/** Mapa de la habitación sacado de la hoja, con las paredes vistas desde la vista 1. */
export interface RoomMap {
  back: string;
  left: string;
  right: string;
  front: string;
  center: string;
  light: string;
  views: { view: number; camera: string; shows: string }[];
}

export interface LocationSheetViews {
  /** `sheet_url` de la que salieron (si la hoja cambia, hay que leerla otra vez). */
  sheet_url: string;
  views: LocationView[];
  room_map: RoomMap | null;
  /** Cómo se encontraron los paneles: calles blancas o rejilla igual. */
  method: "gutters" | "grid";
  read_at: string;
  cost_usd?: number | null;
}

/**
 * Cómo se ve el decorado desde la cámara del plano (`ShotState.view`): qué queda delante, en medio y al fondo
 * y el orden de izquierda a derecha de quien sale en cuadro. Es lo que evita que el modelo ponga la mesa
 * delante cuando estaba detrás (clip 10 del E1, 25-12-2026).
 */
export interface ShotView {
  /** `SceneCamera.id` de su escena. */
  camera: string;
  /** Lo más cercano a la cámara: «@elian y @oren, de cintura para arriba». */
  foreground: string;
  /** Plano medio (opcional): «el banco de cobre con la lámpara encendida». */
  midground?: string | null;
  /** Al fondo: «la ventana redonda con la ciudad de neón». */
  background: string;
  /** @alias de quien sale en cuadro, de izquierda a derecha: ["@elian", "@oren"]. */
  left_to_right: string[];
}

/** Estado visible de un personaje en un momento del plano. */
export interface CharacterState {
  /** @alias del personaje. */
  ref: string;
  /** Vestuario: `Character.wardrobe_variants[].name` o "default". */
  look: string;
  /** Accesorios y cómo los lleva: ["gafas rectangulares negras, puestas"]. [] = ninguno. */
  accessories: string[];
  /** Heridas, manchas, marcas visibles: ["corte en la mejilla izquierda"]. */
  injuries: string[];
  hands: { left: string; right: string };
  /**
   * Dónde está y cómo, respecto a los MUEBLES y la habitación, nunca al cuadro (eso va en `ShotView`): «sentado
   * en el lado del banco que da a la ventana, en su extremo izquierdo».
   */
  position: string;
  emotion?: string | null;
}

/** Cambios de estado al ACABAR el plano (solo lo que cambia; lo demás sigue igual). */
export interface ShotStateEnd {
  characters?: (Partial<Omit<CharacterState, "ref">> & { ref: string })[] | null;
  props?: { ref: string; state: string }[] | null;
  environment?: SetItem[] | null;
  /** Cómo se ve al acabar, si alguien se mueve (misma cámara; solo lo que cambia). */
  view?: Partial<Omit<ShotView, "camera">> | null;
}

/**
 * Estado ESTRUCTURADO del plano (`Shot.state`): cómo está todo al EMPEZAR, qué puede cambiar y qué no, y
 * cómo acaba. El final de un plano es el inicio del siguiente de su escena (lo comprueba
 * `stateChainFindings`). Sustituye en el prompt a `continuity_states` (texto libre) cuando existe.
 */
export interface ShotState {
  characters: CharacterState[];
  /** Objetos fuera de las manos: { ref: "@guante_resonancia", state: "sobre el banco, filamentos apagados" }. */
  props: { ref: string; state: string }[];
  /** Solo lo que difiere del `SceneSetup.environment` vigente. */
  environment: SetItem[];
  /** Lo que PASA en el plano (lo único que puede cambiar): «Elian se pone de pie». */
  allowed_changes: string[];
  /** Lo que NO puede cambiar, además de los de serie (vestuario, accesorios, heridas, mobiliario). */
  forbidden_changes: string[];
  /** Cámara del plano y cómo se ve el decorado desde ella al EMPEZAR. */
  view?: ShotView | null;
  /** Cómo acaba: cambios respecto al inicio (null = acaba igual que empieza, salvo poses). */
  end?: ShotStateEnd | null;
}

/** Fotograma del storyboard de un plano (`Shot.keyframe`): referencia «así empieza» del vídeo. */
export interface ShotKeyframe extends StoryboardImage {
  /**
   * "scene_master" = se compone editando la maestra de su escena (casos B y C); "previous_shot" = caso A
   * (continue): no se genera, al enviar va el último fotograma real del anterior.
   */
  source: "scene_master" | "previous_shot";
  /** true = el plano cambió (estado inicial, descripción o cámara) después de generarla: `prepare_storyboard` la rehace. */
  stale?: boolean | null;
  /** Revisión automática del fotograma frente al plano, antes de lanzar el vídeo (26-12-2026). */
  review?: KeyframeReview | null;
}

/**
 * Revisión con visión del fotograma de un plano (`ShotKeyframe.review`): ¿empieza como dice el plano (quién está
 * y quién no, qué queda delante y detrás, la habitación de la vista de su cámara, las miradas)? Con «retake» el
 * fotograma se rehace solo con `fix` como corrección, hasta 3 intentos; el vídeo solo sale con uno bueno.
 */
export interface KeyframeReview {
  url: string;
  attempt: number;
  verdict: "ok" | "retake";
  findings: { severity: "blocker" | "warning"; message: string }[];
  /** Corrección para la siguiente versión, en inglés (entra en el prompt como `notes`). */
  fix?: string | null;
  model?: string | null;
  cost_usd?: number | null;
  checked_at: string;
}

/** Un tramo de la línea de tiempo de un clip (`Shot.timeline`): de `from` a `to` segundos ocurre `action`. */
export interface ShotBeat {
  from: number;
  to: number;
  action: string;
}

/** Resultado de la comprobación de continuidad de un plano "continue" (ver `Shot.continuity_check`). */
export interface ContinuityCheck {
  /** Fotograma comprobado (el `last_frame_url` del plano anterior en ese momento). */
  frame_url: string;
  /** "cut": comprobación de ESTADO tras un corte en el mismo sitio (decorado, objetos, vestuario), sin pose. */
  mode?: "continue" | "cut";
  /** Lo que se ve en ese fotograma, en inglés (va tal cual al prompt como estado inicial). */
  observed_state: string;
  /** Contradicciones entre el fotograma y el guion de este plano (en español, para el Director). */
  conflicts: string[];
  /** Firma del guion comprobado (descripción + líneas): si cambia, hay que volver a comprobar. */
  script_hash: string;
  /** El usuario decidió generar igualmente con estas contradicciones (solo vale para este fotograma). */
  ignored?: boolean;
  model?: string | null;
  cost_usd?: number;
  checked_at: string;
}

/** Un hallazgo del QA de la escena: qué falla, dónde y cómo arreglarlo. */
export interface QAFinding {
  severity: "blocker" | "warning";
  /** Qué está mal, en español, para el usuario. */
  message: string;
  /** Dónde: "SCENE", "TIMELINE 0-4 s", "END STATE", "DIALOGUE", "CAMERA", "STYLE", "CONTINUITY"… */
  where?: string | null;
  /** Cómo corregirlo (qué campo cambiar y con qué texto). */
  fix?: string | null;
  /** "compiler" = comprobación fija del código (no se puede ignorar); "review" = revisor de coherencia. */
  source: "compiler" | "review";
}

/** Revisión de coherencia guardada en el plano (`Shot.scene_review`). */
export interface SceneReview {
  /** Firma de lo revisado (prompt compilado + final del clip anterior): si cambia, hay que revisar otra vez. */
  hash: string;
  findings: QAFinding[];
  /** El usuario decidió generar igualmente con los bloqueos de ESTA revisión. */
  ignored?: boolean;
  model?: string | null;
  cost_usd?: number;
  checked_at: string;
}

/** Hallazgo de la revisión de una toma (clip ya generado). */
export interface TakeFinding {
  severity: "blocker" | "warning";
  /**
   * Punto de la lista de comprobación del storyboard visual al que se refiere ("identity:@elian",
   * "accessories:@elian", "layout", "keyframe"…; ver `stateChecklist`). null = hallazgo general.
   */
  check?: string | null;
  /** "identity" | "duplicate_object" | "extra_people" | "motion_defect" | "lipsync" | "script_mismatch" | "continuity" | "text_artifact"… */
  kind: string;
  message: string;
  /** Segundo del clip donde se ve. */
  at_seconds?: number | null;
}

/** Revisión de rodaje de una toma (`Shot.take_reviews`). */
export interface TakeReview {
  clip_url: string;
  /** 1, 2, 3… (máximo 3 tomas por plano; después, tabla de diagnóstico y decisión del usuario). */
  attempt: number;
  verdict: "ok" | "retake" | "accept_with_notes";
  findings: TakeFinding[];
  /** Causa probable y qué cambiar en la siguiente toma (prompt, referencias, duración…). */
  diagnosis?: string | null;
  /** Fotogramas analizados (URLs o rutas locales temporales). */
  frames?: { at_seconds: number; url?: string | null }[] | null;
  /** Storyboard visual: resultado punto por punto de `stateChecklist` (✔/✘ con el segundo del fallo). */
  checklist?: { check: string; label: string; ok: boolean; at_seconds?: number | null; note?: string | null }[] | null;
  model?: string | null;
  cost_usd?: number | null;
  checked_at: string;
}

export type LineKind = "narration" | "dialogue";

/** Una línea del guion hablado: narración (voz en off) o diálogo de un personaje. */
export interface DialogueLine {
  id: string;
  series_id: string;
  node_id: string;
  /** Plano/clip al que pertenece el habla (narración en off o diálogo). `plan_shots` siempre lo fija. */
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
  /** Efecto de ESTA frase (se oye por radio, teléfono…; ver src/lib/voice-fx.ts). La voz del personaje sigue limpia. */
  voice_fx?: VoiceFx | null;
  /** Inicio y fin reales de la frase en su clip, medidos en la voz aislada (subtítulos exactos). */
  timing?: LineTiming | null;
  /** La frase en cada idioma de doblaje (clave: BCP-47 del doblaje, p. ej. "fr-FR"). */
  translations?: Record<string, LineTranslation> | null;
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
  /** Alias semántico para menciones `@alias` (ver `Character.alias`). */
  alias?: string | null;
  description?: string | null;
  image_prompt?: string | null;
  image_url?: string | null;
  /** Papel del objeto en la trama (por qué importa). */
  plot_role?: string | null;
  /** Forma y tamaño. */
  shape_size?: string | null;
  /** Materiales de los que está hecho. */
  materials?: string | null;
  /** Rasgo distintivo que ancla su identidad visual. */
  distinctive_trait?: string | null;
  /** Estado del objeto (nuevo, desgastado, roto…). */
  state?: string | null;
  /** Prompt bloqueado (en inglés, un párrafo) que fija la identidad visual del objeto. */
  locked_prompt?: string | null;
  /** Hoja de referencia del objeto. `image_url` sigue siendo la imagen maestra. */
  sheet_url?: string | null;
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

/** "music" = Eleven Music; "sfx" = efectos/ambiente; "narration" = voz en off TTS del montaje. */
export type JobKind = "image" | "video" | "audio" | "merge" | "music" | "sfx" | "narration";

/**
 * Ciclo de vida de un job (motor en `src/lib/jobs/engine.ts`):
 *   queued → submitting → running → persisting → done
 *                 \                    \
 *                  → failed             → failed
 *   (cualquier estado no terminal) → canceled (lote cancelado, o bloqueado por una dependencia caída)
 *
 * - `queued`: registrado, esperando turno (acción directa: casi instantáneo; lote: puede esperar el
 *   tope de concurrencia o una dependencia).
 * - `submitting`: se está llamando al proveedor (submit). Si el proceso muere aquí, la recuperación lo
 *   marca `failed` con `error_code: "uncertain"` (pudo cobrarse) y NUNCA lo reenvía solo.
 * - `running`: enviado (`ext_job_id` ya guardado); se sondea periódicamente.
 * - `persisting`: el proveedor terminó (`raw_result_url` guardado); se está descargando y subiendo a
 *   almacenamiento permanente y actualizando la entidad. Si el proceso muere aquí, la recuperación
 *   reintenta la persistencia con `raw_result_url`.
 * - `done` / `failed` / `canceled`: terminales.
 */
export type JobStatus = "queued" | "submitting" | "running" | "persisting" | "done" | "failed" | "canceled";

/** Estados no terminales (hay trabajo pendiente o en curso). */
export const ACTIVE_JOB_STATUSES: readonly JobStatus[] = ["queued", "submitting", "running", "persisting"];
export function isActiveJobStatus(status: JobStatus): boolean {
  return ACTIVE_JOB_STATUSES.includes(status);
}

/** Dónde debe guardar el motor la URL resultante al completar el job. */
export interface JobTarget {
  entity:
    | "character" | "location" | "prop" | "shot_frame" | "shot_clip" | "node_clip" | "cover" | "episode_merge"
    /** Audio de un elemento del montaje: `id` = node_id, `slot` = id del elemento (narración/ambiente/música). */
    | "montage_audio"
    /** Demo de un cue o del tema del kit musical: `slot` = MusicCue.id o "main_theme" (series_id del job). */
    | "music_kit"
    /**
     * Toma de voz de UNA frase en un doblaje (XTTS-v2 desde la muestra del personaje): `id` = id de la
     * frase (DialogueLine), `slot` = idioma del doblaje (BCP-47). Se guarda en `line.translations[slot]`
     * ya limpia y comprobada (ver `src/lib/dub/voice-take.ts`).
     */
    | "line_dub"
    /**
     * Storyboard visual: imagen MAESTRA de una escena (`id` = node_id, `slot` = scene_id). Se guarda en
     * `StoryNode.scene_setups[i].master` sin aprobar (ver `src/lib/jobs/targets.ts`).
     */
    | "scene_master"
    /** Storyboard visual: fotograma de un plano (`id` = shot_id). Se guarda en `Shot.keyframe` sin aprobar. */
    | "shot_keyframe";
  /**
   * Id de la entidad (character/location/prop/shot/node); null para "cover" (usa series_id del job). En
   * "cover", `slot` = idioma: portada de ese doblaje (`series.dubs[lang].meta.cover`), no la original.
   */
  id?: string | null;
  /** Sub-elemento dentro de la entidad (ver "montage_audio" y "music_kit"). */
  slot?: string | null;
  field?: "portrait_url" | "sheet_url" | "image_url" | "voice_sample_url" | null;
  /** Hoja de un vestuario alternativo del personaje (`field: "sheet_url"`). */
  wardrobe_variant?: string | null;
}

/** Job de la cola provider-agnóstica (imagen, vídeo, audio, merge). */
export interface Job {
  id: string;
  series_id: string;
  kind: JobKind;
  provider?: string | null;
  model?: string | null;
  payload?: Record<string, unknown> | null;
  /**
   * Debug del envío real (sección "Debug · payload" de `ShotEditor`): transporte (vulcano/direct),
   * URL del endpoint, modelo, prompt final compilado, parámetros, referencias (tag+url), mapa
   * alias→tag y el id de petición del proveedor. NUNCA incluye claves/API keys ni cabeceras de
   * autorización (se redactan antes de guardar; ver `src/lib/r2v/compiler.ts` y `jobs/submit.ts`).
   */
  request_debug?: Record<string, unknown> | null;
  /** Etiqueta legible para el panel de producción y el chat ("Retrato de Max", "E2 · clip 3"). */
  label?: string | null;
  /** Dónde guardar el resultado al completar (unifica los antiguos character_id/location_id/cover_series_id). */
  target?: JobTarget | null;
  /** Lote al que pertenece (null = acción directa). */
  batch_id?: string | null;
  /** Orden dentro del lote (episodios en orden, clips en orden). */
  order_index?: number | null;
  /** Jobs que deben estar `done` antes de que este pueda arrancar (frame→vídeo del mismo plano, cadena "continue", clips→merge). */
  depends_on_job_ids?: string[] | null;
  ext_job_id?: string | null;
  /** Id de auditoría que devuelve Vulcano al completar (distinto de ext_job_id). */
  execution_id?: string | null;
  status: JobStatus;
  /** Código corto de error (p. ej. "uncertain", "timeout", "blocked", "expired") además del mensaje. */
  error_code?: string | null;
  attempts: number;
  /** Coste estimado en USD (al encolar). */
  cost_usd: number;
  /** Coste REAL en USD devuelto por el proveedor (`usage.total_cost`) al completar. */
  cost_real_usd?: number | null;
  /** URL temporal del proveedor, guardada en cuanto termina (antes de persistir) para poder reintentar la subida tras un reinicio. */
  raw_result_url?: string | null;
  /** URL permanente ya persistida (S3/local). */
  result_url?: string | null;
  error?: string | null;
  node_id?: string | null;
  shot_id?: string | null;
  /** Lease: quién tiene este job "en mano" y hasta cuándo (para que dos procesos no lo procesen a la vez). */
  locked_by?: string | null;
  locked_until?: string | null;
  submitted_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  /** Se marca cuando el job terminal ya se incluyó en el bloque "Trabajos lanzados por ti" de un turno del Director. */
  reported_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type JobBatchStatus = "active" | "done" | "failed" | "canceled";

/** Lote de jobs (p. ej. "Producción E2–E4"): varios jobs encolados de golpe, con el mismo tope de concurrencia. */
export interface JobBatch {
  id: string;
  series_id: string;
  label: string;
  status: JobBatchStatus;
  total_jobs: number;
  done_jobs: number;
  failed_jobs: number;
  /** Coste estimado total (suma al crear el lote). */
  cost_estimated_usd: number;
  /** Coste real acumulado (suma de `Job.cost_real_usd` de los jobs terminados). */
  cost_real_usd: number;
  /** Ya se avisó al Director (turno automático) de que este lote terminó. */
  auto_reported_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  canceled_at?: string | null;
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
  /** Temporadas (serie lineal) o actos (film interactivo), ordenados por número. */
  seasons: Season[];
  nodes: StoryNode[];
  choices: Choice[];
  shots: Shot[];
  lines: DialogueLine[];
  /** Idiomas de la serie (el original puede faltar en series antiguas: entonces es `series.language`). */
  languages?: SeriesLanguage[];
  /** Textos de cara al espectador en los idiomas que no son el original. */
  translations?: Translation[];
  /** Referencias visuales por personaje (cara, cuerpo, ángulos…). Clave = character_id. */
  character_refs: Record<string, CharacterRef[]>;
}
