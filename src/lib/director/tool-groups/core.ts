/**
 * Núcleo: tools válidas en cualquier fase (estado del asistente, overview, opciones, referencias de la
 * skill) + Paso 1 (idea y guion). Ver `skills/micro-series/references/tools.md` → "Núcleo" y "Paso 1".
 */
import { z } from "zod";
import { readSkillReference, skillIdForSeries } from "@/lib/skills/loader";
import type { WizardStepId, WizardStepStatus, Shot, Character, SeriesGraph } from "@/lib/types";
import { def, needSeries, type ToolDef } from "./shared";
import { shotsMissingLookSheets, resolveEffectiveProduction } from "@/lib/production";
import { checkVoiceReferences } from "@/lib/r2v/validator";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { convertSeasonKind, ensureSeasonStructure } from "@/lib/seasons-store";

const WIZARD_STEPS: [WizardStepId, ...WizardStepId[]] = [
  "idea", "visual_style", "characters", "locations", "props", "episodes", "production", "cover",
];
const WIZARD_STATUSES: [WizardStepStatus, ...WizardStepStatus[]] = ["pending", "in_progress", "completed", "skipped"];

/**
 * Personajes que hablan en un plano (diálogo, o narración de un personaje "narrator"): mismo criterio
 * que el gate de voz de `generate_shot`/`generate_episode` (`shots.ts`), duplicado aquí (sin cruzar
 * imports entre grupos de tools) para la checklist.
 */
function shotSpeakers(shot: Shot, g: SeriesGraph): Character[] {
  const ids = new Set(
    g.lines
      .filter((l) => l.shot_id === shot.id && !!l.character_id)
      .filter((l) => l.kind === "dialogue" || g.characters.find((c) => c.id === l.character_id)?.kind === "narrator")
      .map((l) => l.character_id as string),
  );
  return g.characters.filter((c) => ids.has(c.id));
}

export const CORE_TOOLS: ToolDef[] = [
  def({
    name: "create_series",
    description:
      "Crea una microserie nueva y la deja como serie activa. Llámala al empezar una obra nueva, " +
      "cuando el usuario describe la idea. Pon un título provisional si no lo ha dado. `format` y " +
      "`language` quedan con un valor por defecto solo para poder guardar algo: NO los des por " +
      "decididos. Confírmalos con el usuario en el paso 1 (dos preguntas, una por turno, con " +
      "present_options) y regístralos con set_series_format_and_language antes de cerrar ese paso.",
    schema: z.object({
      title: z.string().describe("Título de la serie"),
      logline: z.string().optional().describe("Una frase gancho"),
      synopsis: z.string().optional(),
      genre: z.string().optional().describe("p.ej. thriller romántico, terror, comedia"),
      tone: z.string().optional(),
      format: z.enum(["interactive", "linear"]).optional().describe("interactive = con ramificaciones y finales"),
      language: z.string().optional().describe("código, p.ej. es-ES"),
      visual_style: z.string().optional().describe(
        "Ancla de época/vestuario/estética si ya se conoce (texto libre). Normalmente se fija mejor en " +
          "el paso 2 con set_visual_style; usa esto solo si el usuario ya lo ha descrito de entrada.",
      ),
    }),
    async run(i, ctx) {
      const s = await ctx.repo.createSeries({
        title: i.title, type: "serie", logline: i.logline, synopsis: i.synopsis, genre: i.genre,
        tone: i.tone, format: i.format ?? "interactive", language: i.language ?? "es-ES", status: "writing",
        visual_style: i.visual_style ?? null,
        skill: "micro-series",
      });
      ctx.state.seriesId = s.id;
      ctx.emit({ type: "patch", seriesId: s.id });
      return (
        `Serie creada: "${s.title}" (id ${s.id}). Es ahora la serie activa. Formato (${s.format}) e ` +
        `idioma (${s.language}) son valores por defecto, PENDIENTES de confirmar con el usuario: ` +
        "pregúntaselos en el paso 1, uno por turno con present_options, y guarda su respuesta con " +
        "set_series_format_and_language antes de marcar el paso \"idea\" como completed."
      );
    },
  }),

  def({
    name: "import_script",
    description:
      "Extrae el texto de un guion adjunto para poder analizarlo y usarlo en save_series_script. " +
      "Admite una URL pública de un .txt/.md, o el texto ya pegado por el usuario. Para pdf/docx, de " +
      "momento pide al usuario que pegue el texto directamente (no hay extractor todavía).",
    schema: z.object({
      url: z.string().url().optional().describe("URL https pública del archivo (.txt o .md)"),
      text: z.string().optional().describe("Texto ya disponible (p. ej. pegado por el usuario) a devolver tal cual"),
    }),
    async run(i) {
      if (i.text) return `Texto del guion (${i.text.length} caracteres):\n\n${i.text}`;
      if (!i.url) return "⚠️ Pasa `url` (del archivo) o `text` (si ya tienes el contenido pegado).";
      const lower = i.url.toLowerCase();
      if (!(lower.endsWith(".txt") || lower.endsWith(".md"))) {
        return (
          "⚠️ Solo puedo leer directamente .txt y .md. Para PDF o DOCX, pide al usuario que pegue el " +
          "texto del guion en el chat y vuelve a llamar a save_series_script con ese texto."
        );
      }
      try {
        const res = await fetch(i.url);
        if (!res.ok) return `⚠️ No se pudo descargar ${i.url} (HTTP ${res.status}).`;
        const text = await res.text();
        return `Texto del guion (${text.length} caracteres):\n\n${text}`;
      } catch (e) {
        return `⚠️ Error al descargar el guion: ${(e as Error).message}`;
      }
    },
  }),

  def({
    name: "save_series_script",
    description:
      "Guarda el guion base completo de la serie activa: título, logline, sinopsis, protagonista y su " +
      "deseo, secreto, pistas, verdad, género, tono y época. Es el cierre del paso 1. Lee antes " +
      "`references/01-idea-y-guion.md` si no lo has hecho.",
    schema: z.object({
      title: z.string().optional(),
      logline: z.string().optional(),
      synopsis: z.string().optional(),
      genre: z.string().optional(),
      tone: z.string().optional(),
      language: z.string().optional(),
      protagonist: z.string().optional().describe("Nombre y una frase de quién es el protagonista"),
      protagonist_desire: z.string().optional().describe("Qué quiere conseguir el protagonista (motor de la trama)"),
      secret: z.string().optional().describe("El secreto que sostiene la intriga"),
      clues: z.array(z.string()).optional().describe("Pistas que se van revelando sobre el secreto"),
      truth: z.string().optional().describe("La verdad final que resuelve el secreto"),
      era: z.string().optional().describe("Época/ambientación de la serie"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { title, logline, synopsis, genre, tone, language, ...scriptFields } = i;
      const s = await ctx.repo.updateSeries(sid, {
        ...(title !== undefined ? { title } : {}),
        ...(logline !== undefined ? { logline } : {}),
        ...(synopsis !== undefined ? { synopsis } : {}),
        ...(genre !== undefined ? { genre } : {}),
        ...(tone !== undefined ? { tone } : {}),
        ...(language !== undefined ? { language } : {}),
        ...scriptFields,
      });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Guion base guardado: "${s.title}". Protagonista: ${s.protagonist ?? "(sin fijar)"}. Secreto: ${s.secret ? "fijado" : "(sin fijar)"}.`;
    },
  }),

  def({
    name: "set_series_format_and_language",
    description:
      "Registra la respuesta EXPLÍCITA del usuario a las dos preguntas obligatorias del paso 1: si la " +
      "serie es interactiva o lineal, y en qué idioma está (diálogo, narración, títulos y texto en " +
      "pantalla). Llama a esta tool ÚNICAMENTE después de que el usuario haya respondido de verdad " +
      "(tras un present_options, o porque lo dijo con sus palabras) — nunca con un valor supuesto, " +
      "inferido del idioma en que te escribe, o el por defecto de create_series. Fija series.format " +
      "y/o series.language y marca cada uno como confirmado: set_wizard_step no deja cerrar el paso " +
      "\"idea\" mientras falte alguno.",
    schema: z.object({
      format: z.enum(["interactive", "linear"]).optional().describe("Respuesta explícita del usuario"),
      language: z.string().optional().describe("código, p.ej. es-ES, es-419, en-US — el que el usuario haya elegido"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      if (i.format === undefined && i.language === undefined) {
        return "⚠️ Pasa `format` y/o `language` con la respuesta real del usuario: esta tool no tiene valores por defecto.";
      }
      const series = await ctx.repo.getSeries(sid);
      // Antes de actualizar: el backend JSON devuelve el mismo objeto que luego modifica.
      const prevFormat = series?.format;
      const confirmed = { ...(series?.wizard?.confirmed ?? {}) };
      if (i.format !== undefined) confirmed.format = true;
      if (i.language !== undefined) confirmed.language = true;
      const s = await ctx.repo.updateSeries(sid, {
        ...(i.format !== undefined ? { format: i.format } : {}),
        ...(i.language !== undefined ? { language: i.language } : {}),
        wizard: { ...(series?.wizard ?? {}), steps: series?.wizard?.steps ?? {}, confirmed },
      });
      // Temporadas ↔ actos: una serie lineal se organiza en temporadas; un film interactivo, en actos.
      let converted = 0;
      if (i.format !== undefined && prevFormat && prevFormat !== i.format) {
        converted = await convertSeasonKind(ctx.repo, sid, i.format);
        await ensureSeasonStructure(ctx.repo, s);
      }
      ctx.emit({ type: "patch", seriesId: sid });
      const parts: string[] = [];
      if (i.format !== undefined) {
        parts.push(
          `formato ${s.format} (${s.format === "linear" ? "serie lineal: se organiza en temporadas" : "film interactivo: una sola obra, sin temporadas"})` +
            (converted ? `; ${converted} ${s.format === "linear" ? "actos pasan a temporadas" : "temporadas pasan a actos"}` : ""),
        );
      }
      if (i.language !== undefined) parts.push(`idioma ${s.language}`);
      return `Confirmado por el usuario: ${parts.join(" y ")}.`;
    },
  }),

  def({
    name: "update_series_script",
    description: "Modifica campos sueltos del guion base ya guardado (protagonista, deseo, secreto, pistas, verdad, época), sin tener que repetir los demás.",
    schema: z.object({
      protagonist: z.string().optional(),
      protagonist_desire: z.string().optional(),
      secret: z.string().optional(),
      clues: z.array(z.string()).optional(),
      truth: z.string().optional(),
      era: z.string().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.updateSeries(sid, i);
      ctx.emit({ type: "patch", seriesId: sid });
      return `Guion base actualizado para "${s.title}".`;
    },
  }),

  def({
    name: "update_series",
    description: "Actualiza campos generales de la serie activa (título, logline, sinopsis, género, tono, estado, estilo visual compilado).",
    schema: z.object({
      title: z.string().optional(),
      logline: z.string().optional(),
      synopsis: z.string().optional(),
      genre: z.string().optional(),
      tone: z.string().optional(),
      status: z.enum(["draft", "writing", "producing", "ready", "published"]).optional(),
      visual_style: z.string().optional().describe(
        "Texto compilado del estilo visual. Normalmente lo rellena set_visual_style; úsalo tú solo para ajustes puntuales.",
      ),
      pronunciations: z
        .array(z.object({ word: z.string().describe("como se escribe: «Callahan»"), say: z.string().describe("como debe sonar, escrito para la voz en español: «Cálajan»") }))
        .optional()
        .describe(
          "Diccionario de pronunciación de la serie (SUSTITUYE al anterior): nombres que la voz lee mal (un apellido " +
            "inglés con el acento en otra sílaba). Lo usan la voz en off del montaje y el diálogo del clip; subtítulos y guion no cambian.",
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
    description: "Fija la clasificación por edad de la serie activa (7+, 12+, 16+, 18+), según el contenido del guion.",
    schema: z.object({ age_rating: z.string().describe("Clasificación: '7+', '12+', '16+' o '18+'") }),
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
      "Devuelve el estado completo de la serie activa en JSON (guion, estilo, elementos, episodios, " +
      "decisiones, planos y ajustes). Úsalo para orientarte antes de editar, o cuando el usuario pregunta " +
      "cómo va la historia. No cambia nada.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const g = await ctx.repo.getGraph(sid);
      return JSON.stringify(g, null, 2);
    },
  }),

  def({
    name: "set_wizard_step",
    description:
      "Marca un paso del asistente (idea, visual_style, characters, locations, props, episodes, " +
      "production, cover) como in_progress, completed o skipped. Marca completed solo cuando el usuario " +
      "lo confirme (o te lo haya delegado explícitamente). El paso \"idea\" no se puede cerrar como " +
      "completed hasta que el usuario haya confirmado formato e idioma con set_series_format_and_language.",
    schema: z.object({
      step: z.enum(WIZARD_STEPS),
      status: z.enum(WIZARD_STATUSES),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      // Guarda de las preguntas obligatorias del paso 1 (formato e idioma, ver SKILL.md regla
      // nueva): solo se comprueba al TRANSICIONAR a completed, no si ya estaba completed (series
      // legacy, creadas antes de este campo, no se bloquean retroactivamente).
      const wasAlreadyCompleted = series?.wizard?.steps?.idea === "completed";
      if (i.step === "idea" && i.status === "completed" && !wasAlreadyCompleted) {
        const confirmed = series?.wizard?.confirmed ?? {};
        const missing: string[] = [];
        if (!confirmed.format) missing.push("el formato (interactiva o lineal)");
        if (!confirmed.language) missing.push("el idioma de la serie");
        if (missing.length) {
          return (
            `⚠️ Todavía no se puede cerrar el paso "idea": falta confirmar con el usuario ${missing.join(" y ")}. ` +
            "Pregúntaselo con present_options (una pregunta por turno) y guarda su respuesta con " +
            "set_series_format_and_language antes de volver a marcar este paso como completed."
          );
        }
      }
      const steps = { ...(series?.wizard?.steps ?? {}), [i.step]: i.status };
      await ctx.repo.updateSeries(sid, { wizard: { ...(series?.wizard ?? {}), steps, confirmed: series?.wizard?.confirmed } });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Paso "${i.step}" → ${i.status}.`;
    },
  }),

  def({
    name: "get_series_checklist",
    description:
      "Estado del asistente (paso actual y pasos completados) y lo que falta en cada fase: elementos " +
      "sin hoja de referencia, episodios sin continuidad/localización/cliffhanger, localizaciones creadas " +
      "pero no asignadas, clips sin generar, clips desfasados (stale) y cadenas de más de 4 clips. Úsalo al " +
      "empezar cada turno para saber dónde estás y qué proponer. No cambia nada ni gasta.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const g = await ctx.repo.getGraph(sid);
      if (!g) return "No hay serie activa.";

      const charsNoPrompt = g.characters.filter((c) => !c.locked_prompt).map((c) => c.name);
      // El narrador no tiene retrato ni hoja por diseño (sin identidad visual): no se incluye aquí.
      const charsNoPortrait = g.characters.filter((c) => c.kind !== "narrator" && !c.portrait_url).map((c) => c.name);
      const charsNoSheet = g.characters.filter((c) => c.kind !== "narrator" && !c.sheet_url).map((c) => c.name);
      const looksNoSheet = g.characters.flatMap((c) =>
        (c.wardrobe_variants ?? []).filter((v) => !v.sheet_url).map((v) => `${c.name} · ${v.name}`),
      );
      const shotsLookNoSheet = shotsMissingLookSheets(g).map((m) => `${m.node_code} plano ${m.shot_order}: ${m.character} · ${m.look}`);
      const locsNoPrompt = g.locations.filter((l) => !l.locked_prompt).map((l) => l.name);
      const locsNoImage = g.locations.filter((l) => !l.image_url).map((l) => l.name);
      const locsNoSheet = g.locations.filter((l) => !l.sheet_url).map((l) => l.name);
      const locsNoLayout = g.locations.filter((l) => l.sheet_url && !l.layout?.trim()).map((l) => l.name);
      const propsNoImage = g.props.filter((p) => !p.image_url).map((p) => p.name);
      const propsNoSheet = g.props.filter((p) => !p.sheet_url).map((p) => p.name);

      const usedLocIds = new Set<string>([
        ...g.nodes.map((n) => n.location_id).filter((x): x is string => !!x),
        ...g.shots.map((s) => s.location_id).filter((x): x is string => !!x),
      ]);
      const locsUnused = g.locations.filter((l) => !usedLocIds.has(l.id)).map((l) => l.name);

      const start = g.nodes.find((n) => n.is_start);
      const endings = g.nodes.filter((n) => n.is_ending);
      const nodesNoLocation = g.nodes.filter((n) => !n.location_id).map((n) => n.code);
      const nodesNoCliffhanger = g.nodes.filter((n) => !n.is_ending && !n.cliffhanger).map((n) => n.code);
      const nodesNoShots = g.nodes.filter((n) => !g.shots.some((s) => s.node_id === n.id)).map((n) => n.code);

      const shotsTotal = g.shots.length;
      const shotsDone = g.shots.filter((s) => s.clip_video_url).length;
      const shotsStale = g.shots.filter((s) => s.clip_stale).map((s) => s.id);

      // Planos con audio_mode:"references" cuyos hablantes no tienen voz utilizable por el modelo
      // elegido (mismo criterio que el gate de voz de generate_shot/generate_episode en shots.ts).
      const shotsVoiceNoRef: { node_code: string; shot_order: number; characters: string[] }[] = [];
      for (const shot of g.shots) {
        if (shot.audio_mode === "model") continue;
        const speakers = shotSpeakers(shot, g);
        if (!speakers.length) continue;
        // `checkVoiceReferences` espera la clave de `R2V_REGISTRY`, no el modelo nativo del plano: se
        // resuelve con `findR2VEntryByNativeModel` (si no hay entrada R2V, se deja el id nativo tal
        // cual, que tampoco coincidirá con nada y se trata, correctamente, como "sin soporte de voz").
        const effective = resolveEffectiveProduction(shot, g.series);
        const r2vEntry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
        const check = checkVoiceReferences({ modelId: r2vEntry?.id ?? effective.model, speakers });
        if (!check.ok) {
          const node = g.nodes.find((n) => n.id === shot.node_id);
          shotsVoiceNoRef.push({
            node_code: node?.code ?? shot.node_id,
            shot_order: shot.order_index,
            characters: [...new Set(check.issues.map((is) => is.character_name))],
          });
        }
      }

      // Cadenas de "continue" consecutivas (por nodo, en orden): avisa si alguna supera 4.
      const longChains: string[] = [];
      for (const n of g.nodes) {
        const shots = g.shots.filter((s) => s.node_id === n.id).sort((a, b) => a.order_index - b.order_index);
        let run = 0;
        for (const s of shots) {
          run = (s.transition ?? "continue") === "continue" ? run + 1 : 0;
          if (run > 4) { longChains.push(n.code); break; }
        }
      }

      const report = {
        asistente: g.series.wizard?.steps ?? {},
        // Solo mientras el paso 1 siga abierto: las series antiguas (paso ya cerrado) no lo arrastran.
        paso1_pendiente_confirmar:
          g.series.wizard?.steps?.idea === "completed"
            ? []
            : [
                ...(!g.series.wizard?.confirmed?.format ? ["formato (interactiva o lineal)"] : []),
                ...(!g.series.wizard?.confirmed?.language ? ["idioma de la serie"] : []),
              ],
        guion_base: {
          protagonista: g.series.protagonist ?? null,
          secreto: g.series.secret ?? null,
          verdad: g.series.truth ?? null,
        },
        estilo_visual: g.series.visual_style_spec ? "fijado" : "pendiente",
        personajes: { total: g.characters.length, sin_prompt_bloqueado: charsNoPrompt, sin_retrato: charsNoPortrait, sin_hoja: charsNoSheet, vestuarios_sin_hoja: looksNoSheet },
        localizaciones: { total: g.locations.length, sin_prompt_bloqueado: locsNoPrompt, sin_imagen: locsNoImage, sin_hoja: locsNoSheet, sin_disposicion_fija: locsNoLayout, creadas_sin_usar: locsUnused },
        objetos: { total: g.props.length, sin_imagen: propsNoImage, sin_hoja: propsNoSheet },
        episodios: {
          total: g.nodes.length, nodo_inicio: start?.code ?? null, finales: endings.map((e) => e.code),
          sin_localizacion: nodesNoLocation, sin_cliffhanger: nodesNoCliffhanger, sin_planos: nodesNoShots,
        },
        produccion: g.series.production_settings ? "ajustes guardados" : "pendiente",
        planos: {
          total: shotsTotal, con_clip: shotsDone, pendientes: shotsTotal - shotsDone, desfasados: shotsStale, aprobados: g.shots.filter((s) => s.approved_at && s.clip_video_url).length,
          cadenas_largas: longChains, vestuario_sin_hoja: shotsLookNoSheet, voz_sin_referencia: shotsVoiceNoRef,
        },
        portada: g.series.cover_url ? "generada" : "pendiente",
      };
      return JSON.stringify(report, null, 2) +
        "\n\nResume esto al usuario en lenguaje natural, celebra lo hecho y PROPÓN el siguiente paso concreto (o usa present_options si hay varios caminos).";
    },
  }),

  def({
    name: "read_skill_reference",
    description:
      "Carga el contenido de un archivo de `references/` (o `checklists/`, `examples/`) de la skill " +
      "activa, p. ej. `references/09-planificacion-clips.md`. Úsalo antes de cada fase nueva, según indica SKILL.md.",
    schema: z.object({ file: z.string().describe("ruta relativa a la carpeta de la skill, p. ej. references/03-personajes.md") }),
    async run(i, ctx) {
      const sid = ctx.state.seriesId;
      const series = sid ? await ctx.repo.getSeries(sid) : null;
      const skillId = skillIdForSeries(series);
      try {
        return await readSkillReference(skillId, i.file);
      } catch (e) {
        return `⚠️ No se pudo leer "${i.file}" de la skill ${skillId}: ${(e as Error).message}`;
      }
    },
  }),

  def({
    name: "present_options",
    description:
      "Enseña al usuario 2-4 opciones para que elija con un toque (decisiones de gusto: título, giro de " +
      "la trama, estilo visual, variantes de portada). Admite una imagen por opción (`image_url`, p. ej. " +
      "el catálogo de estilos o variantes de portada). Úsala en vez de describir alternativas en un párrafo. " +
      "Tras llamarla, termina el turno con una frase; la elección llega como el siguiente mensaje del usuario.",
    schema: z.object({
      question: z.string(),
      options: z
        .array(z.object({ label: z.string(), description: z.string().optional(), image_url: z.string().optional() }))
        .min(2)
        .max(4),
    }),
    async run(i, ctx) {
      ctx.emit({ type: "options", question: i.question, options: i.options });
      return "Opciones mostradas al usuario. Termina el turno con una frase; la elección llegará como siguiente mensaje.";
    },
  }),
];
