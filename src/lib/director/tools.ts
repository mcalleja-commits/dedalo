/**
 * Catálogo de function-calling del Director de DEDALO.
 * Cada tool: schema Zod (validación en runtime) + JSON Schema (para la API) + run (ejecuta contra el Repo).
 * El Director es "no-code": el usuario habla en lenguaje natural y el Director llama a estas tools.
 */
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { Repo } from "@/lib/repo";
import type { DirectorEvent } from "./events";
import { enqueueCover, COVER_COST } from "@/lib/cover";
import { hasBuzzyAuth, listAllProviderCapabilities } from "@/lib/providers";
import { buildShotJobData } from "@/lib/production";

/** Ruta que arranca el OAuth de Buzzy (el Director se la ofrece al usuario para conectar). */
const BUZZY_AUTH_LINK = "/api/providers/buzzy/auth";

export interface ToolContext {
  repo: Repo;
  state: { seriesId: string | null; initialType: string | null };
  emit: (ev: DirectorEvent) => void;
}

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
}

function def<S extends z.ZodTypeAny>(t: {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<string>;
}): ToolDef {
  return {
    name: t.name,
    description: t.description,
    schema: t.schema,
    jsonSchema: zodToJsonSchema(t.schema, { target: "openApi3", $refStrategy: "none" }) as Record<string, unknown>,
    run: (input, ctx) => {
      // Validación tolerante: en vez de lanzar el JSON crudo de Zod (feo e inútil para el modelo),
      // devolvemos un error legible y accionable para que el Director vuelva a llamar bien.
      const parsed = t.schema.safeParse(input);
      if (!parsed.success) {
        const detail = parsed.error.issues
          .map((is) => `${is.path.join(".") || "(raíz)"}: ${is.message}`)
          .join("; ");
        return Promise.resolve(`⚠️ Parámetros inválidos en ${t.name} → ${detail}. Revisa el esquema y vuelve a llamar con los campos requeridos.`);
      }
      return t.run(parsed.data, ctx);
    },
  };
}

/** Exige que haya una serie activa; si no, lanza un error legible para el Director. */
function needSeries(ctx: ToolContext): string {
  if (!ctx.state.seriesId) throw new Error("No hay una serie activa. Crea una primero con create_series.");
  return ctx.state.seriesId;
}

/** Encola la portada y notifica a la UI. Devuelve true si encoló. Ver src/lib/cover.ts. */
async function enqueueCoverIfNeeded(ctx: ToolContext, sid: string, force = false): Promise<boolean> {
  const queued = await enqueueCover(ctx.repo, sid, { force });
  if (queued) ctx.emit({ type: "patch", seriesId: sid });
  return queued;
}

export const TOOLS: ToolDef[] = [
  // ─────────────────────────────── Serie ───────────────────────────────
  def({
    name: "create_series",
    description:
      "Crea una microserie nueva y la deja como serie activa. Llámala al empezar una obra nueva, " +
      "cuando el usuario describe la idea. Pon un título provisional si no lo ha dado. " +
      "IMPORTANTE: especifica el tipo (serie/cuento/audiolibro) desde el principio según lo que el usuario quiera crear.",
    schema: z.object({
      title: z.string().describe("Título de la serie"),
      type: z.enum(["serie", "cuento", "audiolibro"]).optional().describe("Tipo de proyecto: serie (microdrama), cuento (ilustrado) o audiolibro"),
      logline: z.string().optional().describe("Una frase gancho"),
      synopsis: z.string().optional(),
      genre: z.string().optional().describe("p.ej. thriller romántico, terror, comedia"),
      tone: z.string().optional(),
      format: z.enum(["interactive", "linear"]).optional().describe("interactive = con ramificaciones y finales"),
      language: z.string().optional().describe("código, p.ej. es-ES"),
      visual_style: z.string().optional().describe(
        "OBLIGATORIO salvo que la ambientación sea el mundo actual genérico: ancla de época, vestuario, " +
        "arquitectura/atrezo y acabado de TODA la serie, con lo PROHIBIDO explícito. Se añade a cada prompt de " +
        "fotograma y vídeo para que la IA no 'modernice' (o no 'antigüe') la estética. Ej. romano: 'Antigua Roma, " +
        "siglo I d.C. Vestuario romano auténtico (túnicas, togas, sandalias); arquitectura y atrezo romanos; foto " +
        "fija cinematográfica 35mm. PROHIBIDO cualquier elemento moderno (trajes, gafas, coches, edificios actuales).'",
      ),
    }),
    async run(i, ctx) {
      // Usa el tipo especificado, o el initialType del contexto, o por defecto "serie"
      const projectType = i.type ?? (ctx.state.initialType as "serie" | "cuento" | "audiolibro") ?? "serie";

      const s = await ctx.repo.createSeries({
        title: i.title, type: projectType, logline: i.logline, synopsis: i.synopsis, genre: i.genre,
        tone: i.tone, format: i.format ?? "interactive", language: i.language ?? "es-ES", status: "writing",
        visual_style: i.visual_style ?? null,
      });
      ctx.state.seriesId = s.id;
      ctx.emit({ type: "patch", seriesId: s.id });
      return `Serie creada: "${s.title}" (id ${s.id}, tipo ${s.type}, formato ${s.format}). Es ahora la serie activa.`;
    },
  }),
  def({
    name: "update_series",
    description: "Actualiza campos de la serie activa (título, logline, sinopsis, género, tono, tipo, estado, estilo visual).",
    schema: z.object({
      title: z.string().optional(),
      type: z.enum(["serie", "cuento", "audiolibro"]).optional(),
      logline: z.string().optional(),
      synopsis: z.string().optional(),
      genre: z.string().optional(),
      tone: z.string().optional(),
      status: z.enum(["draft", "writing", "producing", "ready", "published"]).optional(),
      visual_style: z.string().optional().describe(
        "Ancla de época/vestuario/estética de TODA la serie, con lo PROHIBIDO explícito. Se añade a cada prompt de " +
        "fotograma y vídeo. Rellénalo siempre que la serie tenga una ambientación concreta (histórica, futurista, " +
        "género visual marcado); actualízalo si cambia la ambientación.",
      ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.updateSeries(sid, i);
      ctx.emit({ type: "patch", seriesId: sid });
      return `Serie actualizada: "${s.title}".`;
    },
  }),
  def({
    name: "set_age_rating",
    description:
      "Fija la clasificación por edad de la serie activa (7+, 12+, 16+, 18+). Propón esto una vez definida " +
      "la historia, según el contenido del guion (violencia, temas maduros, lenguaje, etc.).",
    schema: z.object({
      age_rating: z.string().describe("Clasificación: '7+', '12+', '16+' o '18+'"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.updateSeries(sid, { age_rating: i.age_rating });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Clasificación por edad fijada: ${s.age_rating}.`;
    },
  }),
  def({
    name: "get_series_overview",
    description:
      "Devuelve el estado completo de la serie activa en JSON (personajes, localizaciones, variables, " +
      "nodos, decisiones y planos). Úsalo para orientarte antes de editar, o cuando el usuario pregunta " +
      "cómo va la historia. No cambia nada.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const g = await ctx.repo.getGraph(sid);
      return JSON.stringify(g, null, 2);
    },
  }),

  // ───────────────────────────── Personajes ────────────────────────────
  def({
    name: "create_character",
    description:
      "Crea un personaje con su biblia de apariencia (descripción física detallada = anclaje de identidad " +
      "para la generación visual consistente). Sé muy concreto en la descripción física. " +
      "SIEMPRE incluye `image_prompt`: el prompt literal (en INGLÉS, cinematográfico) con el que se " +
      "generará su imagen base. El encuadre NO tiene por qué ser vertical: una hoja de referencias apaisada " +
      "con varios ángulos es ideal. Ver el estilo de prompt en tu guía de producción.",
    schema: z.object({
      name: z.string(),
      age: z.number().optional(),
      role: z.string().optional().describe("protagonista, antagonista, secundario..."),
      description: z.string().describe("biblia física detallada: pelo, ojos, complexión, vestuario, expresión base"),
      image_prompt: z.string().describe(
        "Prompt EN INGLÉS para la imagen base, estilo hoja de referencias cinematográfica (apaisada, varios ángulos). " +
        "Ej.: 'Character reference sheet, 16:9, photorealistic film still of a 34-year-old Galician woman, marine biologist, " +
        "short wet dark-brown hair, pale skin, intense green eyes, worn yellow raincoat: several angles (front, 3/4, profile) " +
        "and a full-body shot in one frame, consistent face and wardrobe, neutral studio background, 35mm'",
      ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const c = await ctx.repo.createCharacter({ series_id: sid, name: i.name, age: i.age, role: i.role, description: i.description, image_prompt: i.image_prompt });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Personaje creado: ${c.name} (id ${c.id}). Prompt de imagen guardado. Ofrece generar sus referencias con generate_character_base (tiene coste, pide aprobación).`;
    },
  }),
  def({
    name: "update_character",
    description: "Actualiza un personaje (nombre, edad, rol, biblia de apariencia, prompt de imagen).",
    schema: z.object({
      character_id: z.string(),
      name: z.string().optional(),
      age: z.number().optional(),
      role: z.string().optional(),
      description: z.string().optional(),
      image_prompt: z.string().optional().describe("Prompt EN INGLÉS para la imagen base (hoja de referencias apaisada, varios ángulos)."),
    }),
    async run(i, ctx) {
      const { character_id, ...patch } = i;
      const c = await ctx.repo.updateCharacter(character_id, patch);
      ctx.emit({ type: "patch", seriesId: needSeries(ctx) });
      return `Personaje actualizado: ${c.name}.`;
    },
  }),

  // ──────────────────────────── Localización ───────────────────────────
  def({
    name: "create_location",
    description:
      "Crea una localización (escenario) con su descripción visual. SIEMPRE incluye `image_prompt`: el prompt " +
      "literal (en INGLÉS, cinematográfico, plano general) con el que se generará su imagen. El encuadre lo eliges tú " +
      "(16:9, 9:16...) según lo que mejor muestre el espacio.",
    schema: z.object({
      name: z.string(),
      description: z.string().optional(),
      image_prompt: z.string().describe(
        "Prompt EN INGLÉS para la imagen del escenario, estilo plano general cinematográfico (encuadre libre). " +
        "Ej.: 'Cinematic wide establishing shot of a rocky granite Atlantic island at dusk, low fog, a tall stone lighthouse " +
        "silhouetted against a leaden sky, cold moody horror atmosphere, photorealistic film still'",
      ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const l = await ctx.repo.createLocation({ series_id: sid, name: i.name, description: i.description, image_prompt: i.image_prompt });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Localización creada: ${l.name} (id ${l.id}). Prompt de imagen guardado. Ofrece generarla con generate_location_base (tiene coste, pide aprobación).`;
    },
  }),
  def({
    name: "update_location",
    description: "Actualiza una localización (nombre, descripción, prompt de imagen).",
    schema: z.object({
      location_id: z.string(),
      name: z.string().optional(),
      description: z.string().optional(),
      image_prompt: z.string().optional().describe("Prompt EN INGLÉS para la imagen del escenario (plano general cinematográfico, encuadre libre)."),
    }),
    async run(i, ctx) {
      const { location_id, ...patch } = i;
      const l = await ctx.repo.updateLocation(location_id, patch);
      ctx.emit({ type: "patch", seriesId: needSeries(ctx) });
      return `Localización actualizada: ${l.name}.`;
    },
  }),

  // ───────────────────────────── Variables ─────────────────────────────
  def({
    name: "create_variable",
    description:
      "Crea una variable invisible de estado narrativo (p.ej. confianza_adrian). Sirve para contener la " +
      "explosión combinatoria: las ramas convergen y la variable recuerda decisiones.",
    schema: z.object({
      name: z.string().describe("snake_case, p.ej. confianza_adrian"),
      initial_value: z.string().optional(),
      description: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const v = await ctx.repo.createVariable({ series_id: sid, name: i.name, initial_value: i.initial_value, description: i.description });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Variable creada: ${v.name}.`;
    },
  }),

  // ─────────────────────────────── Grafo ───────────────────────────────
  def({
    name: "add_node",
    description:
      "Crea un nodo del grafo narrativo (una escena/beat). code es un identificador corto único (N1, N2A, " +
      "FINAL_A). Marca is_start en el nodo inicial y is_ending en los finales (con ending_label).",
    schema: z.object({
      code: z.string().describe("id corto único: N1, N2A, FINAL_A"),
      title: z.string().optional(),
      summary: z.string().optional().describe("qué pasa en la escena"),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional().describe("nombre del final, p.ej. 'Un amor imposible'"),
      continuity: z.string().optional().describe(
        "Contexto DOMINANTE de la escena (localización · momento del día · luz/clima · vestuario/estado principal). " +
        "Lo heredan todos los planos del nodo que no fijen su propio `context`, así se mantienen coherentes entre sí. " +
        "Rellénalo SIEMPRE que el nodo tenga una escena principal clara. Ej.: 'Noche · laboratorio subterráneo, sala de " +
        "control ennegrecida · fluorescentes fríos · Carmen con traje gris marengo'.",
      ),
      location: z.string().optional().describe(
        "Nombre (exacto) de la localización DOMINANTE de la escena, del inventario (debe existir ya: créala antes con " +
        "create_location + generate_location_base). Su imagen base se adjunta como referencia del LUGAR a los planos del " +
        "nodo que no fijen su propia localización. SIEMPRE que la escena transcurra en un sitio concreto.",
      ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const existing = await ctx.repo.getNodeByCode(sid, i.code);
      if (existing) return `Ya existe un nodo con code ${i.code} (id ${existing.id}). Usa update_node o write_scene.`;
      const nodes = await ctx.repo.listNodes(sid);
      const locId = i.location ? (await ctx.repo.listLocations(sid)).find((l) => l.name === i.location)?.id ?? null : null;
      const n = await ctx.repo.createNode({
        series_id: sid, code: i.code, title: i.title, summary: i.summary,
        is_start: i.is_start, is_ending: i.is_ending, ending_label: i.ending_label,
        continuity: i.continuity ?? null, location_id: locId,
        pos_x: 60 + (nodes.length % 3) * 280, pos_y: 60 + Math.floor(nodes.length / 3) * 200,
      });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Nodo ${n.code} creado (id ${n.id})${n.is_start ? " [INICIO]" : ""}${n.is_ending ? " [FINAL]" : ""}.`;
    },
  }),
  def({
    name: "update_node",
    description: "Actualiza un nodo (título, resumen, marca de inicio/final, continuidad de la escena, posición en el lienzo).",
    schema: z.object({
      node_id: z.string(),
      title: z.string().optional(),
      summary: z.string().optional(),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional(),
      continuity: z.string().optional().describe(
        "Contexto DOMINANTE de la escena (localización · hora · luz · vestuario principal). Lo heredan los planos del " +
        "nodo que no fijen su propio `context`. Rellénalo siempre que el nodo tenga una escena principal clara.",
      ),
      location: z.string().optional().describe(
        "Nombre (exacto) de la localización DOMINANTE de la escena, del inventario. Su imagen base se adjunta como " +
        "referencia del LUGAR a los planos del nodo que no fijen su propia localización.",
      ),
      pos_x: z.number().optional(),
      pos_y: z.number().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { node_id, location, ...rest } = i;
      const patch: Record<string, unknown> = { ...rest };
      if (location !== undefined) {
        patch.location_id = (await ctx.repo.listLocations(sid)).find((l) => l.name === location)?.id ?? null;
      }
      const n = await ctx.repo.updateNode(node_id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      return `Nodo ${n.code} actualizado.`;
    },
  }),
  def({
    name: "write_scene",
    description:
      "Escribe o reescribe el guion de una escena (nodo): acción y diálogo en español. Este es el texto " +
      "narrativo del que luego saldrán los planos. Sé cinematográfico y fiel al tono de la serie.",
    schema: z.object({
      node_id: z.string(),
      script: z.string().describe("guion de la escena: acción + diálogos, formato libre legible"),
    }),
    async run(i, ctx) {
      const n = await ctx.repo.updateNode(i.node_id, { script: i.script });
      ctx.emit({ type: "patch", seriesId: needSeries(ctx) });
      return `Guion escrito para el nodo ${n.code} (${i.script.length} caracteres).`;
    },
  }),
  def({
    name: "compose_scene_from_shots",
    description:
      "Lee los GUIONES de todos los clips (planos) de una escena y te los devuelve para que REDACTES, a partir " +
      "de ellos, el RESUMEN y el GUION de la escena (del episodio). El resumen y el guion de una escena son DERIVADOS " +
      "de sus clips: compónlos con este flujo cuando los clips estén guionizados, y vuelve a hacerlo cada vez que se " +
      "edite o regenere el guion de un clip (para mantenerlos sincronizados). Tras leer, guarda el resultado con " +
      "update_node (summary) y write_scene (script).",
    schema: z.object({ node_code: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;
      const shots = (await ctx.repo.listShots(sid))
        .filter((s) => s.node_id === node.id)
        .sort((a, b) => a.order_index - b.order_index);
      if (shots.length === 0) return `La escena ${i.node_code} aún no tiene clips que resumir.`;
      const clips = shots
        .map((s, idx) => `Clip ${idx + 1}${s.shot_type ? ` (${s.shot_type})` : ""}: ${s.description?.trim() || "(sin guion)"}`)
        .join("\n\n");
      return (
        `Guiones de los ${shots.length} clips de la escena ${i.node_code}:\n\n${clips}\n\n` +
        `Ahora REDACTA en español, fiel a lo que ocurre en los clips:\n` +
        `1) RESUMEN de la escena (2-4 frases) → guárdalo con update_node { node_id: "${node.id}", summary: "…" }.\n` +
        `2) GUION de la escena (acción + diálogos en prosa, en orden de los clips) → guárdalo con write_scene { node_id: "${node.id}", script: "…" }.`
      );
    },
  }),
  def({
    name: "add_choice",
    description:
      "Conecta dos nodos con una DECISIÓN del espectador (una de varias opciones). Úsalo SOLO cuando desde el " +
      "mismo nodo salgan 2+ caminos a elegir. label es el texto del botón que ve el espectador. effect describe " +
      "opcionalmente el cambio en una variable (p.ej. 'confianza_adrian+1'). " +
      "Para simple continuidad lineal (una escena lleva a la siguiente, sin elección) usa link_scene, NO esto.",
    schema: z.object({
      from_code: z.string().describe("code del nodo origen"),
      to_code: z.string().describe("code del nodo destino"),
      label: z.string().describe("texto de la opción que ve el espectador"),
      effect: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const from = await ctx.repo.getNodeByCode(sid, i.from_code);
      const to = await ctx.repo.getNodeByCode(sid, i.to_code);
      if (!from) return `No existe el nodo origen ${i.from_code}.`;
      if (!to) return `No existe el nodo destino ${i.to_code}.`;
      const choices = await ctx.repo.listChoices(sid);
      const order = choices.filter((c) => c.from_node_id === from.id).length;
      await ctx.repo.createChoice({ series_id: sid, from_node_id: from.id, to_node_id: to.id, label: i.label, effect: i.effect, order_index: order });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Decisión añadida: ${i.from_code} → "${i.label}" → ${i.to_code}.`;
    },
  }),
  def({
    name: "link_scene",
    description:
      "Conecta dos escenas en FLUJO LINEAL (una lleva a la siguiente, sin ramificación). Úsalo cuando la " +
      "escena NO tiene decisión: NO es una elección del espectador, es solo continuidad. En el grafo se ve " +
      "como una flecha limpia (sin etiqueta de decisión). Usa add_choice SOLO cuando haya 2+ caminos a elegir.",
    schema: z.object({
      from_code: z.string().describe("code del nodo origen"),
      to_code: z.string().describe("code del nodo siguiente"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const from = await ctx.repo.getNodeByCode(sid, i.from_code);
      const to = await ctx.repo.getNodeByCode(sid, i.to_code);
      if (!from) return `No existe el nodo origen ${i.from_code}.`;
      if (!to) return `No existe el nodo destino ${i.to_code}.`;
      // Etiqueta vacía = flujo, no decisión. El grafo y la escena no lo muestran como elección.
      await ctx.repo.createChoice({ series_id: sid, from_node_id: from.id, to_node_id: to.id, label: "", order_index: 0 });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Flujo conectado: ${i.from_code} → ${i.to_code} (sin decisión).`;
    },
  }),
  def({
    name: "check_video_setup",
    description:
      "Checklist previo a producir vídeo de una escena: indica si el proveedor es Buzzy y, si lo es, si la " +
      "cuenta está autenticada. Llámalo ANTES de generate_shot cuando vayas a producir vídeo, para no fallar.",
    schema: z.object({
      provider: z.enum(["buzzy", "vulcano", "auto"]).optional().describe("Proveedor de vídeo elegido (por defecto auto)"),
    }),
    async run(i) {
      const provider = i.provider ?? "auto";
      if (provider === "vulcano") return "Proveedor Vulcano: no requiere login. Puedes generar directamente con generate_shot.";
      const connected = await hasBuzzyAuth();
      if (provider === "buzzy") {
        return connected
          ? "Buzzy está conectado ✅. Puedes generar con generate_shot (provider=buzzy)."
          : `Buzzy NO está conectado. Ofrece al usuario este enlace para autenticarse: ${BUZZY_AUTH_LINK}. Cuando confirme, reintenta. Alternativa sin login: usar Vulcano.`;
      }
      // auto
      return connected
        ? "Modo auto: usará Buzzy (conectado). Puedes generar con generate_shot."
        : "Modo auto: Buzzy no está conectado, así que usará Vulcano (sin login). Puedes generar directamente con generate_shot.";
    },
  }),

  // ──────────────────────── Producción (Fase 2) ────────────────────────
  def({
    name: "plan_shots",
    description:
      "Descompone una escena (nodo) en una lista de planos (clips). NO genera vídeo; solo planifica " +
      "(la generación real es la Fase 2, con aprobación de gasto). " +
      "REEMPLAZA los planos del nodo: si lo llamas de nuevo sobre un episodio ya planificado, sustituye su " +
      "lista de planos en vez de acumular (no lo llames dos veces para 'añadir'; pásale la lista completa). " +
      "Cada plano tiene UN campo `description` = el GUIÓN del clip: la descripción de la escena en lenguaje " +
      "natural y en español, TODO en ese texto. Describe quién sale (con su impermeable/vestuario), la " +
      "localización, el tipo de plano y el movimiento de cámara, la luz y el momento del día, la acción concreta, " +
      "la gradación de color y la atmósfera. Si un personaje habla, ANOTA el diálogo INLINE dentro del texto, " +
      'p. ej.: … mira hacia arriba y murmura con voz entrecortada: "Doce años apagado… ¿por qué ahora?". ' +
      'Si no quieres música, termina con "no background music". Ejemplo del estilo esperado: ' +
      '"Es Lucía con impermeable amarillo; son los acantilados de granito de Sálvora con niebla. Plano general, ' +
      'travelling de avance lento. Anochecer, densa niebla atlántica azulada sobre rocas de granito negro mojado. ' +
      'Lucía salta desde una lancha a las rocas resbaladizas, se tambalea, recupera el equilibrio y se sube la ' +
      'capucha; al fondo la silueta del viejo faro apagado. Murmura: \\"Doce años apagado… ¿por qué ahora?\\". ' +
      'Color desaturado gris-azulado, el amarillo como único acento, grano 35mm, atmósfera gótica. no background music". ' +
      "IMPORTANTE: en `characters` lista SIEMPRE los personajes del inventario que aparecen en el plano (nombre exacto); " +
      "son las referencias de identidad (caras/vestuario) que el modelo necesita. La localización se toma de la escena.",
    schema: z.object({
      node_code: z.string(),
      replace: z
        .boolean()
        .optional()
        .describe(
          "Volver a llamar plan_shots sobre un nodo REEMPLAZA sus planos (no los acumula). Si el nodo tiene " +
            "planos con imagen/vídeo YA generado, por seguridad no se borran y la llamada no cambia nada; pon " +
            "replace:true SOLO si de verdad quieres rehacer el episodio desde cero (se perderán esos clips generados).",
        ),
      shots: z.array(
        z.object({
          shot_type: z.string().optional().describe("close_up, wide, two_shot... (opcional; mejor descríbelo en el guión)"),
          duration_seconds: z.number().optional(),
          description: z.string().describe("EL GUIÓN del clip: descripción de la escena en español con el diálogo anotado inline (ver el estilo del ejemplo)"),
          characters: z
            .array(z.string())
            .optional()
            .describe("nombres (exactos) de los personajes del inventario que aparecen en el plano; referencias de identidad"),
          camera_motion: z.string().optional(),
          requires_lip_sync: z.boolean().optional().describe("true si hay personaje hablando en pantalla (lip-sync)"),
          transition: z
            .enum(["continue", "cut"])
            .optional()
            .describe("Transición desde el plano anterior: 'continue' = continúa en su último fotograma; 'cut' = corte de cámara. Por defecto 'continue'."),
          context: z
            .string()
            .optional()
            .describe(
              "Ancla de CONTINUIDAD de la ESCENA (localización · hora · luz · vestuario). CLAVE: es el MISMO texto, " +
                "palabra por palabra, en TODOS los planos que comparten escena — así el sistema sabe que son la misma " +
                "escena y refuerza su coherencia. NO lo varíes plano a plano: lo que cambia en cada plano (quién sale, " +
                "qué hace, el encuadre) va en `description`, NO aquí. Déjalo vacío si el plano pertenece al contexto " +
                "dominante del nodo (hereda la `continuity` del nodo). Rellénalo (con el texto compartido de esa escena) " +
                "SOLO para los planos de un contexto DISTINTO al dominante (otro lugar, salto temporal, de día a noche, " +
                "flashback). Ej.: tres planos seguidos del mismo callejón nocturno llevan los tres exactamente " +
                "`context: \"Noche · callejón de la Subura · antorcha moribunda · Marco con túnica arena manchada\"`.",
            ),
          location: z
            .string()
            .optional()
            .describe(
              "Nombre (exacto) de la localización del plano, del inventario (debe existir ya: créala antes con " +
                "create_location + generate_location_base). Su imagen base se adjunta como referencia del LUGAR. " +
                "Déjalo vacío si el plano transcurre en la localización dominante del nodo (la hereda). Fíjalo cuando " +
                "el plano está en OTRO lugar — p. ej. dentro de una casa: 'Salón de La Solana', 'Cocina de La Solana', " +
                "'Sótano de La Solana' son localizaciones DISTINTAS, cada una con su propia imagen de referencia.",
            ),
        }),
      ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;
      const chars = await ctx.repo.listCharacters(sid);
      const locs = await ctx.repo.listLocations(sid);
      // REEMPLAZO (no acumulación): si el nodo ya tiene planos, volver a planificar los sustituye —
      // así re-planificar un episodio NO lo duplica (bug histórico que llegó a triplicar episodios).
      const existing = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
      const generated = existing.filter((s) => s.clip_video_url || s.frame_image_url);
      if (existing.length && generated.length && !i.replace) {
        return (
          `El nodo ${i.node_code} ya tiene ${existing.length} plano(s), ${generated.length} con imagen/vídeo YA generado. ` +
          `No he cambiado nada para no destruir ese trabajo. Si quieres rehacer el episodio entero desde cero, vuelve a ` +
          `llamar con replace:true (se borrarán también los clips generados); si solo quieres retocar, edita los planos existentes.`
        );
      }
      for (const s of existing) await ctx.repo.deleteShot(s.id);
      let order = 0;
      const missingLocs = new Set<string>();
      for (const sh of i.shots) {
        // Resuelve nombres de personajes → ids del inventario (referencias de identidad del plano).
        const shotCharIds = (sh.characters ?? [])
          .map((name) => chars.find((c) => c.name === name)?.id)
          .filter((x): x is string => !!x);
        // Resuelve el nombre de la localización del plano → id (si no existe, se avisa al final).
        let shotLocId: string | null = null;
        if (sh.location) {
          shotLocId = locs.find((l) => l.name === sh.location)?.id ?? null;
          if (!shotLocId) missingLocs.add(sh.location);
        }
        await ctx.repo.createShot({
          series_id: sid, node_id: node.id, order_index: order++, shot_type: sh.shot_type,
          duration_seconds: sh.duration_seconds ?? 5, description: sh.description,
          camera_motion: sh.camera_motion,
          character_ids: shotCharIds.length ? shotCharIds : null,
          transition: sh.transition ?? "continue",
          context: sh.context ?? null,
          location_id: shotLocId,
          requires_lip_sync: sh.requires_lip_sync ?? false, status: "planned",
        });
      }
      ctx.emit({ type: "patch", seriesId: sid });
      const warn = missingLocs.size
        ? ` ⚠️ Localizaciones no encontradas en el inventario (crea estas con create_location + genera su imagen, y reasigna): ${[...missingLocs].join(", ")}.`
        : "";
      const replaced = existing.length ? ` (reemplazados ${existing.length} plano(s) previos del nodo)` : "";
      return `Planificados ${i.shots.length} planos para ${i.node_code}${replaced} (el guión de cada clip va en su descripción).${warn}`;
    },
  }),
  def({
    name: "estimate_production_cost",
    description:
      "Estima el coste de producir la serie activa con los planos planificados, según el proveedor de vídeo. " +
      "Devuelve el desglose. No gasta nada.",
    schema: z.object({ provider: z.enum(["grok", "veo"]).optional() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const shots = await ctx.repo.listShots(sid);
      const perSecond = i.provider === "veo" ? 0.15 : 0.08; // Grok 0.08/s, Veo Fast 0.15/s (datos del spike)
      const framePer = 0.075;
      const seconds = shots.reduce((a, s) => a + (s.duration_seconds || 5), 0);
      const video = seconds * perSecond;
      const frames = shots.length * framePer;
      const total = video + frames;
      return `Estimación (${i.provider ?? "grok"}): ${shots.length} planos, ${seconds}s de vídeo. ` +
        `Fotogramas ~$${frames.toFixed(2)} + vídeo ~$${video.toFixed(2)} = ~$${total.toFixed(2)} (sin reintentos).`;
    },
  }),
  def({
    name: "generate_character_base",
    description:
      "Encola hasta 3 ASSETS de referencia de un personaje, cada uno una COMPOSICIÓN con varias vistas en un " +
      "mismo fotograma: (1) hoja de identidad (cara en varios ángulos + cuerpo), (2) composición facial (rejilla " +
      "de primeros planos/expresiones), (3) composición corporal (cuerpo en varias poses). Son el anclaje de " +
      "identidad para planos consistentes. Usa el image_prompt del personaje. Respeta presupuesto. Pide aprobación: tiene coste.",
    schema: z.object({
      character_id: z.string(),
      provider: z.enum(["buzzy", "vulcano", "auto"]).optional().describe("Proveedor preferido"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const c = await ctx.repo.updateCharacter(i.character_id, {});
      const base = c.image_prompt ?? `Character reference sheet, photorealistic film still of ${c.name}: ${c.description ?? ""}. Several angles (front, 3/4, profile) and a full-body shot in one frame, consistent face and wardrobe, neutral studio background, 35mm`;

      // Máximo 3 assets, y cada uno es una COMPOSICIÓN (varias vistas en un mismo fotograma):
      //  1) hoja de identidad (16:9): varios ángulos de cara + cuerpo juntos.
      //  2) composición facial (1:1): varios primeros planos y expresiones en una rejilla.
      //  3) composición corporal (9:16): cuerpo entero en varias poses/ángulos.
      const refs: { kind: null | "face" | "body"; note: string | null; suffix: string; ar: string }[] = [
        { kind: null, note: null, suffix: ", character reference sheet: front, three-quarter and profile views of the face plus a full-body shot, all in one frame, consistent face and wardrobe, neutral studio background, 35mm", ar: "16:9" },
        { kind: "face", note: "composición facial", suffix: ", facial reference composite: a grid of close-ups of the same face — front, three-quarter and profile, with neutral and subtle expressions, consistent identity, plain neutral background", ar: "1:1" },
        { kind: "body", note: "composición corporal", suffix: ", full-body reference composite: the same character standing in several angles/poses (front, side, back) in one frame, full outfit visible, consistent identity, plain neutral background", ar: "9:16" },
      ];

      const perImage = 0.075;
      const estimatedCost = perImage * refs.length;
      const budgetCap = Number(process.env.DEDALO_BUDGET_CAP_USD ?? 10);
      if (estimatedCost > budgetCap) {
        return `⚠️ Coste estimado ($${estimatedCost.toFixed(2)}, ${refs.length} imágenes) supera el cap ($${budgetCap}). Ajusta DEDALO_BUDGET_CAP_USD o pide aprobación.`;
      }

      for (const r of refs) {
        await ctx.repo.createJob({
          series_id: sid,
          kind: "image",
          provider: i.provider === "auto" ? null : i.provider ?? null,
          model: null, // deja que el proveedor use su modelo de imagen por defecto
          payload: {
            prompt: `${base}${r.suffix}`,
            generation_mode: "t2v",
            aspect_ratio: r.ar,
            character_id: c.id,
            ...(r.kind ? { ref_kind: r.kind, ref_note: r.note } : {}),
          },
        });
      }

      ctx.emit({ type: "patch", seriesId: sid });

      // La portada se arma sola (tarea extra) cuando el asset del protagonista esté LISTO:
      // la dispara el tick al completarse la imagen base (así usa el asset real por ImageToImage).
      return (
        `✅ Encoladas ${refs.length} imágenes de ${c.name} (hoja de identidad + composición facial + composición corporal). ` +
        `Coste estimado: ~$${estimatedCost.toFixed(2)}. La portada se generará sola al estar listo el asset. El tick las procesará.`
      );
    },
  }),
  def({
    name: "generate_cover",
    description:
      "Encola la PORTADA (key art vertical 9:16) de la serie activa, construida a partir del guion " +
      "(título, logline, género, tono) y los personajes principales. Úsala si el usuario la pide o para " +
      "rehacerla (force=true). Normalmente se genera sola al crear los assets de personajes. Tiene coste.",
    schema: z.object({
      force: z.boolean().optional().describe("Rehace la portada aunque ya exista una."),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const budgetCap = Number(process.env.DEDALO_BUDGET_CAP_USD ?? 10);
      if (COVER_COST > budgetCap) return `⚠️ Coste ($${COVER_COST.toFixed(2)}) supera el cap ($${budgetCap}).`;
      const queued = await enqueueCoverIfNeeded(ctx, sid, i.force ?? false);
      return queued
        ? `✅ Portada encolada (coste ~$${COVER_COST.toFixed(2)}). El tick la generará y aparecerá en la tarjeta de la serie.`
        : `La serie ya tiene portada (o hay una generándose). Usa force=true para rehacerla.`;
    },
  }),
  def({
    name: "generate_location_base",
    description:
      "Encola la generación de la(s) imagen(es) de una localización (escenario) con IA, usando su image_prompt. " +
      "Por defecto genera hasta 3 assets de la MISMA localización desde ángulos distintos (establishing general + 2 " +
      "ángulos/encuadres alternativos) para dar al modelo referencias ricas del escenario. El primero es la imagen " +
      "base (image_url); los extra se acumulan como ángulos de referencia. Respeta presupuesto. Pide aprobación: tiene coste.",
    schema: z.object({
      location_id: z.string(),
      provider: z.enum(["buzzy", "vulcano", "auto"]).optional(),
      angles: z
        .number()
        .int()
        .min(1)
        .max(3)
        .optional()
        .describe("Cuántos assets generar (1-3). Por defecto 3: establishing + 2 ángulos alternativos."),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const locs = await ctx.repo.listLocations(sid);
      const l = locs.find((x) => x.id === i.location_id);
      if (!l) return `No existe la localización ${i.location_id}.`;

      const n = i.angles ?? 3;
      const base = l.image_prompt ?? `photorealistic cinematic film still of ${l.name}: ${l.description ?? ""}`;
      // Variantes de encuadre/ángulo de la MISMA localización. La 1ª es el establishing (image_url).
      const variants = [
        { label: "plano general (establishing)", suffix: "wide establishing shot, full scene, natural lighting", angle: false },
        { label: "ángulo alternativo", suffix: "alternate angle, medium shot of the same location, different perspective, same lighting and style", angle: true },
        { label: "detalle / plano cercano", suffix: "closer detail shot of a characteristic element of the same location, same lighting and style", angle: true },
      ].slice(0, n);

      const estimatedCost = 0.075 * variants.length;
      const budgetCap = Number(process.env.DEDALO_BUDGET_CAP_USD ?? 10);
      if (estimatedCost > budgetCap) {
        return `⚠️ Coste estimado ($${estimatedCost.toFixed(2)}) supera el cap ($${budgetCap}). Ajusta DEDALO_BUDGET_CAP_USD o pide aprobación.`;
      }

      const jobIds: string[] = [];
      for (const v of variants) {
        const job = await ctx.repo.createJob({
          series_id: sid,
          kind: "image",
          provider: i.provider === "auto" ? null : i.provider ?? null,
          model: null,
          payload: {
            prompt: `${base}. ${v.suffix}`,
            generation_mode: "t2v",
            aspect_ratio: "16:9",
            location_id: l.id,
            loc_angle: v.angle,
          },
        });
        jobIds.push(job.id);
      }

      ctx.emit({ type: "patch", seriesId: sid });
      return `✅ Encoladas ${variants.length} imágenes de ${l.name} (${variants.map((v) => v.label).join(", ")}; jobs ${jobIds.join(", ")}). Coste estimado: ~$${estimatedCost.toFixed(2)}. El tick las procesará.`;
    },
  }),
  def({
    name: "generate_shot",
    description:
      "Encola la generación de fotograma + clip de un plano. Respeta presupuesto (coste estimado visible). " +
      "Pide aprobación al usuario antes de llamar si el coste es significativo.",
    schema: z.object({
      node_code: z.string(),
      shot_order: z.number().optional().describe("Índice del plano (0-based); si se omite, genera todos los del nodo"),
      provider: z.enum(["buzzy", "vulcano", "auto"]).optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;

      const shots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
      const targetShots = i.shot_order !== undefined ? shots.filter((s) => s.order_index === i.shot_order) : shots;

      if (targetShots.length === 0) {
        return `No hay planos para generar en ${i.node_code}${i.shot_order !== undefined ? ` (orden ${i.shot_order})` : ""}.`;
      }

      // Checklist de proveedor: si el proveedor de vídeo es Buzzy, exige autenticación OAuth.
      // Con Vulcano (o auto, que cae a Vulcano) no hace falta: se genera directamente.
      if (i.provider === "buzzy" && !(await hasBuzzyAuth())) {
        return (
          `🔌 Para generar con **Buzzy** hay que conectar la cuenta primero (OAuth). ` +
          `Ofrece al usuario este enlace para autenticarse y, cuando confirme que ha conectado, reintenta: ${BUZZY_AUTH_LINK} ` +
          `(o pídele que cambie el proveedor a Vulcano, que no requiere login).`
        );
      }

      const budgetCap = Number(process.env.DEDALO_BUDGET_CAP_USD ?? 10);
      const jobsCreated: string[] = [];
      let totalCost = 0;

      // MISMA fuente de verdad que el estudio: carga el grafo completo (personajes, localizaciones,
      // líneas) y las capacidades de proveedor para que buildShotJobData recoja las referencias de
      // identidad (cara + localización), use nano-banana multi-referencia en el fotograma y limpie el
      // diálogo del prompt de imagen. Antes este tool creaba los jobs a mano SIN referencias → el
      // fotograma salía de texto puro (época equivocada + subtítulo quemado).
      const graph = await ctx.repo.getGraph(sid);
      if (!graph) return `No se pudo cargar la serie ${sid} para generar los planos.`;
      const caps = await listAllProviderCapabilities().catch(() => null);
      const settings = i.provider && i.provider !== "auto" ? { provider: i.provider } : {};

      for (const shot of targetShots) {
        // Coste estimado: fotograma ~$0.034 (nano-banana i2i) + vídeo ~$0.08/s
        const generationMode = shot.generation_mode ?? "i2v"; // default i2v
        const needsFrame = generationMode === "i2v" || generationMode === "first_last";
        const frameCost = !shot.frame_image_url && needsFrame ? 0.034 : 0;
        const videoCost = (shot.duration_seconds || 5) * 0.08;
        const shotCost = frameCost + videoCost;

        if (totalCost + shotCost > budgetCap) {
          return `⚠️ Coste acumulado estimado ($${(totalCost + shotCost).toFixed(2)}) supera el cap de presupuesto ($${budgetCap}). ` +
            `Generados ${jobsCreated.length} planos hasta ahora. Ajusta DEDALO_BUDGET_CAP_USD o pide aprobación.`;
        }

        // Encola fotograma si hace falta (i2v, first_last) — con referencias y nano-banana
        if (!shot.frame_image_url && needsFrame) {
          const d = buildShotJobData("image", { shot, graph, caps, settings });
          const frameJob = await ctx.repo.createJob({
            series_id: sid,
            kind: "image",
            provider: d.provider,
            model: d.model,
            payload: d.payload,
            shot_id: shot.id,
          });
          jobsCreated.push(frameJob.id);
        }

        // Encola clip de vídeo — con las mismas referencias recogidas en vivo
        const dv = buildShotJobData("video", { shot, graph, caps, settings });
        const videoJob = await ctx.repo.createJob({
          series_id: sid,
          kind: "video",
          provider: dv.provider,
          model: dv.model,
          payload: dv.payload,
          shot_id: shot.id,
        });
        jobsCreated.push(videoJob.id);

        totalCost += shotCost;
      }

      // Episodio COMPLETO (sin shot_order → todos los planos del nodo y hay más de uno): encola
      // también el MERGE final. El tick espera a que todos los clips estén listos antes de montar.
      let mergeNote = "";
      if (i.shot_order === undefined && targetShots.length > 1) {
        const mergeJob = await ctx.repo.createJob({
          series_id: sid,
          kind: "merge",
          node_id: node.id,
          payload: {},
        });
        jobsCreated.push(mergeJob.id);
        mergeNote = ` Al terminar todos los clips, se montará solo el vídeo final de la escena.`;
      }

      ctx.emit({ type: "patch", seriesId: sid });
      return `✅ Encolados ${jobsCreated.length} jobs para ${targetShots.length} plano(s) de ${i.node_code}. ` +
        `Coste estimado total: ~$${totalCost.toFixed(2)}. El tick los procesará.${mergeNote}`;
    },
  }),

  def({
    name: "get_production_checklist",
    description:
      "Revisa el estado de completitud de la serie activa y devuelve qué está hecho y qué falta " +
      "(personajes con prompt/imagen, localizaciones, inicio y finales, escenas con guion, escenas con planos, " +
      "planos generados). Úsalo para validar antes de avanzar y para decidir el SIGUIENTE PASO que propones al usuario. " +
      "No cambia nada ni gasta.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const g = await ctx.repo.getGraph(sid);
      if (!g) return "No hay serie activa.";

      const charsNoPrompt = g.characters.filter((c) => !c.image_prompt).map((c) => c.name);
      const charsNoImage = g.characters.filter((c) => !c.base_image_url).map((c) => c.name);
      const locsNoPrompt = g.locations.filter((l) => !l.image_prompt).map((l) => l.name);
      const locsNoImage = g.locations.filter((l) => !l.image_url).map((l) => l.name);
      const start = g.nodes.find((n) => n.is_start);
      const endings = g.nodes.filter((n) => n.is_ending);
      const nodesNoScript = g.nodes.filter((n) => !n.script && !g.lines.some((l) => l.node_id === n.id)).map((n) => n.code);
      const nodesNoShots = g.nodes.filter((n) => !g.shots.some((s) => s.node_id === n.id)).map((n) => n.code);
      const shotsTotal = g.shots.length;
      const shotsDone = g.shots.filter((s) => s.clip_video_url).length;

      const report = {
        personajes: { total: g.characters.length, sin_prompt_imagen: charsNoPrompt, sin_imagen_base: charsNoImage },
        localizaciones: { total: g.locations.length, sin_prompt_imagen: locsNoPrompt, sin_imagen: locsNoImage },
        grafo: { nodo_inicio: start?.code ?? null, finales: endings.map((e) => e.code), escenas_sin_guion: nodesNoScript, escenas_sin_planos: nodesNoShots },
        planos: { total: shotsTotal, con_clip: shotsDone, pendientes: shotsTotal - shotsDone },
      };
      return JSON.stringify(report, null, 2) +
        "\n\nResume esto al usuario en lenguaje natural, celebra lo hecho y PROPÓN el siguiente paso concreto (o usa present_options si hay varios caminos).";
    },
  }),

  // ───────────────────────────────── UX ────────────────────────────────
  def({
    name: "present_options",
    description:
      "Enseña al usuario 2-4 opciones para que elija con un toque (decisiones de gusto: título, giro de la " +
      "trama, qué final añadir). Úsala en vez de describir alternativas en un párrafo. Tras llamarla, termina " +
      "el turno con una frase; la elección llega como el siguiente mensaje del usuario.",
    schema: z.object({
      question: z.string(),
      options: z.array(z.object({ label: z.string(), description: z.string().optional() })).min(2).max(4),
    }),
    async run(i, ctx) {
      ctx.emit({ type: "options", question: i.question, options: i.options });
      return "Opciones mostradas al usuario. Termina el turno con una frase; la elección llegará como siguiente mensaje.";
    },
  }),
];

export const TOOLS_BY_NAME: Record<string, ToolDef> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
