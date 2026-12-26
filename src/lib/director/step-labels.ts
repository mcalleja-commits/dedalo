/**
 * Traduce nombre de tool + argumentos a una etiqueta humana en español (España), amable y sin
 * tecnicismos, en sus tres momentos (ver eventos `step_start`/`step_update`/`step_end` en `./events`):
 *  - provisional: gerundio, SIN argumentos ("Planificando los clips…") — se usa en `step_start`,
 *    en cuanto el modelo abre el bloque de la tool (antes de conocer sus argumentos).
 *  - running: con argumentos ("Planificando los clips de E1") — se usa en `step_update`, cuando ya
 *    se conoce el input completo.
 *  - done: en pasado ("Clips de E1 planificados") — se usa en `step_end`.
 *
 * Cubre TODAS las tools de `src/lib/director/tools.ts` y TODOS los nombres del manifest de la skill
 * `skills/micro-series/manifest.json` (algunas de estas últimas las está añadiendo otro agente en
 * paralelo: aunque la tool todavía no exista, su etiqueta sí debe estar aquí). Toda tool nueva
 * necesita su entrada en esta tabla.
 */

type Input = Record<string, unknown>;

interface StepLabelEntry {
  /** Gerundio, sin argumentos. */
  provisional: string;
  /** Con argumentos ya conocidos. Recibe el input de la tool. */
  running?: (input: Input) => string;
  /** En pasado, para step_end. Recibe el input y si fue ok. */
  done?: (input: Input, ok: boolean) => string;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Azúcar para declarar una entrada simple: mismo texto base, solo cambia el tiempo verbal. */
function entry(
  provisional: string,
  running?: (input: Input) => string | null,
  done?: (input: Input, ok: boolean) => string | null,
): StepLabelEntry {
  return {
    provisional,
    running: (input) => running?.(input) ?? provisional,
    // Las etiquetas provisionales son gerundios («Revisando qué falta…»): «Error al revisando» no es castellano.
    done: (input, ok) => (ok ? done?.(input, ok) ?? provisional : `No se pudo completar · ${provisional.replace(/…$/, "")}`),
  };
}

const name = (i: Input) => str(i.name) ?? str(i.title) ?? str(i.character_id) ?? "";
const code = (i: Input) => str(i.node_code) ?? str(i.code) ?? str(i.node_id) ?? "";
const locName = (i: Input) => str(i.name) ?? str(i.location_id) ?? "";

const LABELS: Record<string, StepLabelEntry> = {
  // ─────────────────────────────── Serie ───────────────────────────────
  create_series: entry(
    "Creando la serie…",
    (i) => (str(i.title) ? `Creando la serie "${str(i.title)}"` : null),
    (i) => (str(i.title) ? `Serie "${str(i.title)}" creada` : "Serie creada"),
  ),
  update_series: entry("Actualizando la serie…", () => null, () => "Serie actualizada"),
  update_series_script: entry("Actualizando el guion…", () => null, () => "Guion actualizado"),
  save_series_script: entry("Guardando el guion…", () => null, () => "Guion guardado"),
  set_series_format_and_language: entry("Guardando formato e idioma…", () => null, () => "Formato e idioma confirmados"),
  import_script: entry("Importando el guion…", () => null, () => "Guion importado"),
  set_age_rating: entry(
    "Fijando la clasificación por edad…",
    (i) => (str(i.age_rating) ? `Fijando clasificación ${str(i.age_rating)}` : null),
    (i) => (str(i.age_rating) ? `Clasificación ${str(i.age_rating)} fijada` : "Clasificación fijada"),
  ),
  get_series_overview: entry("Repasando el estado de la serie…", () => null, () => "Estado de la serie revisado"),
  get_series_checklist: entry("Revisando qué falta por hacer…", () => null, () => "Checklist revisado"),
  set_wizard_step: entry("Actualizando el asistente…", () => null, () => "Paso del asistente actualizado"),

  // ──────────────────────────── Estilo visual ───────────────────────────
  get_visual_styles: entry("Consultando el catálogo de estilos…", () => null, () => "Catálogo de estilos consultado"),
  analyze_visual_style: entry("Analizando el estilo visual…", () => null, () => "Estilo visual analizado"),
  set_visual_style: entry("Guardando el estilo visual…", () => null, () => "Estilo visual guardado"),

  // ───────────────────────────── Personajes ─────────────────────────────
  create_character: entry(
    "Creando un personaje…",
    (i) => (name(i) ? `Creando a ${name(i)}` : null),
    (i) => (name(i) ? `Personaje ${name(i)} creado` : "Personaje creado"),
  ),
  update_character: entry("Actualizando un personaje…", (i) => (name(i) ? `Actualizando a ${name(i)}` : null), (i) => (name(i) ? `${name(i)} actualizado` : "Personaje actualizado")),
  delete_character: entry("Eliminando un personaje…", () => null, () => "Personaje eliminado"),
  generate_character_portrait: entry("Generando el retrato del personaje…", () => null, () => "Retrato del personaje encolado"),
  generate_character_sheet: entry("Generando la hoja de referencia del personaje…", () => null, () => "Hoja de referencia del personaje encolada"),
  design_character_voice: entry("Diseñando la voz del personaje…", () => null, () => "Voz del personaje diseñada (3 muestras)"),
  show_voice_samples: entry("Recuperando las muestras de voz…", () => null, () => "Muestras de voz"),
  choose_character_voice: entry("Eligiendo la muestra de voz…", () => null, () => "Muestra de voz elegida"),
  list_provider_voices: entry("Consultando las voces de Grok…", () => null, () => "Voces de Grok consultadas"),
  set_character_provider_voice: entry(
    "Fijando la voz de Grok del personaje…",
    (i) => (name(i) ? `Fijando la voz de Grok de ${name(i)}` : null),
    (i) => (name(i) ? `Voz de Grok de ${name(i)} fijada` : "Voz de Grok fijada"),
  ),

  // ──────────────────────────── Localizaciones ───────────────────────────
  create_location: entry(
    "Creando una localización…",
    (i) => (locName(i) ? `Creando la localización ${locName(i)}` : null),
    (i) => (locName(i) ? `Localización ${locName(i)} creada` : "Localización creada"),
  ),
  update_location: entry("Actualizando una localización…", () => null, () => "Localización actualizada"),
  delete_location: entry("Eliminando una localización…", () => null, () => "Localización eliminada"),
  generate_location_image: entry("Generando la imagen de la localización…", () => null, () => "Imagen de la localización encolada"),
  generate_location_sheet: entry("Generando la hoja de referencia de la localización…", () => null, () => "Hoja de referencia de la localización encolada"),

  // ──────────────────────────────── Objetos ──────────────────────────────
  create_prop: entry("Creando un objeto…", (i) => (name(i) ? `Creando el objeto ${name(i)}` : null), (i) => (name(i) ? `Objeto ${name(i)} creado` : "Objeto creado")),
  update_prop: entry("Actualizando un objeto…", () => null, () => "Objeto actualizado"),
  delete_prop: entry("Eliminando un objeto…", () => null, () => "Objeto eliminado"),
  generate_prop_image: entry("Generando la imagen del objeto…", () => null, () => "Imagen del objeto encolada"),
  generate_prop_sheet: entry("Generando la hoja de referencia del objeto…", () => null, () => "Hoja de referencia del objeto encolada"),
  relight_image: entry("Reiluminando la imagen…", () => null, () => "Imagen reiluminada"),

  // ───────────────────────────────── Grafo ────────────────────────────────
  create_episode: entry("Creando un episodio…", (i) => (code(i) ? `Creando el episodio ${code(i)}` : null), (i) => (code(i) ? `Episodio ${code(i)} creado` : "Episodio creado")),
  update_episode: entry("Actualizando un episodio…", (i) => (code(i) ? `Actualizando el episodio ${code(i)}` : null), (i) => (code(i) ? `Episodio ${code(i)} actualizado` : "Episodio actualizado")),
  delete_episode: entry("Eliminando un episodio…", () => null, () => "Episodio eliminado"),
  create_season: entry(
    "Creando una temporada…",
    (i) => (typeof i.number === "number" ? `Creando la temporada ${i.number}` : null),
    (i) => (typeof i.number === "number" ? `Temporada ${i.number} creada` : "Temporada creada"),
  ),
  update_season: entry(
    "Actualizando una temporada…",
    (i) => (typeof i.season === "number" ? `Actualizando la temporada ${i.season}` : null),
    (i) => (typeof i.season === "number" ? `Temporada ${i.season} actualizada` : "Temporada actualizada"),
  ),
  delete_season: entry("Eliminando una temporada…", () => null, () => "Temporada eliminada"),
  list_seasons: entry("Repasando las temporadas…", () => null, () => "Temporadas repasadas"),
  set_episode_plan: entry("Planificando los episodios…", () => null, () => "Plan de episodios guardado"),
  write_scene: entry("Escribiendo el guion de la escena…", (i) => (code(i) ? `Escribiendo el guion de ${code(i)}` : null), (i) => (code(i) ? `Guion de ${code(i)} escrito` : "Guion escrito")),
  compose_scene_from_shots: entry("Componiendo el resumen de la escena…", (i) => (code(i) ? `Componiendo el resumen de ${code(i)}` : null), (i) => (code(i) ? `Resumen de ${code(i)} compuesto` : "Resumen compuesto")),
  add_choice: entry("Conectando una decisión…", () => null, () => "Decisión conectada"),
  update_choice: entry("Actualizando una decisión…", () => null, () => "Decisión actualizada"),
  delete_choice: entry("Eliminando una decisión…", () => null, () => "Decisión eliminada"),
  link_scene: entry("Conectando dos escenas…", () => null, () => "Escenas conectadas"),
  create_variable: entry("Creando una variable de la historia…", (i) => (name(i) ? `Creando la variable ${name(i)}` : null), (i) => (name(i) ? `Variable ${name(i)} creada` : "Variable creada")),

  // ────────────────────────────── Producción ───────────────────────────────
  check_video_setup: entry("Comprobando la configuración de vídeo…", () => null, () => "Configuración de vídeo comprobada"),
  plan_shots: entry("Planificando los clips…", (i) => (code(i) ? `Planificando los clips de ${code(i)}` : null), (i) => (code(i) ? `Clips de ${code(i)} planificados` : "Clips planificados")),
  update_shot: entry("Actualizando un clip…", () => null, () => "Clip actualizado"),
  review_scene_continuity: entry("Revisando la continuidad de las escenas…", (i) => (code(i) ? `Revisando la continuidad de ${code(i)}` : null), (i) => (code(i) ? `Continuidad de ${code(i)} revisada` : "Continuidad revisada")),
  review_shots: entry("Revisando las escenas (QA)…", (i) => (code(i) ? `Revisando las escenas de ${code(i)}` : null), (i) => (code(i) ? `Escenas de ${code(i)} revisadas` : "Escenas revisadas")),
  estimate_production_cost: entry("Estimando el coste de producción…", () => null, () => "Coste de producción estimado"),
  list_video_models: entry("Consultando los modelos de vídeo disponibles…", () => null, () => "Modelos de vídeo consultados"),
  set_production_settings: entry("Guardando los ajustes de producción…", () => null, () => "Ajustes de producción guardados"),
  get_production_settings: entry("Consultando los ajustes de producción…", () => null, () => "Ajustes de producción consultados"),
  approve_storyboard: entry("Validando el storyboard…", () => null, () => "Storyboard validado"),
  approve_shots: entry("Aprobando clips…", () => null, (i) => (i.approved === false ? "Aprobación retirada" : "Clips aprobados")),

  // ─────────────────────────── Storyboard visual ───────────────────────────
  set_scene_setup: entry(
    "Fijando el decorado de una escena…",
    (i) => (str(i.scene_id) ? `Fijando el decorado de ${code(i) ? `${code(i)} · ` : ""}${str(i.scene_id)}` : null),
    (i) => (str(i.scene_id) ? `Decorado de ${str(i.scene_id)} guardado` : "Decorado guardado"),
  ),
  check_scene_continuity: entry("Comprobando la continuidad…", (i) => (code(i) ? `Comprobando la continuidad de ${code(i)}` : null), (i) => (code(i) ? `Continuidad de ${code(i)} comprobada` : "Continuidad comprobada")),
  split_shot: entry("Partiendo el plano en dos…", () => null, () => "Plano partido en dos"),
  prepare_storyboard: entry("Preparando el storyboard…", (i) => (code(i) ? `Preparando el storyboard de ${code(i)}` : null), (i) => (code(i) ? `Storyboard de ${code(i)} en marcha` : "Storyboard en marcha")),
  generate_storyboard_masters: entry("Generando las imágenes maestras…", (i) => (code(i) ? `Generando las maestras de ${code(i)}` : null), (i) => (code(i) ? `Maestras de ${code(i)} encoladas` : "Maestras encoladas")),
  generate_storyboard_frames: entry("Generando los fotogramas del storyboard…", (i) => (code(i) ? `Generando los fotogramas de ${code(i)}` : null), (i) => (code(i) ? `Fotogramas de ${code(i)} encolados` : "Fotogramas encolados")),
  approve_storyboard_images: entry("Aprobando imágenes del storyboard…", () => null, () => "Imágenes del storyboard aprobadas"),
  redo_storyboard_image: entry("Anotando qué cambiar en una imagen…", () => null, () => "Nota guardada para rehacer la imagen"),
  propose_cover: entry("Preparando la propuesta de portada…", () => null, () => "Propuesta de portada lista"),
  generate_cover: entry("Generando la portada…", () => null, () => "Portada encolada"),
  set_cover: entry("Guardando la portada…", () => null, () => "Portada guardada"),
  generate_shot: entry(
    "Generando un plano…",
    (i) => (code(i) ? `Generando los planos de ${code(i)}` : null),
    (i) => (code(i) ? `Planos de ${code(i)} encolados` : "Planos encolados"),
  ),
  generate_episode: entry(
    "Generando el episodio…",
    (i) => (code(i) ? `Generando el episodio ${code(i)}` : null),
    (i) => (code(i) ? `Episodio ${code(i)} encolado` : "Episodio encolado"),
  ),
  generate_episodes: entry(
    "Generando varios episodios…",
    (i) => (Array.isArray(i.node_codes) && i.node_codes.length ? `Generando los episodios ${(i.node_codes as string[]).join(", ")}` : i.all ? "Generando todos los episodios" : null),
    (i, ok) => (ok ? "Episodios encolados" : "Episodios no encolados"),
  ),
  wait_for_jobs: entry("Esperando a que terminen unos trabajos…", () => null, () => "Espera de trabajos terminada"),
  get_jobs_status: entry("Consultando cómo van los trabajos…", () => null, () => "Estado de los trabajos consultado"),
  cancel_jobs: entry("Cancelando trabajos…", () => null, () => "Trabajos cancelados"),
  export_share: entry("Preparando el enlace para compartir…", () => null, () => "Enlace para compartir listo"),

  // ──────────────────────────────── Tráiler ────────────────────────────────
  plan_trailer: entry("Planificando el tráiler…", () => null, () => "Tráiler planificado"),
  trim_clip: entry("Recortando un clip…", () => null, () => "Clip recortado"),
  generate_trailer_shot: entry("Generando un plano del tráiler…", () => null, () => "Plano del tráiler encolado"),
  add_title_card: entry("Añadiendo una cartela…", () => null, () => "Cartela añadida"),
  merge_trailer: entry("Montando el tráiler…", () => null, () => "Tráiler montado"),

  // ─────────────────────────────── Sala de guion ───────────────────────────
  write_episode_script: entry("Escribiendo el guion…", (i) => (code(i) ? `Escribiendo el guion de ${code(i)}` : null), (i) => (code(i) ? `Guion de ${code(i)} escrito` : "Guion escrito")),
  update_script_scene: entry("Retocando una escena del guion…", (i) => (str(i.scene_id) ? `Retocando la escena ${str(i.scene_id)}` : null), (i) => (str(i.scene_id) ? `Escena ${str(i.scene_id)} retocada` : "Escena retocada")),
  review_episode_script: entry("Revisando el guion con el editor…", (i) => (code(i) ? `Revisando el guion de ${code(i)} con el editor` : null), (i) => (code(i) ? `Guion de ${code(i)} revisado por el editor` : "Guion revisado por el editor")),
  approve_episode_script: entry("Aprobando el guion…", () => null, (i) => (code(i) ? `Guion de ${code(i)} aprobado` : "Guion aprobado")),
  review_take: entry("Revisando una toma…", () => null, () => "Toma revisada"),

  // ──────────────────────────────── Música ─────────────────────────────────
  propose_music_kit: entry("Componiendo el kit musical…", () => null, () => "Kit musical propuesto"),
  update_music_kit: entry("Ajustando el kit musical…", () => null, () => "Kit musical ajustado"),
  approve_music_kit: entry("Aprobando el kit musical…", () => null, () => "Kit musical aprobado"),
  generate_music_demo: entry("Generando una demo musical…", () => null, () => "Demo musical encolada"),

  // ─────────────────────────────── Montaje ─────────────────────────────────
  build_montage: entry("Montando el episodio…", (i) => (code(i) ? `Montando ${code(i)}` : null), (i) => (code(i) ? `Montaje de ${code(i)} preparado` : "Montaje preparado")),
  update_montage: entry("Ajustando el montaje…", () => null, () => "Montaje ajustado"),
  generate_montage_audio: entry("Generando el audio del montaje…", () => null, () => "Audio del montaje encolado"),
  render_montage: entry("Renderizando el episodio…", () => null, () => "Render del episodio encolado"),
  assemble_episode: entry("Preparando el episodio final…", () => null, () => "Episodio final encolado"),

  // ─────────────────────────────────── UX ──────────────────────────────────
  show_visual_style_picker: entry("Preparando el catálogo de estilos…", () => null, () => "Catálogo de estilos mostrado"),
  present_options: entry("Preparando unas opciones…", () => null, () => "Opciones mostradas"),
  read_skill_reference: entry("Consultando la guía…", () => null, () => "Guía consultada"),
};

const FALLBACK: StepLabelEntry = entry("Trabajando…", () => null, () => "Hecho");
const loggedUnknown = new Set<string>();

function lookup(toolName: string): StepLabelEntry {
  const hit = LABELS[toolName];
  if (!hit && !loggedUnknown.has(toolName)) {
    loggedUnknown.add(toolName);
    console.warn(`[director] tool sin etiqueta en step-labels.ts: ${toolName} (usando genérica)`);
  }
  return hit ?? FALLBACK;
}

/** Etiqueta provisional (gerundio, sin argumentos) para `step_start`. */
export function provisionalLabel(toolName: string): string {
  return lookup(toolName).provisional;
}

/** Etiqueta "en curso" (con argumentos) para `step_update`, una vez conocido el input completo. */
export function runningLabel(toolName: string, input: Input): string {
  const l = lookup(toolName);
  return l.running ? l.running(input) : l.provisional;
}

/** Etiqueta final (pasado) para `step_end`. */
export function doneLabel(toolName: string, input: Input, ok: boolean): string {
  const l = lookup(toolName);
  return l.done ? l.done(input, ok) : ok ? "Hecho" : "Ha fallado";
}

/**
 * Tools cuyo resultado es material de trabajo para el modelo (el texto de una guía, un checklist, un
 * resumen de la serie, un prompt a completar), no algo que el usuario deba leer. Su paso se muestra sin
 * `detail`, salvo que fallen.
 */
const MODEL_ONLY_RESULTS = new Set([
  "read_skill_reference",
  "get_series_overview",
  "list_seasons",
  "get_series_checklist",
  "get_production_settings",
  "compose_scene_from_shots",
  "analyze_visual_style",
  "list_video_models",
  "list_provider_voices",
  "get_visual_styles",
  "import_script",
]);

/** Resumen corto y legible del resultado de una tool: sin JSON ni ruido técnico, ~140 caracteres como mucho. */
export function humanDetail(raw: string): string | undefined {
  if (!raw) return undefined;
  let s = raw.trim();
  // Si el texto empieza por un bloque JSON (p. ej. get_series_overview), quédate con lo que venga después.
  const afterJson = s.match(/^[{[][\s\S]*?[}\]]\s*\n+([\s\S]*)$/);
  if (afterJson?.[1]) s = afterJson[1].trim();
  else if (/^[{[]/.test(s)) s = ""; // todo el texto es JSON: no hay resumen legible
  s = s.replace(/^[✅⚠️🔌🎬]+\s*/u, "").trim();
  if (!s) return undefined;
  if (s.length > 140) s = `${s.slice(0, 137).trim()}…`;
  return s;
}

/** `detail` de un paso (en vivo y en el historial restaurado): oculto en las tools de solo-modelo, salvo error. */
export function stepDetail(toolName: string, raw: string, ok: boolean): string | undefined {
  if (ok && MODEL_ONLY_RESULTS.has(toolName)) return undefined;
  return humanDetail(raw);
}

// Tools que no se pintan como "paso": su resultado ya es visible por sí mismo (la tarjeta de opciones).
// El historial (api/series/[id]/chat) tampoco las cuenta como pasos, así que en vivo y al recargar coincide.
const HIDDEN_STEPS = new Set(["present_options", "show_visual_style_picker"]);
export function isHiddenStep(name: string): boolean {
  return HIDDEN_STEPS.has(name);
}
