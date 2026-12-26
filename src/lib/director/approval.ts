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

/** Claves de `set_production_settings` que solo cambian el flujo de rodaje (no anulan el storyboard aprobado). */
const PRODUCTION_WORKFLOW_KEYS = new Set(["visual_storyboard", "generation_order", "auto_take_review", "continuity_frame", "frame_review", "video_prompt_style"]);

/**
 * ¿El éxito de esta llamada de tool debe resetear `storyboard_approved_at` a null?
 *
 * `update_shot` sobre un plano YA RODADO (tiene clip) no resetea: es arreglar una toma en pleno rodaje
 * (el plano queda `clip_stale` y su regeneración pide su propia confirmación de coste). Resetear ahí
 * obligaba a re-aprobar el storyboard entero por cada repetición, y el Director acababa llamando a
 * `approve_storyboard` con la confirmación del coste de la repetición (25-12-2026). `shotHasClip` lo
 * resuelve quien llama (ver `approvalResetFor`).
 */
export function toolResetsApproval(name: string, input: Record<string, unknown>, opts: { shotHasClip?: boolean } = {}): boolean {
  if (name === "write_scene") return false;
  if (name === "update_episode") return Object.keys(input).some((k) => UPDATE_EPISODE_PLAN_FIELDS.has(k));
  if (name === "update_shot" && opts.shotHasClip) return false;
  // Solo el estado estructurado del plano (storyboard visual): detalle de continuidad, no cambia guion ni planos.
  if (name === "update_shot" && input.state !== undefined && Object.keys(input).filter((k) => input[k] !== undefined).every((k) => k === "shot_id" || k === "state")) return false;
  // Ajustes de CÓMO se rueda (storyboard visual, orden de generación) no cambian guion ni planos.
  if (name === "set_production_settings") {
    const keys = Object.keys(input).filter((k) => input[k] !== undefined);
    if (keys.length > 0 && keys.every((k) => PRODUCTION_WORKFLOW_KEYS.has(k))) return false;
  }
  return MUTATING_TOOLS.has(name);
}

/** `toolResetsApproval` resolviendo si el plano de un `update_shot` ya tiene clip. */
export async function approvalResetFor(
  repo: { listShots(seriesId: string): Promise<{ id: string; clip_video_url?: string | null }[]> },
  seriesId: string,
  name: string,
  input: Record<string, unknown>,
): Promise<boolean> {
  if (name !== "update_shot" || typeof input.shot_id !== "string") return toolResetsApproval(name, input);
  const shot = (await repo.listShots(seriesId)).find((s) => s.id === input.shot_id);
  return toolResetsApproval(name, input, { shotHasClip: !!shot?.clip_video_url });
}

/**
 * ¿Este mensaje del usuario valida el STORYBOARD? Tiene que nombrarlo (storyboard, planificación, los
 * planos, el guion…) y afirmarlo. Un «sí» suelto o la confirmación del coste de una repetición
 * («Repetirlo (~0,64 $) y seguir con el 2 y el 3») no valen: así se auto-aprobó el 25-12-2026.
 */
export function isStoryboardApprovalMessage(text: string | null | undefined): boolean {
  const t = (text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (!t.trim()) return false;
  const names = /\b(storyboard|planificacion|planos|plano a plano|guion|escaleta)\b/.test(t);
  if (!names) return false;
  if (/\b(no (lo |la |los )?(apruebo|valido|me vale|me gusta)|todavia no|aun no|cambia|cambiar|corrige|corregir)\b/.test(t)) return false;
  return /\b(apruebo|aprobado|aprueba|aprobar|valido|validado|valida|validar|me vale|me gusta|esta bien|ok|okay|vale|si|adelante|perfecto|confirmo|confirmado|de acuerdo)\b/.test(t);
}

/**
 * ¿Este mensaje del usuario aprueba IMÁGENES del storyboard visual (maestras de escena o fotogramas de
 * plano)? Tiene que nombrarlas (maestra, fotograma, imagen, viñeta, escena, plano, storyboard…) y aprobarlas
 * con un verbo de aprobación («apruebo», «me valen», «están bien», «perfectas»…). No valen un «sí»/«vale»
 * suelto ni la confirmación de un coste («Sí, genera las maestras (~0,07 $)»): eso confirma el gasto, no
 * aprueba lo que sale. Lo usa `approve_storyboard_images` con el Director (la UI aprueba con su botón).
 */
export function isStoryboardImagesApprovalMessage(text: string | null | undefined): boolean {
  const t = (text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!t.trim()) return false;
  const names = /\b(storyboard|maestras?|fotogramas?|imagen|imagenes|vinetas?|escenas?|planos?|encuadres?)\b/.test(t);
  if (!names) return false;
  if (/\b(no (la |las |lo |los )?(apruebo|valido|me vale|me valen|me gusta|me gustan)|todavia no|aun no|cambia|cambiar|corrige|corregir|rehaz|rehazla|rehazlo|rehacer|repite|repetir)\b/.test(t)) return false;
  return /\b(apruebo|aprobad[oa]s?|aprueba(las|los|la|lo)?|aprobar(las|los|la|lo)?|valido|validad[oa]s?|valida(las|los|la|lo)?|validar(las|los|la|lo)?|me vale|me valen|me gusta|me gustan|esta bien|estan bien|quedan bien|queda bien|perfect[oa]s?|por buen[oa]s?)\b/.test(t);
}
