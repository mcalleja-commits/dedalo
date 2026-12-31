import { getRepo } from "@/lib/repo";
import { getActor } from "@/lib/auth/session";
import { runWithActor } from "@/lib/auth/actor-context";
import { TOOLS_BY_NAME } from "@/lib/director/tools";
import { toolResetsApproval } from "@/lib/director/approval";
import type { ToolContext, ToolOutcome } from "@/lib/director/tool-groups/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ejecuta, desde la UI (botones del estudio), la MISMA tool que usa el Director: mismo `run`/
 * `runStructured`, mismos validadores (schema Zod), mismo coste. Decisión 4 de la spec de producción:
 * "una sola herramienta para Director y botones".
 *
 * Lista blanca explícita: tools de generación/estimación de producción, y las de ficha/imagen de
 * personajes, localizaciones y objetos (pantallas manuales del estudio, mismo camino que el Director).
 *
 * Excepción: `design_character_voice` NO está aquí a propósito. El botón «Generar/Regenerar voz»
 * de `CharacterCard` ya no la llama directamente: se lo pide al Director por chat (mismo texto que
 * escribiría el usuario), porque escribir bien `voice_prompt`/`sample_text` necesita criterio (ver
 * `references/03-personajes.md`), no solo los valores por defecto de la tool. `choose_character_voice`
 * SÍ está aquí: es gratis y mecánica (copiar la preview elegida a S3), el botón «Elegir» de cada
 * muestra la llama directamente.
 */
const ALLOWED_TOOLS = new Set([
  "generate_shot", "generate_episode", "generate_episodes", "estimate_production_cost",
  "create_character", "update_character", "delete_character",
  "generate_character_portrait", "generate_character_sheet",
  "choose_character_voice", "set_character_provider_voice",
  "create_location", "update_location", "delete_location",
  "generate_location_image", "generate_location_sheet",
  "create_prop", "update_prop", "delete_prop",
  "generate_prop_image", "generate_prop_sheet",
  // Estudio (21-12-2026): montaje, kit musical, guion estructurado y revisión de tomas. Las de pago
  // (generate_montage_audio, generate_music_demo) piden el coste en el diálogo de confirmación.
  "build_montage", "update_montage", "render_montage", "generate_montage_audio", "assemble_episode",
  "approve_music_kit", "update_music_kit", "generate_music_demo",
  "review_episode_script", "approve_episode_script",
  // Doblaje (24-12-2026, docs/doblaje-y-voces.md): panel «Doblajes» de la sección Ver. Las de pago
  // (create_dub, generate_dub_voices) piden el coste en el diálogo de confirmación.
  "create_dub", "update_dub_line", "generate_dub_voices", "prepare_dub_sfx", "get_dub_status", "delete_dub",
  // Ficha, portada y publicación de cada idioma (la de pago, generate_dub_cover, confirma el coste).
  "update_dub_text", "generate_dub_cover", "set_language_published",
  // Memoria de escena (rama v5_memoria, 27-12-2026): planificar plano a plano con su memoria y retocar planos,
  // gratis (no generan nada). plan_shots con replace:true borra los clips del episodio: lo pide la UI con confirmación.
  "plan_shots", "set_scene_memory", "update_shot",
  // Para preparar una serie desde fuera del chat (28-12-2026, clon de «Guardianes del Santuario»): diseñar
  // muestras de voz (gratis, nunca se guardan en ElevenLabs; el botón de la ficha sigue yendo por el
  // Director) y proponer el kit musical (~0,015 $ de LLM; se aprueba aparte con approve_music_kit).
  "design_character_voice", "propose_music_kit",
  // Rehacer la estructura de una serie desde fuera del chat (29-12-2026, «Fuera de su tiempo»): episodios,
  // decisiones, biblia y guion estructurado. Todas gratis: solo texto y estructura.
  "create_episode", "update_episode", "delete_episode", "add_choice", "link_scene", "delete_choice",
  "update_series", "update_series_script", "set_episode_plan", "write_episode_script", "update_script_scene",
  "compose_scene_from_shots", "write_scene",
  // Formato (interactiva/lineal) e idioma de la serie, con la conversión temporadas ↔ actos (gratis).
  "set_series_format_and_language",
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id: seriesId, name } = await params;

  if (!ALLOWED_TOOLS.has(name)) {
    return Response.json({ status: "error", message: `Tool "${name}" no disponible desde la UI.` } satisfies ToolOutcome, { status: 403 });
  }
  const tool = TOOLS_BY_NAME[name];
  if (!tool) {
    return Response.json({ status: "error", message: `Tool "${name}" no existe.` } satisfies ToolOutcome, { status: 404 });
  }

  let input: Record<string, unknown>;
  try {
    input = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return Response.json({ status: "error", message: "JSON inválido." } satisfies ToolOutcome, { status: 400 });
  }

  const repo = getRepo();
  const ctx: ToolContext = {
    repo,
    state: { seriesId },
    emit: () => {}, // sin stream SSE: la UI refresca el grafo por su cuenta tras la llamada
    actor: "user",
  };

  try {
    const actor = await getActor();
    const outcome = await runWithActor(actor, async (): Promise<ToolOutcome> => {
      if (tool.runStructured) return tool.runStructured(input, ctx);
      // Tools sin variante estructurada: su `run` solo devuelve texto; se envuelve como "ok".
      const message = await tool.run(input, ctx);
      return { status: "ok", message };
    });

    if (outcome.status === "ok" && toolResetsApproval(name, input)) {
      const series = await repo.getSeries(seriesId);
      if (series?.storyboard_approved_at) {
        await repo.updateSeries(seriesId, { storyboard_approved_at: null });
      }
    }

    return Response.json(outcome);
  } catch (e) {
    return Response.json({ status: "error", message: (e as Error).message } satisfies ToolOutcome, { status: 400 });
  }
}
