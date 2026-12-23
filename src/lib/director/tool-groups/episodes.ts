/**
 * Paso 6 · Episodios. En Dedalo, un episodio es un nodo del grafo. Ver
 * `skills/micro-series/references/06-episodios.md`.
 */
import { z } from "zod";
import { episodeLabel, lastEpisodeOfSeason, nextEpisodeNumber, seasonKindFor, seasonLabel, sortSeasons } from "@/lib/seasons";
import { convertSeasonKind, ensureSeasonStructure } from "@/lib/seasons-store";
import { def, needSeries, type ToolDef } from "./shared";
import { findSeason } from "./seasons";

export const EPISODE_TOOLS: ToolDef[] = [
  def({
    name: "set_episode_plan",
    description:
      "Guarda la forma de la serie: número de episodios y duración aproximada por episodio (segundos). " +
      "En una serie LINEAL el número de episodios es POR TEMPORADA: pasa `season` (por defecto, la " +
      "última; si no hay ninguna se crea la Temporada 1). Cierra la primera mitad del paso 6, antes de " +
      "construir el esqueleto del grafo. `language`/`format` son solo para corregirlos: la confirmación " +
      "del usuario se hace en el paso 1 con set_series_format_and_language, no aquí.",
    schema: z.object({
      episode_count: z.number().int().optional(),
      episode_duration_seconds: z.number().optional(),
      season: z.number().int().positive().optional().describe("Serie lineal: temporada a la que se refiere episode_count"),
      language: z.string().optional().describe("código, p.ej. es-ES"),
      format: z.enum(["interactive", "linear"]).optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { format, season, episode_count, ...rest } = i;
      // Formato anterior capturado ANTES de actualizar (el backend JSON devuelve el mismo objeto).
      const prevFormat = (await ctx.repo.getSeries(sid))?.format;
      let s = await ctx.repo.updateSeries(sid, { ...rest, ...(format ? { format } : {}) });
      if (format && prevFormat && prevFormat !== format) await convertSeasonKind(ctx.repo, sid, format);
      let seasonNote = "";
      if (s.format === "linear") {
        const seasons = (await ensureSeasonStructure(ctx.repo, s, { createFirst: true })).filter((x) => x.kind === "season");
        const target = season !== undefined ? seasons.find((x) => x.number === season) : seasons[seasons.length - 1];
        if (!target) return `No existe la temporada ${season}. Créala antes con create_season.`;
        if (episode_count !== undefined) {
          await ctx.repo.updateSeason(target.id, { episode_count });
          if (target.number === 1) s = await ctx.repo.updateSeries(sid, { episode_count });
        }
        seasonNote = ` (${seasonLabel(target)})`;
      } else if (episode_count !== undefined) {
        s = await ctx.repo.updateSeries(sid, { episode_count });
      }
      ctx.emit({ type: "patch", seriesId: sid });
      const count = episode_count ?? s.episode_count ?? "?";
      return `Plan de episodios guardado${seasonNote}: ${count} episodios × ~${s.episode_duration_seconds ?? "?"}s, ${s.language}, ${s.format}.`;
    },
  }),

  def({
    name: "create_episode",
    description:
      "Crea un episodio (nodo del grafo). `code` es un identificador corto único en la serie (E1, E2, " +
      "FINAL_A; en la temporada 2 de una serie lineal, T2E1, T2E2…). Marca is_start en el episodio " +
      "inicial y is_ending en los finales (con ending_label). Rellena siempre, salvo que sea el final, " +
      "cliffhanger, y la localización dominante. SERIE LINEAL: el episodio va a la temporada `season` " +
      "(por defecto la última; la Temporada 1 se crea sola) con el siguiente número; el PRIMER episodio de " +
      "una temporada 2+ se enlaza solo con el último de la anterior (y ese deja de ser final). FILM " +
      "INTERACTIVO: `season` es el acto (opcional).",
    schema: z.object({
      code: z.string().describe("id corto único: E1, E2, FINAL_A; T2E1 en la temporada 2"),
      title: z.string().optional(),
      summary: z.string().optional().describe("qué pasa y qué cambia (2-3 frases)"),
      season: z.number().int().positive().optional().describe("Número de temporada (lineal) o acto (interactiva)"),
      episode_number: z.number().int().positive().optional().describe("Número dentro de la temporada; por defecto el siguiente"),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional().describe("nombre del final, p.ej. 'Un amor imposible'"),
      cliffhanger: z.string().optional().describe("El momento exacto en el que corta el episodio (salvo que sea un final)"),
      location: z.string().optional().describe("Nombre (exacto) de la localización DOMINANTE del episodio, ya creada en el inventario"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No existe la serie activa.";
      const existing = await ctx.repo.getNodeByCode(sid, i.code);
      if (existing) return `Ya existe un episodio con code ${i.code} (id ${existing.id}). Usa update_episode o write_scene.`;
      const kind = seasonKindFor(series.format);
      const seasons = await ensureSeasonStructure(ctx.repo, series, { createFirst: true });
      let target = findSeason(seasons, kind, { season: i.season });
      if (i.season !== undefined && !target) {
        return `No existe ${kind === "season" ? "la temporada" : "el acto"} ${i.season}. Créala antes con create_season.`;
      }
      if (!target && kind === "season") target = seasons.filter((x) => x.kind === "season").at(-1) ?? null;
      const nodes = await ctx.repo.listNodes(sid);
      const choices = await ctx.repo.listChoices(sid);
      const episodeNumber = target ? (i.episode_number ?? nextEpisodeNumber(target.id, nodes)) : null;
      // Primer episodio de una temporada 2+: continúa donde acabó la anterior.
      const prevSeason = target && kind === "season" && episodeNumber === 1
        ? sortSeasons(seasons).filter((x) => x.kind === "season" && x.number < target!.number).at(-1) ?? null
        : null;
      const prevLast = prevSeason ? lastEpisodeOfSeason(prevSeason.id, nodes, choices) : null;
      const locId = i.location ? (await ctx.repo.listLocations(sid)).find((l) => l.name === i.location)?.id ?? null : null;
      const n = await ctx.repo.createNode({
        series_id: sid, code: i.code, title: i.title, summary: i.summary,
        season_id: target?.id ?? null, episode_number: episodeNumber,
        is_start: prevLast ? false : i.is_start, is_ending: i.is_ending, ending_label: i.ending_label,
        cliffhanger: i.cliffhanger ?? null, location_id: locId,
        pos_x: 60 + (nodes.length % 3) * 280, pos_y: 60 + Math.floor(nodes.length / 3) * 200,
      });
      const notes: string[] = [];
      if (prevLast) {
        if (!choices.some((c) => c.from_node_id === prevLast.id && c.to_node_id === n.id)) {
          await ctx.repo.createChoice({ series_id: sid, from_node_id: prevLast.id, to_node_id: n.id, label: "", order_index: 0 });
        }
        const wasEnding = prevLast.is_ending;
        const prevLabel = episodeLabel(prevLast, seasons);
        if (wasEnding) await ctx.repo.updateNode(prevLast.id, { is_ending: false, ending_label: null });
        notes.push(
          `enlazado con ${prevLabel} (último de ${seasonLabel(prevSeason!)})` +
            (wasEnding ? ", que deja de ser final" : "") +
            ". Arranca donde acabó: su gancho final y el estado de personajes y decorados",
        );
      }
      if (target && kind === "season" && n.is_start && target.number > 1) notes.push("ojo: is_start solo va en el primer episodio de la Temporada 1");
      ctx.emit({ type: "patch", seriesId: sid });
      const where = target ? ` en ${seasonLabel(target)} como ${episodeLabel(n, seasons)}` : "";
      return `Episodio ${n.code} creado (id ${n.id})${where}${n.is_start ? " [INICIO]" : ""}${n.is_ending ? " [FINAL]" : ""}.${notes.length ? ` ${notes.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(". ")}.` : ""}`;
    },
  }),

  def({
    name: "update_episode",
    description:
      "Actualiza un episodio (título, resumen, marca de inicio/final, cliffhanger, " +
      "localización dominante, temporada/acto y número dentro de ella, posición en el lienzo). " +
      "Para moverlo de temporada pasa `season` (y opcionalmente `episode_number`). El proveedor/modelo/resolución/ratio de " +
      "producción son SOLO de cada plano (plan_shots los estampa al crearlo); este episodio ya no " +
      "tiene ajustes de producción propios.",
    schema: z.object({
      node_id: z.string(),
      title: z.string().optional(),
      summary: z.string().optional(),
      is_start: z.boolean().optional(),
      is_ending: z.boolean().optional(),
      ending_label: z.string().optional(),
      cliffhanger: z.string().optional(),
      location: z.string().optional().describe("Nombre (exacto) de la localización DOMINANTE del episodio"),
      season: z.number().int().nonnegative().optional().describe("Temporada (lineal) o acto (interactiva); 0 = sin agrupar"),
      episode_number: z.number().int().positive().optional(),
      pos_x: z.number().optional(),
      pos_y: z.number().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { node_id, location, season, ...rest } = i;
      const patch: Record<string, unknown> = { ...rest };
      if (location !== undefined) {
        patch.location_id = (await ctx.repo.listLocations(sid)).find((l) => l.name === location)?.id ?? null;
      }
      let seasons = await ctx.repo.listSeasons(sid);
      if (season !== undefined) {
        const series = await ctx.repo.getSeries(sid);
        if (!series) return "No existe la serie activa.";
        seasons = await ensureSeasonStructure(ctx.repo, series);
        if (season === 0) {
          patch.season_id = null;
          patch.episode_number = null;
        } else {
          const kind = seasonKindFor(series.format);
          const target = findSeason(seasons, kind, { season });
          if (!target) return `No existe ${kind === "season" ? "la temporada" : "el acto"} ${season}. Créala antes con create_season.`;
          patch.season_id = target.id;
          if (rest.episode_number === undefined) {
            const node = await ctx.repo.getNode(node_id);
            patch.episode_number = node?.season_id === target.id ? node.episode_number : nextEpisodeNumber(target.id, await ctx.repo.listNodes(sid));
          }
        }
      }
      const n = await ctx.repo.updateNode(node_id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      return `Episodio ${episodeLabel(n, seasons)} actualizado.`;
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
