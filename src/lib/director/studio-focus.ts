/**
 * Pestaña del estudio que se enfoca sola cuando el Director empieza a trabajar en algo: así el
 * usuario ve en vivo lo que se está escribiendo o creando (guion, personajes, lugares, objetos,
 * episodios). Lo decide el código por la tool que arranca, no el modelo: es determinista.
 *
 * Si el Director decide no crear objetos, no llama a ninguna tool de objetos y la pestaña no cambia.
 * Ver la regla «Pestaña del estudio» en `skills/micro-series/SKILL.md`.
 */
/** Secciones del estudio (mismos ids que `StudioView` del cliente). */
export type FocusView = "story" | "cast" | "world" | "episodes";

const TOOL_VIEW: Record<string, FocusView> = {
  // Guion base de la serie (paso 1)
  import_script: "story",
  save_series_script: "story",
  update_series_script: "story",
  // Personajes (paso 3)
  create_character: "cast",
  update_character: "cast",
  generate_character_portrait: "cast",
  generate_character_sheet: "cast",
  design_character_voice: "cast",
  choose_character_voice: "cast",
  show_voice_samples: "cast",
  list_provider_voices: "cast",
  set_character_provider_voice: "cast",
  // Localizaciones (paso 4)
  create_location: "world",
  update_location: "world",
  generate_location_image: "world",
  generate_location_sheet: "world",
  // Objetos (paso 5)
  create_prop: "world",
  update_prop: "world",
  generate_prop_image: "world",
  generate_prop_sheet: "world",
  // Episodios y grafo (paso 6)
  create_episode: "episodes",
  create_season: "episodes",
  update_season: "episodes",
  update_episode: "episodes",
  add_choice: "episodes",
  update_choice: "episodes",
  link_scene: "episodes",
  create_variable: "episodes",
};

export function focusViewForTool(toolName: string): FocusView | null {
  return TOOL_VIEW[toolName] ?? null;
}
