/**
 * Paso 6 · Episodios. En Dedalo, un episodio es un nodo del grafo. Ver
 * `skills/micro-series/references/06-episodios.md`.
 */
import { z } from "zod";
import { def, needSeries, type ToolDef } from "./shared";

export const EPISODE_TOOLS: ToolDef[] = [
  def({
    name: "set_episode_plan",
    description:
      "Guarda la forma de la serie: número de episodios y duración aproximada por episodio (segundos). " +
      "Cierra la primera mitad del paso 6, antes de construir el esqueleto del grafo. `language`/`format` " +
      "son solo para corregirlos: la confirmación del usuario se hace en el paso 1 con " +
      "set_series_format_and_language, no aquí.",
    schema: z.object({
      episode_count: z.number().int().optional(),
      episode_duration_seconds: z.number().optional(),
      language: z.string().optional().describe("código, p.ej. es-ES"),
      format: z.enum(["interactive", "linear"]).optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { format, ...rest } = i;
      const s = await ctx.repo.updateSeries(sid, { ...rest, ...(format ? { format } : {}) });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Plan de episodios guardado: ${s.episode_count ?? "?"} episodios × ~${s.episode_duration_seconds ?? "?"}s, ${s.language}, ${s.format}.`;
    },
  }),

  def({
    name: "create_episode",
    description:
      "Crea un episodio (nodo del grafo). `code` es un identificador corto único (E1, E2, FINAL_A). " +
      "Marca is_start en el episodio inicial y is_ending en los finales (con ending_label). Rellena " +
      "siempre continuity y, salvo que sea el final, cliffhanger: son el ancla que heredan sus clips.",
    schema: z.object({
      code: z.string().describe("id corto único: E1, E2, FINAL_A"),
      title: z.string().optional(),
      summary: z.string().optional().describe("qué pasa y qué cambia (2-3 frases)"),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional().describe("nombre del final, p.ej. 'Un amor imposible'"),
      continuity: z
        .string()
        .optional()
        .describe("Contexto DOMINANTE del episodio (lugar · momento del día · luz · vestuario/estado). Lo heredan los planos que no fijen el suyo. Nunca lo dejes vacío."),
      cliffhanger: z.string().optional().describe("El momento exacto en el que corta el episodio (salvo que sea un final)"),
      location: z.string().optional().describe("Nombre (exacto) de la localización DOMINANTE del episodio, ya creada en el inventario"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const existing = await ctx.repo.getNodeByCode(sid, i.code);
      if (existing) return `Ya existe un episodio con code ${i.code} (id ${existing.id}). Usa update_episode o write_scene.`;
      const nodes = await ctx.repo.listNodes(sid);
      const locId = i.location ? (await ctx.repo.listLocations(sid)).find((l) => l.name === i.location)?.id ?? null : null;
      const n = await ctx.repo.createNode({
        series_id: sid, code: i.code, title: i.title, summary: i.summary,
        is_start: i.is_start, is_ending: i.is_ending, ending_label: i.ending_label,
        continuity: i.continuity ?? null, cliffhanger: i.cliffhanger ?? null, location_id: locId,
        pos_x: 60 + (nodes.length % 3) * 280, pos_y: 60 + Math.floor(nodes.length / 3) * 200,
      });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Episodio ${n.code} creado (id ${n.id})${n.is_start ? " [INICIO]" : ""}${n.is_ending ? " [FINAL]" : ""}.`;
    },
  }),

  def({
    name: "update_episode",
    description:
      "Actualiza un episodio (título, resumen, marca de inicio/final, cliffhanger, continuidad, " +
      "localización dominante, posición en el lienzo). El proveedor/modelo/resolución/ratio de " +
      "producción son SOLO de cada plano (plan_shots los estampa al crearlo); este episodio ya no " +
      "tiene ajustes de producción propios.",
    schema: z.object({
      node_id: z.string(),
      title: z.string().optional(),
      summary: z.string().optional(),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional(),
      continuity: z.string().optional(),
      cliffhanger: z.string().optional(),
      location: z.string().optional().describe("Nombre (exacto) de la localización DOMINANTE del episodio"),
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
      return `Episodio ${n.code} actualizado.`;
    },
  }),

  def({
    name: "delete_episode",
    description: "Elimina un episodio y, en cascada, sus decisiones (entrantes/salientes), planos y líneas.",
    schema: z.object({ node_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      await ctx.repo.deleteNode(i.node_id);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Episodio eliminado.";
    },
  }),

  def({
    name: "write_scene",
    description:
      "Escribe o reescribe el guion de un episodio (nodo): acción y diálogo en español. Normalmente se " +
      "deriva de los clips con compose_scene_from_shots; úsala directamente solo para un borrador previo a planificar clips.",
    schema: z.object({
      node_id: z.string(),
      script: z.string().describe("guion del episodio: acción + diálogos, formato libre legible"),
    }),
    async run(i, ctx) {
      const n = await ctx.repo.updateNode(i.node_id, { script: i.script });
      ctx.emit({ type: "patch", seriesId: needSeries(ctx) });
      return `Guion escrito para el episodio ${n.code} (${i.script.length} caracteres).`;
    },
  }),

  def({
    name: "compose_scene_from_shots",
    description:
      "Lee los GUIONES de todos los clips de un episodio y te los devuelve para que REDACTES, a partir " +
      "de ellos, el RESUMEN y el GUION del episodio. Son DERIVADOS de sus clips: compónlos con este flujo " +
      "cuando estén planificados, y de nuevo cada vez que se edite o regenere un clip. Tras leer, guarda con " +
      "update_episode (summary) y write_scene (script).",
    schema: z.object({ node_code: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el episodio ${i.node_code}.`;
      const shots = (await ctx.repo.listShots(sid))
        .filter((s) => s.node_id === node.id)
        .sort((a, b) => a.order_index - b.order_index);
      if (shots.length === 0) return `El episodio ${i.node_code} aún no tiene clips que resumir.`;
      const clips = shots
        .map((s, idx) => `Clip ${idx + 1}${s.shot_type ? ` (${s.shot_type})` : ""}: ${s.description?.trim() || "(sin guion)"}`)
        .join("\n\n");
      return (
        `Guiones de los ${shots.length} clips del episodio ${i.node_code}:\n\n${clips}\n\n` +
        `Ahora REDACTA en español, fiel a lo que ocurre en los clips:\n` +
        `1) RESUMEN del episodio (2-4 frases) → guárdalo con update_episode { node_id: "${node.id}", summary: "…" }.\n` +
        `2) GUION del episodio (acción + diálogos en prosa, en orden de los clips) → guárdalo con write_scene { node_id: "${node.id}", script: "…" }.`
      );
    },
  }),

  def({
    name: "add_choice",
    description:
      "Conecta dos episodios con una DECISIÓN del espectador (una de varias opciones). Úsalo SOLO cuando " +
      "desde el mismo episodio salgan 2+ caminos a elegir. label es el texto del botón que ve el " +
      "espectador. effect describe opcionalmente el cambio en una variable. Para continuidad lineal usa link_scene.",
    schema: z.object({
      from_code: z.string().describe("code del episodio origen"),
      to_code: z.string().describe("code del episodio destino"),
      label: z.string().describe("texto de la opción que ve el espectador"),
      effect: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const from = await ctx.repo.getNodeByCode(sid, i.from_code);
      const to = await ctx.repo.getNodeByCode(sid, i.to_code);
      if (!from) return `No existe el episodio origen ${i.from_code}.`;
      if (!to) return `No existe el episodio destino ${i.to_code}.`;
      const choices = await ctx.repo.listChoices(sid);
      const order = choices.filter((c) => c.from_node_id === from.id).length;
      await ctx.repo.createChoice({ series_id: sid, from_node_id: from.id, to_node_id: to.id, label: i.label, effect: i.effect, order_index: order });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Decisión añadida: ${i.from_code} → "${i.label}" → ${i.to_code}.`;
    },
  }),

  def({
    name: "update_choice",
    description: "Modifica el texto, el efecto o el orden de una decisión existente.",
    schema: z.object({
      choice_id: z.string(),
      label: z.string().optional(),
      effect: z.string().optional(),
      order_index: z.number().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { choice_id, ...patch } = i;
      await ctx.repo.updateChoice(choice_id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Decisión actualizada.";
    },
  }),

  def({
    name: "delete_choice",
    description: "Elimina una decisión entre dos episodios.",
    schema: z.object({ choice_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      await ctx.repo.deleteChoice(i.choice_id);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Decisión eliminada.";
    },
  }),

  def({
    name: "link_scene",
    description:
      "Conecta dos episodios en FLUJO LINEAL (uno lleva al siguiente, sin ramificación). Úsalo cuando NO " +
      "hay elección del espectador, solo continuidad. Usa add_choice solo cuando haya 2+ caminos a elegir.",
    schema: z.object({
      from_code: z.string().describe("code del episodio origen"),
      to_code: z.string().describe("code del episodio siguiente"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const from = await ctx.repo.getNodeByCode(sid, i.from_code);
      const to = await ctx.repo.getNodeByCode(sid, i.to_code);
      if (!from) return `No existe el episodio origen ${i.from_code}.`;
      if (!to) return `No existe el episodio destino ${i.to_code}.`;
      await ctx.repo.createChoice({ series_id: sid, from_node_id: from.id, to_node_id: to.id, label: "", order_index: 0 });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Flujo conectado: ${i.from_code} → ${i.to_code} (sin decisión).`;
    },
  }),

  def({
    name: "create_variable",
    description:
      "Crea una variable invisible de estado narrativo (p.ej. confianza_adrian). Sirve para que las ramas " +
      "converjan: recuerda decisiones del espectador sin multiplicar episodios.",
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
];
