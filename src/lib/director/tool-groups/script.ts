/**
 * Tools del Director para la sala de guion (departamentos 2-3 del estudio cinematográfico).
 * Ver docs/estudio-cinematografico.md y skills/micro-series/references/06b-sala-de-guion.md.
 */
import { VOICE_FX } from "@/lib/voice-fx";
import { z } from "zod";
import { def, needSeries, type ToolDef } from "./shared";
import { validateScript, scriptHash, renderScript, reviewEpisodeScript } from "@/lib/script-room";
import { skillIdForSeries } from "@/lib/skills/loader";
import type { EpisodeScript, ScriptScene, ScriptBeat } from "@/lib/types";

const DIALOGUE_SCHEMA = z.object({
  speaker: z.string().describe("alias del personaje (Character.alias) o 'narrador'"),
  character_id: z.string().optional().describe("id del personaje (opcional, se resuelve desde el alias)"),
  text: z.string().describe("lo que dice, en el idioma de la serie"),
  delivery: z.string().optional().describe("cómo lo dice: susurra, grita, con rabia contenida…"),
  on_screen: z.boolean().describe("true = se ve a quien habla (con labios); false = voz en off (montaje)"),
  voice_fx: z.enum(VOICE_FX).optional().describe("Solo si en la historia esta frase se oye A TRAVÉS de un aparato o de una pared: radio, phone (teléfono), walkie, megaphone, intercom, muffled (a través de una pared o puerta). Es de la FRASE: la voz del personaje sigue siendo la suya y limpia. Omítelo en una frase normal."),
});

const BEAT_SCHEMA = z.object({
  id: z.string().optional().describe("id del beat (S1.B1, S1.B2…); se autogenera si falta"),
  action: z.string().describe("qué pasa, en presente y visible (lo que la cámara puede ver)"),
  dialogue: z.array(DIALOGUE_SCHEMA).optional().describe("frases del beat, en orden"),
  seconds: z.number().describe("segundos estimados del beat"),
  purpose: z.string().optional().describe("qué debe entender el espectador con este beat (por qué está aquí)"),
});

const CONTINUITY_STATE_SCHEMA = z.object({
  ref: z.string().describe("@alias del personaje, objeto o lugar"),
  kind: z.enum(["character", "prop", "location"]),
  state: z.string().describe("estado visible: 'corona en la cabeza', 'espada envainada', 'capa rota'"),
  look: z.string().optional().describe("vestuario (nombre del variant o 'default'), solo personajes"),
});

const SCENE_MUSIC_SCHEMA = z.object({
  cue_id: z.string().optional().describe("cue del kit (MusicCue.id); null = el montador lo elige por function"),
  function: z.string().describe("función dramática: calma, batalla, tension, revelacion, emocion, accion, misterio…"),
  mood: z.string().describe("matiz de esta escena: 'tensión que crece hasta el golpe final'"),
  intensity: z.number().int().min(1).max(5).describe("1 (muy suave) a 5 (máxima tensión/épica)"),
  silence_before: z.boolean().optional().describe("silencio antes de una revelación o de la frase gancho"),
  leitmotif_ids: z.array(z.string()).optional().describe("leitmotivs que deben sonar (Leitmotif.id)"),
});

const SCENE_SCHEMA = z.object({
  id: z.string().optional().describe("id de la escena (S1, S2…); se autogenera si falta"),
  order_index: z.number().int().optional().describe("orden de la escena (0-based); se autogenera si falta"),
  heading: z.string().describe("encabezado: 'EXT. VALLE DE LAS CENIZAS — AMANECER'"),
  location_id: z.string().optional().describe("id de la localización (SeriesLocation.id)"),
  time_of_day: z.string().optional().describe("momento del día: amanecer, mediodía, atardecer, noche…"),
  character_ids: z.array(z.string()).describe("ids de los personajes que aparecen en la escena"),
  objective: z.string().describe("qué quiere el personaje en esta escena"),
  conflict: z.string().describe("qué se lo impide"),
  change: z.string().describe("qué ha cambiado al acabar (si nada cambia, la escena sobra)"),
  audience_before: z.string().describe("lo que sabe el espectador al empezar la escena"),
  audience_after: z.string().describe("lo que sabe al acabar"),
  mysteries: z.array(z.string()).optional().describe("preguntas que se dejan abiertas A PROPÓSITO (no confusiones)"),
  beats: z.array(BEAT_SCHEMA).describe("beats de la escena, en orden"),
  duration_seconds: z.number().describe("presupuesto de tiempo de la escena (s)"),
  on_screen_text: z.string().optional().describe("rótulo de lugar/época, si lo hay (se incrusta en el montaje)"),
  ambience: z.string().optional().describe("ambiente continuo de la escena (montaje): 'viento en un valle de ceniza, cuervos lejanos'"),
  music: SCENE_MUSIC_SCHEMA.optional().describe("música de la escena (el montador elige el cue del kit)"),
  states_start: z.array(CONTINUITY_STATE_SCHEMA).optional().describe("estado de personajes/objetos al empezar la escena"),
  states_end: z.array(CONTINUITY_STATE_SCHEMA).optional().describe("estado de personajes/objetos al acabar la escena"),
});

const EPISODE_SCRIPT_SCHEMA = z.object({
  logline: z.string().describe("de qué va el episodio en una frase"),
  hook: z.string().describe("qué engancha en los primeros 3 s"),
  protagonist_goal: z.string().describe("qué quiere el protagonista en este episodio"),
  scenes: z.array(SCENE_SCHEMA).describe("escenas del episodio, en orden"),
  ending_hook: z.string().describe("gancho final (cliffhanger o decisión)"),
  target_duration_seconds: z.number().describe("duración objetivo del episodio (s)"),
});

export const SCRIPT_TOOLS: ToolDef[] = [
  def({
    name: "write_episode_script",
    description:
      "Escribe o reescribe el guion estructurado completo de un episodio (EpisodeScript): escenas con " +
      "objetivo, conflicto, cambio, beats, diálogo y lo que sabe el espectador. Es la fuente de verdad narrativa: " +
      "plan_shots planifica DESDE este guion. Lee `references/06b-sala-de-guion.md` antes de llamarla. " +
      "Valida y normaliza el guion: si hay errores bloqueantes, no lo guarda. Lo deja en estado 'draft'. " +
      "Cualquier cambio del guion tras aprobarlo lo vuelve a draft.",
    schema: EPISODE_SCRIPT_SCHEMA.extend({
      node_code: z.string().describe("código del episodio (E1, E2…)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;

      const series = await ctx.repo.getSeries(sid);
      const chars = await ctx.repo.listCharacters(sid);
      const locs = await ctx.repo.listLocations(sid);

      // Construir el EpisodeScript desde el input
      const scriptDoc: EpisodeScript = {
        version: 1,
        logline: i.logline,
        hook: i.hook,
        protagonist_goal: i.protagonist_goal,
        scenes: i.scenes.map((s, idx) => {
          const sceneId = s.id || `S${idx + 1}`;
          return {
            id: sceneId,
            order_index: idx,
            heading: s.heading,
            location_id: s.location_id ?? null,
            time_of_day: s.time_of_day ?? null,
            character_ids: s.character_ids,
            objective: s.objective,
            conflict: s.conflict,
            change: s.change,
            audience_before: s.audience_before,
            audience_after: s.audience_after,
            mysteries: s.mysteries ?? null,
            beats: s.beats.map((b, beatIdx) => {
              const beatId = b.id || `${sceneId}.B${beatIdx + 1}`;
              return {
                id: beatId,
                action: b.action,
                dialogue: b.dialogue?.map((d) => ({
                  speaker: d.speaker,
                  character_id: d.character_id ?? chars.find((c) => c.alias === d.speaker)?.id ?? null,
                  text: d.text,
                  delivery: d.delivery ?? null,
                  on_screen: d.on_screen,
                  voice_fx: d.voice_fx ?? null,
                })) ?? null,
                seconds: b.seconds,
                purpose: b.purpose ?? null,
              } as ScriptBeat;
            }),
            duration_seconds: s.duration_seconds,
            on_screen_text: s.on_screen_text ?? null,
            ambience: s.ambience ?? null,
            music: s.music ? { ...s.music, intensity: s.music.intensity as 1 | 2 | 3 | 4 | 5 } : null,
            states_start: s.states_start ?? null,
            states_end: s.states_end ?? null,
          };
        }),
        ending_hook: i.ending_hook,
        target_duration_seconds: i.target_duration_seconds,
        status: "draft",
        editor_report: null,
        approved_at: null,
        updated_at: new Date().toISOString(),
      };

      // Validar
      const validation = validateScript({
        script: scriptDoc,
        characters: chars,
        locations: locs,
        protagonist: series?.protagonist ?? null,
      });

      if (!validation.valid) {
        return `❌ Guion con errores bloqueantes:\n- ${validation.errors.map((e) => e.message).join("\n- ")}\n\nNo se ha guardado. Corrígelo y vuelve a llamar a write_episode_script.`;
      }

      const warnings = validation.warnings.map((w) => w.message);
      const normalized = validation.normalized!;

      // Renderizar a texto legible
      const scriptText = renderScript(normalized, chars);

      // Guardar
      await ctx.repo.updateNode(node.id, {
        script_doc: normalized,
        script: scriptText,
      });

      ctx.emit({ type: "patch", seriesId: sid });

      const warnBlock = warnings.length ? `\n\n⚠️ Avisos:\n- ${warnings.join("\n- ")}` : "";
      return `✅ Guion del episodio ${i.node_code} guardado en estado 'draft' (${normalized.scenes.length} escenas, ${normalized.target_duration_seconds} s).${warnBlock}\n\nSiguiente paso: llama a review_episode_script para que el editor lo revise.`;
    },
  }),

  def({
    name: "update_script_scene",
    description:
      "Actualiza una escena del guion estructurado de un episodio. Solo para retoques: si cambias la estructura " +
      "completa, usa write_episode_script. Vuelve el guion a 'draft' si estaba aprobado.",
    schema: SCENE_SCHEMA.extend({
      node_code: z.string().describe("código del episodio (E1, E2…)"),
      scene_id: z.string().describe("id de la escena a actualizar (S1, S2…)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node || !node.script_doc) return `El nodo ${i.node_code} no tiene guion estructurado. Usa write_episode_script primero.`;

      const chars = await ctx.repo.listCharacters(sid);
      const locs = await ctx.repo.listLocations(sid);
      const series = await ctx.repo.getSeries(sid);

      const scriptDoc = node.script_doc;
      const sceneIdx = scriptDoc.scenes.findIndex((s) => s.id === i.scene_id);
      if (sceneIdx === -1) return `La escena ${i.scene_id} no existe en el guion del episodio ${i.node_code}.`;

      // Actualizar la escena
      const updatedScene: ScriptScene = {
        id: i.scene_id,
        order_index: sceneIdx,
        heading: i.heading,
        location_id: i.location_id ?? null,
        time_of_day: i.time_of_day ?? null,
        character_ids: i.character_ids,
        objective: i.objective,
        conflict: i.conflict,
        change: i.change,
        audience_before: i.audience_before,
        audience_after: i.audience_after,
        mysteries: i.mysteries ?? null,
        beats: i.beats.map((b, beatIdx) => {
          const beatId = b.id || `${i.scene_id}.B${beatIdx + 1}`;
          return {
            id: beatId,
            action: b.action,
            dialogue: b.dialogue?.map((d) => ({
              speaker: d.speaker,
              character_id: d.character_id ?? chars.find((c) => c.alias === d.speaker)?.id ?? null,
              text: d.text,
              delivery: d.delivery ?? null,
              on_screen: d.on_screen,
              voice_fx: d.voice_fx ?? null,
            })) ?? null,
            seconds: b.seconds,
            purpose: b.purpose ?? null,
          } as ScriptBeat;
        }),
        duration_seconds: i.duration_seconds,
        on_screen_text: i.on_screen_text ?? null,
        ambience: i.ambience ?? null,
        music: i.music ? { ...i.music, intensity: i.music.intensity as 1 | 2 | 3 | 4 | 5 } : null,
        states_start: i.states_start ?? null,
        states_end: i.states_end ?? null,
      };

      scriptDoc.scenes[sceneIdx] = updatedScene;
      scriptDoc.status = "draft";
      scriptDoc.editor_report = null;
      scriptDoc.approved_at = null;
      scriptDoc.updated_at = new Date().toISOString();

      // Validar
      const validation = validateScript({
        script: scriptDoc,
        characters: chars,
        locations: locs,
        protagonist: series?.protagonist ?? null,
      });

      if (!validation.valid) {
        return `❌ Guion con errores bloqueantes tras actualizar ${i.scene_id}:\n- ${validation.errors.map((e) => e.message).join("\n- ")}\n\nNo se ha guardado. Corrígelo y vuelve a llamar.`;
      }

      const warnings = validation.warnings.map((w) => w.message);
      const normalized = validation.normalized!;
      const scriptText = renderScript(normalized, chars);

      await ctx.repo.updateNode(node.id, {
        script_doc: normalized,
        script: scriptText,
      });

      ctx.emit({ type: "patch", seriesId: sid });

      const warnBlock = warnings.length ? `\n\n⚠️ Avisos:\n- ${warnings.join("\n- ")}` : "";
      return `✅ Escena ${i.scene_id} del episodio ${i.node_code} actualizada. Guion vuelto a 'draft'.${warnBlock}`;
    },
  }),

  def({
    name: "review_episode_script",
    description:
      "Lanza el editor de guion a ciegas: lee SOLO el guion (sin la biblia) y devuelve un informe de " +
      "comprensión. Dice qué entiende un espectador nuevo y marca cada '¿por qué pasa esto?' sin respuesta. " +
      "Guarda el informe en el guion y pone el status en 'in_review'. Lee `references/06c-editor-de-guion.md` " +
      "antes de llamarla.",
    schema: z.object({
      node_code: z.string().describe("código del episodio (E1, E2…)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node || !node.script_doc) return `El nodo ${i.node_code} no tiene guion estructurado. Usa write_episode_script primero.`;

      const series = await ctx.repo.getSeries(sid);
      const chars = await ctx.repo.listCharacters(sid);
      const skillId = skillIdForSeries(series);

      const scriptDoc = node.script_doc;
      const hash = scriptHash(scriptDoc);

      // Si ya hay un informe con este hash, no hace falta revisar de nuevo
      if (scriptDoc.editor_report?.hash === hash) {
        const verdict = scriptDoc.editor_report.verdict === "approve" ? "✅ Aprobar" : "⚠️ Revisar";
        const blockers = scriptDoc.editor_report.findings.filter((f) => f.severity === "blocker").length;
        const warnings = scriptDoc.editor_report.findings.filter((f) => f.severity === "warning").length;
        return `El guion del episodio ${i.node_code} ya tiene un informe del editor (${verdict}, ${blockers} blockers, ${warnings} warnings). No hace falta revisar de nuevo.`;
      }

      // (Sin step_start propio: el runner ya abre y cierra el paso de esta tool. Uno con otro id se
      // quedaba girando para siempre en el chat, como si el editor siguiera revisando.)

      const report = await reviewEpisodeScript({
        script: scriptDoc,
        characters: chars,
        skillId,
      });

      if (!report) {
        return `⚠️ No se pudo revisar el guion del episodio ${i.node_code} (LLM no disponible o fallo de llamada). El guion sigue en 'draft'.`;
      }

      scriptDoc.editor_report = report;
      scriptDoc.status = "in_review";
      scriptDoc.updated_at = new Date().toISOString();

      const scriptText = renderScript(scriptDoc, chars);

      await ctx.repo.updateNode(node.id, {
        script_doc: scriptDoc,
        script: scriptText,
      });

      ctx.emit({ type: "patch", seriesId: sid });

      const verdict = report.verdict === "approve" ? "✅ Aprobar" : "⚠️ Revisar";
      const blockers = report.findings.filter((f) => f.severity === "blocker").length;
      const warningsCount = report.findings.filter((f) => f.severity === "warning").length;

      let summary = `${verdict} · Informe del editor del episodio ${i.node_code}:\n\n`;
      summary += `**Lo que entiende el espectador:**\n${report.viewer_summary}\n\n`;

      if (report.confusions.length) {
        summary += `**Confusiones (preguntas sin respuesta):**\n- ${report.confusions.join("\n- ")}\n\n`;
      }

      if (report.findings.length) {
        summary += `**Hallazgos (${blockers} blockers, ${warningsCount} warnings):**\n`;
        for (const f of report.findings) {
          const icon = f.severity === "blocker" ? "🚫" : "⚠️";
          const loc = f.scene_id ? ` [${f.scene_id}${f.beat_id ? `/${f.beat_id}` : ""}]` : "";
          summary += `${icon}${loc} ${f.message}${f.fix ? ` → ${f.fix}` : ""}\n`;
        }
      }

      if (report.verdict === "approve" && blockers === 0) {
        summary +=
          `\nEl editor recomienda aprobar. Llama a approve_episode_script para aprobar y poder planificar los planos. ` +
          `Si quieres aplicar alguna de estas notas menores, aplícala y aprueba SIN volver a llamar a ` +
          `review_episode_script: el editor lee a ciegas y siempre encuentra algún detalle nuevo, así que ` +
          `re-revisar tras retoques menores es un bucle. Solo se vuelve a revisar tras arreglar blockers.`;
      } else {
        summary += `\nEl editor recomienda revisar. Corrige los hallazgos con update_script_scene o write_episode_script, y vuelve a revisar.`;
      }

      return summary;
    },
  }),

  def({
    name: "approve_episode_script",
    description:
      "Aprueba el guion estructurado de un episodio. Solo si el último informe del editor es 'approve' y no " +
      "tiene blockers, O si el usuario confirma explícitamente seguir con hallazgos (en ese caso, díselo claro). " +
      "Una vez aprobado, plan_shots puede planificar los planos. Cualquier cambio del guion tras aprobarlo lo vuelve a draft.",
    schema: z.object({
      node_code: z.string().describe("código del episodio (E1, E2…)"),
      force: z.boolean().optional().describe("true para aprobar aunque el editor recomiende revisar (solo si el usuario lo confirma explícitamente)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node || !node.script_doc) return `El nodo ${i.node_code} no tiene guion estructurado. Usa write_episode_script primero.`;

      const chars = await ctx.repo.listCharacters(sid);
      const scriptDoc = node.script_doc;

      // Comprobar si hay informe del editor
      if (!scriptDoc.editor_report) {
        return `El guion del episodio ${i.node_code} no tiene informe del editor. Llama a review_episode_script primero.`;
      }

      const report = scriptDoc.editor_report;
      const blockers = report.findings.filter((f) => f.severity === "blocker").length;

      if (report.verdict === "revise" && blockers > 0 && !i.force) {
        return `⚠️ El guion del episodio ${i.node_code} tiene ${blockers} blocker(s) del editor. No se puede aprobar sin confirmar explícitamente con force:true (y el usuario debe estar de acuerdo).`;
      }

      if (report.verdict === "revise" && !i.force) {
        return `⚠️ El editor recomienda revisar el guion del episodio ${i.node_code} antes de aprobar. Si el usuario confirma seguir igualmente, llama con force:true.`;
      }

      scriptDoc.status = "approved";
      scriptDoc.approved_at = new Date().toISOString();
      scriptDoc.updated_at = scriptDoc.approved_at;

      const scriptText = renderScript(scriptDoc, chars);

      await ctx.repo.updateNode(node.id, {
        script_doc: scriptDoc,
        script: scriptText,
      });

      ctx.emit({ type: "patch", seriesId: sid });

      const warnBlock = i.force ? `\n\n⚠️ Aprobado con hallazgos del editor (el usuario lo confirmó).` : "";
      return `✅ Guion del episodio ${i.node_code} aprobado. Ya puedes llamar a plan_shots para planificar los planos desde este guion.${warnBlock}`;
    },
  }),
];
