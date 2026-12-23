/**
 * Pestaña del estudio que se enfoca sola cuando el Director empieza a trabajar en algo: así el
 * usuario ve en vivo lo que se está escribiendo o creando (guion, personajes, lugares, objetos,
 * episodios). Lo decide el código por la tool que arranca, no el modelo: es determinista.
 *
 * Si el Director decide no crear objetos, no llama a ninguna tool de objetos y la pestaña no cambia.
 * Ver la regla «Pestaña del estudio» en `skills/micro-series/SKILL.md`.
 */
export type FocusView = "script" | "characters" | "locations" | "props" | "graph";

const TOOL_VIEW: Record<string, FocusView> = {
  // Guion base de la serie (paso 1)
  import_script: "script",
  save_series_script: "script",
  update_series_script: "script",
  // Personajes (paso 3)
  create_character: "characters",
  update_character: "characters",
  generate_character_portrait: "characters",
  generate_character_sheet: "characters",
  design_character_voice: "characters",
  choose_character_voice: "characters",
  show_voice_samples: "characters",
  list_provider_voices: "characters",
  set_character_provider_voice: "characters",
  // Localizaciones (paso 4)
  create_location: "locations",
  update_location: "locations",
  generate_location_image: "locations",
  generate_location_sheet: "locations",
  // Objetos (paso 5)
  create_prop: "props",
  update_prop: "props",
  generate_prop_image: "props",
  generate_prop_sheet: "props",
  // Episodios y grafo (paso 6)
  create_episode: "graph",
  create_season: "graph",
  update_season: "graph",
  update_episode: "graph",
  add_choice: "graph",
  update_choice: "graph",
  link_scene: "graph",
  create_variable: "graph",
};

export function focusViewForTool(toolName: string): FocusView | null {
  return TOOL_VIEW[toolName] ?? null;
}
