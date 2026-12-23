/**
 * Bucle del Director: historia → LLM (streaming) → ejecutar tools → repetir hasta end_turn.
 * Emite el protocolo SSE v2 (`./events`) al navegador y persiste la conversación en el Repo.
 *
 * System prompt = núcleo (`./core`) + SKILL.md de la skill activa (`@/lib/skills/loader`) + datos de
 * la serie activa. Dedalo solo crea contenido con la skill `micro-series`: si no se puede cargar, es
 * un error de configuración y se propaga al usuario (evento `error`), sin fallback a ningún prompt anterior.
 */
import { getRepo, type Repo } from "@/lib/repo";
import { getLlm } from "./llm";
import { forgetRetiredTools } from "./retired-tools";
import { TOOLS, TOOLS_BY_NAME, unknownToolMessage, type ToolDef, type ToolContext } from "./tools";
import { DIRECTOR_CORE } from "./core";
import { loadSkill, skillIdForSeries } from "@/lib/skills/loader";
import { provisionalLabel, runningLabel, doneLabel, stepDetail, isHiddenStep } from "./step-labels";
import { trimHistory, type HistoryMsg } from "./history";
import { toolResetsApproval } from "./approval";
import { extractJobsMarker } from "./jobs-marker";
import { buildJobsReportBlock } from "./jobs-report";
import type { DirectorEvent, DirectorStatus } from "./events";
import { focusViewForTool, type FocusView } from "./studio-focus";
import type { Series } from "@/lib/types";
import { seasonsFactsBlock } from "@/lib/seasons";

interface RunArgs {
  /** Id del run (del hub): se emite en el evento `session` para que el cliente pueda cancelarlo. */
  runId: string;
  sessionId?: string | null;
  seriesId?: string | null;
  userText: string;
  emit: (ev: DirectorEvent) => void;
  signal?: AbortSignal;
}

/** Tope de llamadas al modelo por turno (freno ante bucles). Un turno normal de la sala de guion
 * (leer guía → escribir → revisar → retocar → revisar → aprobar → opciones) ya pasa de 8. */
const MAX_ITERS = 16;

type Msg = HistoryMsg;

/**
 * Garantiza que cada bloque `tool_use` de un mensaje del asistente tenga su `tool_result`
 * en el mensaje inmediatamente siguiente. Si un turno quedó interrumpido (el usuario escribió
 * otra cosa en vez de elegir una opción, el stream se cortó, o el usuario canceló a media tanda de
 * tools), el historial guardado tiene un `tool_use` colgado → la API de Anthropic devuelve 400. Aquí
 * inyectamos los `tool_result` sintéticos que falten, para que el prompt del usuario se procese igual.
 */
export function sanitizeHistory(msgs: Msg[]): Msg[] {
  return mergeConsecutiveUserMessages(dropOrphanToolResults(fillMissingToolResults(dropThinkingOnlyAssistant(forgetRetiredTools(msgs)))));
}


const isThinkingBlock = (b: unknown) => {
  const t = (b as Record<string, unknown> | null)?.type;
  return t === "thinking" || t === "redacted_thinking";
};

/** ¿El mensaje del asistente no tiene nada salvo razonamiento (o está vacío)? Pasa cuando la respuesta
 * agotó `max_tokens` pensando: no aporta nada al historial y la API no admite `cache_control` sobre él. */
export function isThinkingOnly(content: unknown): boolean {
  if (typeof content === "string") return content.trim() === "";
  return Array.isArray(content) && content.every(isThinkingBlock);
}

/** Quita los mensajes del asistente que solo contienen bloques `thinking` (ver `isThinkingOnly`). */
function dropThinkingOnlyAssistant(msgs: Msg[]): Msg[] {
  return msgs.filter((m) => m.role !== "assistant" || !isThinkingOnly(m.content));
}

/** Fusiona turnos de usuario seguidos (quedan así al quitar un mensaje del asistente intermedio). */
function mergeConsecutiveUserMessages(msgs: Msg[]): Msg[] {
  const toBlocks = (c: unknown): unknown[] => (Array.isArray(c) ? c : [{ type: "text", text: String(c ?? "") }]);
  const out: Msg[] = [];
  for (const m of msgs) {
    const prev = out[out.length - 1];
    if (prev && prev.role === "user" && m.role === "user") {
      out[out.length - 1] = { ...prev, content: [...toBlocks(prev.content), ...toBlocks(m.content)] } as Msg;
    } else {
      out.push(m);
    }
  }
  return out;
}

/**
 * Caso inverso: un `tool_result` cuyo `tool_use` no está en el mensaje del asistente inmediatamente
 * anterior (p. ej. se perdió ese mensaje al guardar) → la API devuelve 400 «unexpected tool_use_id».
 * Se convierte en texto (conserva la información para el Director) y, si el mensaje de usuario
 * resultante sigue a otro de usuario, se fusionan para no dejar dos turnos de usuario seguidos.
 */
function dropOrphanToolResults(msgs: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (const m of msgs) {
    const prev = out[out.length - 1];
    if (m.role !== "user" || !Array.isArray(m.content)) {
      out.push(m);
      continue;
    }
    const allowed = new Set(
      prev?.role === "assistant" && Array.isArray(prev.content)
        ? (prev.content as Array<Record<string, unknown>>).filter((b) => b?.type === "tool_use").map((b) => b.id as string)
        : [],
    );
    const blocks = (m.content as Array<Record<string, unknown>>).map((b) => {
      if (b?.type !== "tool_result" || allowed.has(b.tool_use_id as string)) return b;
      const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
      return { type: "text", text: `[Resultado de una herramienta de un turno anterior]\n${text}` };
    });
    if (prev?.role === "user" && !blocks.some((b) => b?.type === "tool_result")) {
      const prevBlocks = Array.isArray(prev.content) ? (prev.content as unknown[]) : [{ type: "text", text: String(prev.content) }];
      out[out.length - 1] = { ...prev, content: [...prevBlocks, ...blocks] } as Msg;
    } else {
      out.push({ ...m, content: blocks });
    }
  }
  return out;
}

function fillMissingToolResults(msgs: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    out.push(m);
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;

    const toolUseIds = (m.content as Array<Record<string, unknown>>)
      .filter((b) => b?.type === "tool_use")
      .map((b) => b.id as string);
    if (toolUseIds.length === 0) continue;

    const next = msgs[i + 1];
    const nextResults =
      next && next.role === "user" && Array.isArray(next.content)
        ? (next.content as Array<Record<string, unknown>>).filter((b) => b?.type === "tool_result")
        : [];
    const covered = new Set(nextResults.map((b) => b.tool_use_id as string));
    const missing = toolUseIds.filter((id) => !covered.has(id));
    if (missing.length === 0) continue;

    const synthetic = missing.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: "(sin resultado: el turno se interrumpió y el usuario continuó con otra cosa)",
    }));

    if (nextResults.length > 0) {
      // Fusiona con los tool_result existentes del siguiente mensaje y consúmelo.
      out.push({ role: "user", content: [...synthetic, ...(next.content as unknown[])] });
      i++;
    } else {
      // No hay mensaje de resultados: inserta uno sintético justo después del asistente.
      out.push({ role: "user", content: synthetic });
    }
  }
  return out;
}

// Gate de aprobación del storyboard (qué tools resetean `storyboard_approved_at` a null al tener
// éxito): ver `./approval.ts` — compartido con la ruta HTTP que ejecuta tools desde la UI.

const loggedMissingTools = new Set<string>();

/** Si la skill trae `tools`, expone solo esas (ignora nombres que aún no existan, lo avisa una vez). */
function filterTools(manifestTools: string[] | undefined): ToolDef[] {
  if (!manifestTools || manifestTools.length === 0) return TOOLS;
  const allowed = new Set(manifestTools);
  for (const name of manifestTools) {
    if (!TOOLS_BY_NAME[name] && !loggedMissingTools.has(name)) {
      loggedMissingTools.add(name);
      console.warn(`[director] la skill pide la tool "${name}" pero todavía no existe en tools.ts (se ignora por ahora)`);
    }
  }
  const filtered = TOOLS.filter((t) => allowed.has(t.name));
  return filtered.length > 0 ? filtered : TOOLS;
}

/**
 * Bloque con los datos de la serie activa para la skill `micro-series`: guion base, estilo visual,
 * plan de episodios, ajustes de producción y estado del asistente (los campos nuevos de `Series` en
 * `src/lib/types.ts`), además de los básicos (título, logline, género…).
 */
function seriesFactsBlockExtended(series: Series | null): string {
  if (!series) return "";
  const lines: string[] = [];
  if (series.title) lines.push(`- Título: ${series.title}`);
  if (series.logline) lines.push(`- Logline: ${series.logline}`);
  if (series.synopsis) lines.push(`- Sinopsis: ${series.synopsis}`);
  if (series.genre) lines.push(`- Género: ${series.genre}`);
  if (series.tone) lines.push(`- Tono: ${series.tone}`);
  lines.push(`- Formato: ${series.format === "linear" ? "serie lineal (por temporadas)" : "film interactivo (con decisiones y varios finales; sin temporadas)"}`);
  if (series.language) lines.push(`- Idioma: ${series.language}`);
  if (series.age_rating) lines.push(`- Clasificación por edad: ${series.age_rating}`);
  if (series.era) lines.push(`- Época/ambientación: ${series.era}`);
  if (series.protagonist) lines.push(`- Protagonista: ${series.protagonist}`);
  if (series.protagonist_desire) lines.push(`- Qué quiere el/la protagonista: ${series.protagonist_desire}`);
  if (series.secret) lines.push(`- Secreto: ${series.secret}`);
  if (series.clues?.length) lines.push(`- Pistas: ${series.clues.join(" · ")}`);
  if (series.truth) lines.push(`- Verdad final: ${series.truth}`);
  if (series.visual_style) lines.push(`- Estilo visual (compilado): ${series.visual_style}`);
  if (series.visual_style_spec) {
    const vs = series.visual_style_spec;
    lines.push(
      `- Estilo visual estructurado: medium=${vs.medium}; palette=${vs.palette}; light=${vs.light}; ` +
        `texture=${vs.texture}; identity=${vs.identity}` +
        `${vs.era_world ? `; era_world=${vs.era_world}` : ""}${vs.avoid ? `; avoid=${vs.avoid}` : ""}`,
    );
  }
  if (series.episode_count) lines.push(`- Episodios planificados${series.format === "linear" ? " (Temporada 1; ver «Temporadas»)" : ""}: ${series.episode_count}`);
  if (series.episode_duration_seconds) lines.push(`- Duración objetivo por episodio: ${series.episode_duration_seconds}s`);
  if (series.production_settings) {
    const ps = series.production_settings;
    lines.push(
      `- Producción: proveedor=${ps.provider}, modelo=${ps.model}, resolución=${ps.resolution}, ` +
        `aspect_ratio=${ps.aspect_ratio}, banda sonora=${ps.soundtrack?.enabled ? "activada" : "desactivada"}` +
        `${ps.soundtrack?.description ? ` (${ps.soundtrack.description})` : ""}`,
    );
  }
  if (series.wizard?.steps) {
    const steps = Object.entries(series.wizard.steps)
      .map(([k, v]) => `${k}:${v}`)
      .join(", ");
    if (steps) lines.push(`- Estado del asistente: ${steps}`);
  }
  lines.push(
    series.storyboard_approved_at
      ? `- Storyboard: APROBADO por el usuario el ${series.storyboard_approved_at} (generate_shot/generate_episode disponibles si además confirma el coste).`
      : `- Storyboard: NO aprobado todavía. generate_shot/generate_episode los rechazará: no los llames hasta que el usuario valide guion+episodios+planos y llames a approve_storyboard.`,
  );
  if (lines.length === 0) return "";
  return (
    `\n\n## Serie activa\n${lines.join("\n")}\n` +
    `Mantén TODO lo que escribas (guiones, diálogos, planos, imágenes) fiel a esto. Si el usuario cambia el ` +
    `rumbo, actualiza la serie con update_series en vez de ignorarlo.`
  );
}

/**
 * Construye el system prompt y la lista de tools activas para la serie actual. La skill es siempre
 * "micro-series" (o la que fije `series.skill`); si no se puede cargar, es un error de configuración
 * del proyecto y se propaga (el runner lo convierte en un evento `error` para el usuario).
 */
async function buildSystem(repo: Repo, seriesId: string | null): Promise<{ systemPrompt: string; tools: ToolDef[] }> {
  const series = seriesId ? await repo.getSeries(seriesId) : null;
  const skillId = skillIdForSeries(series);
  const { manifest, skillMd } = await loadSkill(skillId);
  // "Trabajos lanzados por ti" (ver `./jobs-report.ts`): se calcula UNA vez por turno (aquí), igual
  // que el resto del system prompt, para no re-marcar `reported_at` en cada una de las MAX_ITERS
  // llamadas al LLM de este mismo turno.
  const jobsReport = seriesId ? await buildJobsReportBlock(repo, seriesId) : "";
  const seasonsBlock = series
    ? seasonsFactsBlock(series, await repo.listSeasons(series.id), await repo.listNodes(series.id), await repo.listChoices(series.id))
    : "";
  const systemPrompt = `${DIRECTOR_CORE}\n\n${skillMd}${seriesFactsBlockExtended(series)}${seasonsBlock}${jobsReport}`;
  return { systemPrompt, tools: filterTools(manifest.tools) };
}

export async function runDirector({ runId, sessionId, seriesId, userText, emit, signal }: RunArgs): Promise<void> {
  const repo = getRepo();
  const llm = getLlm();

  // Sesión
  let session = sessionId ? await repo.getSession(sessionId) : null;
  if (!session) session = await repo.createSession({ series_id: seriesId ?? null, title: "Sesión del estudio" });
  emit({ type: "session", sessionId: session.id, seriesId: seriesId ?? session.series_id ?? null, runId });

  // Historial → formato Anthropic. Saneado (sin `tool_use` colgado) y recortado (presupuesto de contexto).
  const prior = await repo.listMessages(session.id);
  let messages: Msg[] = sanitizeHistory(
    prior.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content as unknown,
    })),
  );
  messages = trimHistory(messages);

  // Nuevo mensaje del usuario
  messages.push({ role: "user", content: userText });
  await repo.appendMessage(session.id, "user", userText);

  const ctx: ToolContext = {
    repo,
    state: { seriesId: seriesId ?? session.series_id ?? null },
    emit,
    actor: "director",
    signal,
    // Mensaje de usuario que ha disparado este turno: ver doc de `lastUserText` en `./tool-groups/shared.ts`.
    lastUserText: userText,
  };

  let totalCost = 0;
  let aborted = false;
  let lastStatus: DirectorStatus | null = null;
  const setStatus = (s: DirectorStatus) => {
    if (s === lastStatus) return;
    lastStatus = s;
    emit({ type: "status", status: s });
  };

  try {
    // System prompt + tools activas: se calculan UNA vez para todo el turno (hasta 8 llamadas), para
    // que el texto del sistema y el orden de las tools se mantengan estables entre llamadas (cache hit).
    // Si la skill no se puede cargar, lanza: lo captura el catch de abajo y se emite como `error`.
    const { systemPrompt, tools: activeTools } = await buildSystem(repo, ctx.state.seriesId);

    let lastFocus: FocusView | null = null;
    // true mientras la última vuelta terminó con tools ejecutadas: si el bucle se acaba así, el modelo
    // no ha podido contar el resultado y el turno se cerraría en silencio.
    let pendingToolResults = false;
    for (let iter = 0; iter < MAX_ITERS; iter++) {
      pendingToolResults = false;
      if (signal?.aborted) {
        aborted = true;
        break;
      }

      let result;
      try {
        result = await llm.streamTurn({
          system: systemPrompt,
          messages,
          tools: activeTools,
          onStatus: setStatus,
          onText: (t) => emit({ type: "text", text: t }),
          onToolStart: (call) => {
            // Lleva al usuario a la pestaña de lo que el Director empieza a crear (una vez por cambio de
            // sección: si el usuario cambia de pestaña a mano, no se le vuelve a mover por la misma).
            const view = focusViewForTool(call.name);
            if (view && view !== lastFocus) {
              lastFocus = view;
              emit({ type: "focus", view });
            }
            if (!isHiddenStep(call.name)) emit({ type: "step_start", id: call.id, label: provisionalLabel(call.name) });
          },
          onToolReady: (call) => !isHiddenStep(call.name) && emit({ type: "step_update", id: call.id, label: runningLabel(call.name, call.input) }),
          signal,
        });
      } catch (e) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }
        throw e;
      }

      totalCost += result.costUsd;

      // Respuesta que agotó `max_tokens` solo razonando: no hay texto ni tools que guardar. No se
      // persiste (rompería el historial) y se avisa al usuario en vez de quedarse callado.
      if (isThinkingOnly(result.content)) {
        console.warn(`[director] respuesta sin contenido (stop_reason=${result.stopReason}): se descarta`);
        emit({
          type: "text",
          text:
            result.stopReason === "max_tokens"
              ? "Me he quedado sin espacio de respuesta mientras lo pensaba. Pídemelo por partes (p. ej. un episodio cada vez) y sigo."
              : "No he llegado a responder. ¿Me lo repites?",
        });
        break;
      }

      // Guarda el turno del asistente (bloques crudos: preserva thinking para continuidad)
      messages.push({ role: "assistant", content: result.content });
      await repo.appendMessage(session.id, "assistant", result.content);

      if (result.toolCalls.length === 0) break;
      if (signal?.aborted) {
        aborted = true;
        break;
      }

      // Ejecuta las tools y responde con tool_result. Si cancelan a media tanda, para ENTRE tools:
      // las que ya corrieron se guardan con su resultado; las que no llegaron a ejecutarse se quedan
      // como tool_use sin respuesta (sanitizeHistory las resuelve en el siguiente turno).
      setStatus("working");
      const toolResults: Array<Record<string, unknown>> = [];
      for (const call of result.toolCalls) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }
        const tool = TOOLS_BY_NAME[call.name];
        let summary = "";
        let ok = true;
        const t0 = Date.now();
        try {
          if (!tool) throw new Error(unknownToolMessage(call.name));
          summary = await tool.run(call.input, ctx);
        } catch (e) {
          ok = false;
          summary = `Error: ${(e as Error).message}`;
        }
        const durationMs = Date.now() - t0;
        console.log(`[director] tool ${call.name} → ${ok ? "ok" : "ERROR"} en ${(durationMs / 1000).toFixed(1)}s`);
        // Si esta tool creó la serie (la conversación empezó sin serie), vincula la sesión a ella para
        // que el hilo se restaure al reabrir el proyecto.
        if (ctx.state.seriesId && !session.series_id) {
          await repo.linkSessionToSeries(session.id, ctx.state.seriesId);
          session = { ...session, series_id: ctx.state.seriesId };
        }
        // Gate de aprobación del storyboard (sección 2 de la spec): si esta tool tocó guion/episodios/
        // biblia/producción tras una aprobación ya dada, la resetea para que el usuario revalide.
        if (ok && ctx.state.seriesId && toolResetsApproval(call.name, call.input)) {
          const s = await repo.getSeries(ctx.state.seriesId);
          if (s?.storyboard_approved_at) {
            await repo.updateSeries(ctx.state.seriesId, { storyboard_approved_at: null });
          }
        }
        // La marca oculta de jobs (si la tool encoló alguno) no debe verse en el detalle del paso:
        // se retira para el `detail`, pero se mantiene en `summary` (lo que se guarda como tool_result)
        // para que `api/series/[id]/chat` pueda reconstruir la misma tarjeta al recargar la página.
        const { text: cleanSummary, jobs } = extractJobsMarker(summary);
        if (!isHiddenStep(call.name)) emit({ type: "step_end", id: call.id, ok, label: doneLabel(call.name, call.input, ok), detail: stepDetail(call.name, cleanSummary, ok), durationMs });
        if (jobs) emit({ type: "jobs", id: call.id, job_ids: jobs.job_ids, batch_id: jobs.batch_id });
        toolResults.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: summary,
          ...(ok ? {} : { is_error: true }),
        });
      }

      if (toolResults.length > 0) {
        const toolMsg = { role: "user" as const, content: toolResults };
        messages.push(toolMsg);
        await repo.appendMessage(session.id, "user", toolResults);
        pendingToolResults = true;
      }
      if (aborted) break;
    }

    // Tope de vueltas alcanzado justo después de ejecutar tools: avisa (y lo guarda en el historial)
    // en vez de dejar al usuario mirando un chat parado.
    if (pendingToolResults && !aborted) {
      const text =
        "He encadenado muchos pasos seguidos y me paro aquí para no alargar el turno. " +
        "Lo hecho está guardado; dime «continúa» y sigo donde lo dejé.";
      console.warn(`[director] tope de ${MAX_ITERS} vueltas alcanzado con tools pendientes de contar`);
      emit({ type: "text", text });
      const msg = [{ type: "text", text }];
      messages.push({ role: "assistant", content: msg });
      await repo.appendMessage(session.id, "assistant", msg);
    }

    if (totalCost > 0) {
      await repo.addSessionCost(session.id, totalCost);
      emit({ type: "cost", usd: totalCost });
    }
    if (aborted) emit({ type: "cancelled" });
    emit({ type: "done", seriesId: ctx.state.seriesId });
  } catch (e) {
    emit({ type: "error", message: (e as Error).message });
    emit({ type: "done", seriesId: ctx.state.seriesId });
  }
}
