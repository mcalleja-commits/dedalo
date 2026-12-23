/**
 * Gate de aprobación del storyboard: qué tools, al tener éxito, resetean
 * `Series.storyboard_approved_at` a null (si ya estaba aprobado) para que el usuario tenga que
 * volver a validarlo antes de poder generar (`generate_shot`/`generate_episode`).
 *
 * Compartido por el runner del Director (`./runner.ts`) y la ruta HTTP que ejecuta tools desde la UI
 * (`/api/series/[id]/tools/[name]`): ambos caminos ejecutan la MISMA tool y deben aplicar el mismo
 * reset de aprobación tras una mutación.
 *
 * NO incluye `review_take` (solo guarda la revisión de una toma ya rodada), ni el kit musical ni el
 * montaje (`approve_music_kit`, `update_music_kit`, `build_montage`, `update_montage`): no cambian los
 * planos aprobados. Estaban en la lista y cada revisión de toma desaprobaba el storyboard a mitad de
 * rodaje, bloqueando las repeticiones (21-12-2026).
 *
 * NO incluye tools de solo lectura/consulta (get_*, list_*, check_*, estimate_production_cost), ni
 * `generate_shot`/`generate_episode` (comprueban la aprobación, no la tocan), ni `approve_storyboard`
 * (la fija, y no tiene sentido que se autoanule), ni `compose_scene_from_shots` (solo LEE los guiones
 * de los clips y se los devuelve: no persiste nada).
 *
 * Caso especial — `write_scene` y `update_episode`: justo después de aprobar, el flujo habitual
 * `compose_scene_from_shots` → `update_episode({ summary })` → `write_scene({ script })` vuelve a
 * guardar en el nodo el resumen/guion DERIVADO de los mismos planos ya aprobados. No es una decisión
 * narrativa nueva (la decisión ya se tomó al planificar/aprobar esos planos): es sincronizar el texto
 * con lo que el usuario ya validó, así que no debe forzar una nueva aprobación. Por eso:
 *  - `write_scene` nunca resetea: su único campo de contenido (`script`) siempre es ese texto
 *    derivado de los clips.
 *  - `update_episode` solo resetea si toca algún campo que SÍ forma parte del storyboard aprobado
 *    (título, marca de inicio/final, cliffhanger, continuidad o localización dominante); si la
 *    llamada solo trae `summary` (y opcionalmente la posición en el lienzo), no resetea.
 */
export const MUTATING_TOOLS = new Set([
  "plan_shots", "update_shot",
  "create_episode", "delete_episode",
  "add_choice", "update_choice", "delete_choice", "link_scene",
  "create_variable",
  "save_series_script", "update_series_script", "update_series",
  "create_character", "update_character", "delete_character",
  "create_location", "update_location", "delete_location",
  "create_prop", "update_prop", "delete_prop",
  "set_visual_style", "set_episode_plan", "set_production_settings",
  "write_episode_script", "update_script_scene",
]);

/** Campos de `update_episode` que forman parte del storyboard aprobado (ver nota de `MUTATING_TOOLS`). */
const UPDATE_EPISODE_PLAN_FIELDS = new Set(["title", "is_start", "is_ending", "ending_label", "cliffhanger", "location"]);

/** ¿El éxito de esta llamada de tool debe resetear `storyboard_approved_at` a null? */
export function toolResetsApproval(name: string, input: Record<string, unknown>): boolean {
  if (name === "write_scene") return false;
  if (name === "update_episode") return Object.keys(input).some((k) => UPDATE_EPISODE_PLAN_FIELDS.has(k));
  return MUTATING_TOOLS.has(name);
}
