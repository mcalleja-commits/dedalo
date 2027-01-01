/**
 * Tools del Director: doblaje multidioma (ver `docs/doblaje-y-voces.md` y `references/19-doblaje.md`).
 *
 * Los clips se generan una vez. Para otro idioma: se traduce cada frase (LLM, céntimos), el usuario la
 * revisa, se genera la voz de cada personaje en ese idioma con ElevenLabs Voice Clone v4 desde su muestra (~0,003 $ por
 * frase; NUNCA se crean voces en ElevenLabs) y el montaje coloca esas voces donde estaba la original,
 * sobre el fondo del clip sin voz.
 *
 * - `create_dub`: añade el idioma y traduce todas las frases y rótulos (LLM, con confirmación del coste).
 * - `update_dub_line`: corrige a mano la traducción de una frase (queda `edited`; su toma, vieja).
 * - `generate_dub_voices` 💰: encola las tomas de voz que falten o hayan quedado viejas.
 * - `prepare_dub_sfx`: repone en el montaje los golpes del clip que sonaban bajo la voz (`dub_only`).
 * - `get_dub_status`: progreso por idioma y episodio.
 * - `delete_dub`: quita el idioma (traducciones, tomas, rótulos y renders de ese idioma).
 * `assemble_episode {language}` (montage.ts) renderiza el episodio en el idioma.
 */
import { z } from "zod";
import { def, needSeries, budgetCap, isConfirmationMessage, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import type { DialogueLine, MontageAmbience, Series, SeriesDub, Shot, StoryNode } from "@/lib/types";
import { VOICE_CLONE_ENGINE, VOICE_CLONE_TTS_MODEL } from "@/lib/providers/vulcano";
import {
  DUB_VOICE_COST_PER_LINE,
  activeDubJobsByLine,
  baseLang,
  canonicalLang,
  countDub,
  dubLineState,
  dubVoiceSample,
  isXttsLanguage,
  spokenLines,
  takeIsCurrent,
} from "@/lib/dub/text";
import { listSeriesDubs, patchLineTranslation, refreshDubStatus, setSeriesDub } from "@/lib/dub/store";
import type { Repo } from "@/lib/repo";

/** La serie con sus doblajes (filas `series_languages` role "dub") a mano, solo en memoria. */
export type SeriesWithDubs = Series & { dubs: SeriesDub[] };
export async function getSeriesWithDubs(repo: Repo, sid: string): Promise<SeriesWithDubs | null> {
  const series = await repo.getSeries(sid);
  return series ? { ...series, dubs: await listSeriesDubs(repo, sid) } : null;
}

// ───────────────────────── Comunes ─────────────────────────

const LANGUAGE = z
  .string()
  .min(2)
  .describe('Idioma del doblaje en BCP-47 (p. ej. "fr-FR", "en-US", "de-DE", "it-IT", "pt-BR"). Distinto del de la serie.');

/** Nombre del idioma en español para los mensajes ("fr-FR" → "francés (Francia)"). */
export function langLabel(code: string): string {
  try {
    return new Intl.DisplayNames(["es"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Valida el idioma de un doblaje NUEVO: BCP-47 válido, que lo hable el motor de voz clonada y que no sea el idioma de la
 * serie (misma lengua base: la voz clonada no cambia de acento, solo de lengua). Pura (test en dub-tools.test.ts).
 */
export function validateDubLanguage(code: string, seriesLanguage: string | null | undefined, existing: { lang: string }[] = []): { lang: string } | { error: string } {
  const lang = canonicalLang(code);
  if (!lang) return { error: `«${code}» no es un código de idioma válido (usa BCP-47, p. ej. "fr-FR").` };
  if (!isXttsLanguage(lang)) {
    return { error: `La voz clonada no habla ${langLabel(lang)} (${lang}). Idiomas posibles: inglés, español, francés, alemán, italiano, portugués, polaco, turco, ruso, neerlandés, checo, árabe, chino, japonés, húngaro, coreano e hindi.` };
  }
  if (baseLang(lang) === baseLang(seriesLanguage || "es-ES")) {
    return { error: `${langLabel(lang)} es el idioma de la serie (${seriesLanguage}): el original no se dobla.` };
  }
  const same = existing.find((d) => d.lang !== lang && baseLang(d.lang) === baseLang(lang));
  if (same) return { error: `Ya hay un doblaje en ${langLabel(same.lang)} (${same.lang}). Usa ese código o bórralo antes con delete_dub.` };
  return { lang };
}

/** El idioma de un doblaje YA creado (acepta "fr" si solo hay un fr-*). */
function findDub(series: SeriesWithDubs, code: string): string | null {
  const lang = canonicalLang(code) ?? code;
  const dubs = series.dubs;
  return dubs.find((d) => d.lang === lang)?.lang ?? (dubs.filter((d) => baseLang(d.lang) === baseLang(lang)).length === 1 ? dubs.find((d) => baseLang(d.lang) === baseLang(lang))!.lang : null);
}

function noDubError(series: SeriesWithDubs, code: string): ToolOutcome {
  const list = series.dubs.map((d) => d.lang).join(", ");
  return { status: "error", code: "no_dub", message: `No hay doblaje en ${code}.${list ? ` Doblajes de la serie: ${list}.` : " La serie no tiene doblajes: créalo con create_dub."}` };
}

const sortNodes = (nodes: StoryNode[]) =>
  nodes.slice().sort((a, b) => (a.episode_number ?? 1e9) - (b.episode_number ?? 1e9) || a.code.localeCompare(b.code, undefined, { numeric: true }));

/** «E1 · plano 3 · Bibo: "texto"» para listar frases en los mensajes. */
function describeLine(l: DialogueLine, nodes: StoryNode[], shots: Shot[], text?: string | null): string {
  const code = nodes.find((n) => n.id === l.node_id)?.code ?? "?";
  const shot = shots.find((s) => s.id === l.shot_id);
  const t = (text ?? l.text).slice(0, 70);
  return `${code}${shot ? ` · plano ${shot.order_index + 1}` : ""} · ${l.speaker ?? (l.kind === "narration" ? "Narrador" : "?")}: «${t}»`;
}

async function confirmGuard(ctx: ToolContext, cost: number): Promise<ToolOutcome | null> {
  if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, cost)) {
    return { status: "blocked", message: `No puedo hacerlo sin confirmación del usuario EN ESTE TURNO (coste ~$${cost.toFixed(3)}). Pregúntale y espera su respuesta.` };
  }
  return null;
}

// ───────────────────────── create_dub ─────────────────────────

const CREATE_DUB_SCHEMA = z.object({
  language: LANGUAGE,
  node_id: z.string().optional().describe("Solo este episodio (por defecto, todos)."),
  retranslate: z
    .boolean()
    .optional()
    .describe("true para volver a traducir también las frases ya traducidas (nunca las editadas a mano). Por defecto solo las que faltan o cuya frase original cambió."),
  dry_run: z.boolean().optional().describe("true para ver qué se traduciría y cuánto cuesta, sin llamar al LLM."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste de la traducción en este turno."),
});

/** Ejecuta en paralelo con un tope (traducir 10 episodios de uno en uno tardaba minutos). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const k = next++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

export async function runCreateDub(i: z.infer<typeof CREATE_DUB_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const existing = findDub(series, i.language);
  let lang: string;
  if (existing) lang = existing;
  else {
    const v = validateDubLanguage(i.language, series.language, series.dubs);
    if ("error" in v) return { status: "error", code: "invalid_language", message: v.error };
    lang = v.lang;
  }
  if (i.node_id) {
    const node = await ctx.repo.getNode(i.node_id);
    if (!node || node.series_id !== sid) return { status: "error", message: `Episodio ${i.node_id} no encontrado.` };
  }

  const { planDubTranslation, translateEpisode } = await import("@/lib/dub/translate");
  const plan = await planDubTranslation(ctx.repo, sid, lang, { node_id: i.node_id, retranslate: i.retranslate });
  const todo = plan.episodes.filter((e) => e.cost_usd > 0);
  // Ficha de la serie, temporadas y episodios (lo que ve el espectador fuera del vídeo): en la misma pasada.
  const { planSeriesMeta, translateSeriesMeta } = await import("@/lib/dub/translate-meta");
  const metaPlan = i.node_id ? null : await planSeriesMeta(ctx.repo, sid, lang, { retranslate: i.retranslate });
  const metaTodo = metaPlan?.todo.length ?? 0;
  const metaCost = metaPlan?.cost_usd ?? 0;
  const nLines = todo.reduce((s, e) => s + e.input.lines.filter((l) => l.translate).length, 0);
  const nTitles = todo.reduce((s, e) => s + e.input.titles.length, 0);
  const cost = Math.round((todo.reduce((s, e) => s + e.cost_usd, 0) + metaCost) * 1000) / 1000;
  const label = `${langLabel(lang)} (${lang})`;
  const noMontage = plan.episodes.filter((e) => !e.node.montage).map((e) => e.node.code);
  const warnings = noMontage.length
    ? [`${noMontage.join(", ")} sin montaje: sus rótulos se traducen cuando lo tengan (vuelve a llamar a create_dub; solo traduce lo que falte).`]
    : [];

  if (!plan.episodes.length && !metaPlan?.sources.length) {
    return { status: "error", code: "no_lines", message: "La serie no tiene frases ni rótulos que doblar todavía (planifica los clips primero)." };
  }
  if (!todo.length && !metaTodo) {
    if (!existing) await setSeriesDub(ctx.repo, sid, lang, { status: "text" });
    await refreshDubStatus(ctx.repo, sid, lang);
    ctx.emit({ type: "patch", seriesId: sid });
    return {
      status: "ok",
      message: `Doblaje en ${label}: todo está ya traducido (las frases editadas a mano se respetan). Revisa el texto y genera las voces con generate_dub_voices.`,
      warnings,
      data: { language: lang, episodes: [], cost_usd: 0 },
    };
  }

  const cap = budgetCap();
  if (cost > cap) return { status: "blocked", message: `La traducción costaría ~$${cost.toFixed(3)}, más que el tope ($${cap.toFixed(2)}).` };

  if (i.dry_run || !i.user_confirmed_cost) {
    const rows = todo.map((e) => `| ${e.node.code} | ${e.input.lines.filter((l) => l.translate).length} | ${e.input.titles.length} | ~$${e.cost_usd.toFixed(3)} |`);
    if (metaTodo) rows.push(`| Ficha, temporadas y episodios (${metaTodo} textos) | — | — | ~$${metaCost.toFixed(3)} |`);
    const table = ["| Episodio | Frases | Rótulos | Coste |", "|---|---|---|---|", ...rows, `| **Total** | **${nLines}** | **${nTitles}** | **~$${cost.toFixed(3)}** |`].join("\n");
    return {
      status: "needs_confirmation",
      message:
        `**Doblaje en ${label} · traducción**\n\n${table}\n\n` +
        `Se traduce con el LLM ajustando cada frase a lo que dura la original, y también la ficha de cara al portal (título adaptado, logline, sinopsis, temporadas y episodios). Después podrás revisar y corregir el texto antes de generar las voces (aparte, ~$${DUB_VOICE_COST_PER_LINE} por frase).`,
      cost_usd: cost,
      warnings,
      options: [
        { id: "yes", label: "Sí, traducir", input_patch: { user_confirmed_cost: true, dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  const guard = await confirmGuard(ctx, cost);
  if (guard) return guard;

  await setSeriesDub(ctx.repo, sid, lang, { status: "translating", error: null });
  ctx.emit({ type: "patch", seriesId: sid });
  const [results, meta] = await Promise.all([
    mapLimit(todo, 3, (e) => translateEpisode(ctx.repo, sid, lang, e)),
    metaTodo ? translateSeriesMeta(ctx.repo, sid, lang, { retranslate: i.retranslate }) : Promise.resolve(null),
  ]);
  const spent = results.reduce((s, r) => s + r.cost_usd, 0) + (meta?.cost_usd ?? 0);
  const errors = [...results.filter((r) => r.error).map((r) => `${r.code}: ${r.error}`), ...(meta?.error ? [`ficha: ${meta.error}`] : [])];
  const missing = results.filter((r) => r.missing.length).map((r) => `${r.code}: faltan ${r.missing.join(", ")}`);
  const translated = results.reduce((s, r) => s + r.translated, 0);
  const titles = results.reduce((s, r) => s + r.titles, 0);

  if (!translated && !titles && !meta?.translated && errors.length) {
    // Primero el coste (recalcula el estado con las frases) y después el fallo de la traducción, que manda.
    await setSeriesDub(ctx.repo, sid, lang, { status: "text" });
    await refreshDubStatus(ctx.repo, sid, lang, { addCostUsd: spent });
    await setSeriesDub(ctx.repo, sid, lang, { status: "failed", error: errors.join(" · ") });
    ctx.emit({ type: "patch", seriesId: sid });
    return { status: "error", code: "translation_failed", message: `No se pudo traducir a ${label}: ${errors.join(" · ")}` };
  }
  await setSeriesDub(ctx.repo, sid, lang, { status: "text", error: null });
  await refreshDubStatus(ctx.repo, sid, lang, { addCostUsd: spent });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message:
      `Doblaje en ${label}: ${translated} frase(s), ${titles} rótulo(s) y ${meta?.translated ?? 0} texto(s) de la ficha traducidos (~$${spent.toFixed(3)}). ` +
      `Para el portal falta la portada en este idioma (generate_dub_cover) y publicarlo (set_language_published). ` +
      `Enseña el texto al usuario para que lo revise (update_dub_line corrige una frase) y, cuando lo dé por bueno, genera las voces con generate_dub_voices.`,
    warnings: [...warnings, ...errors, ...missing.map((m) => `${m} (vuelve a llamar a create_dub para completarlas)`)],
    data: { language: lang, episodes: results, meta, cost_usd: spent },
  };
}

// ───────────────────────── update_dub_line ─────────────────────────

const UPDATE_DUB_LINE_SCHEMA = z.object({
  line_id: z.string().describe("Id de la frase (DialogueLine)."),
  language: LANGUAGE,
  text: z.string().min(1).describe("Traducción corregida, tal cual debe decirse (sin acotaciones). Entre trozos muy cortos, comas, no puntos."),
});

export async function runUpdateDubLine(i: z.infer<typeof UPDATE_DUB_LINE_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = findDub(series, i.language);
  if (!lang) return noDubError(series, i.language);
  const text = i.text.replace(/\s+/g, " ").trim();
  const line = (await ctx.repo.listLines(sid)).find((l) => l.id === i.line_id);
  if (!line) return { status: "error", message: `Frase ${i.line_id} no encontrada.` };
  const saved = await patchLineTranslation(ctx.repo, sid, line.id, lang, (prev, l) => {
    const next = { ...(prev ?? { status: "text" as const }), text, edited: true, source_text: prev?.source_text ?? l.text };
    // Mismo texto que el de su toma: la toma sigue valiendo. Si no, queda vieja hasta generar otra.
    next.status = takeIsCurrent(next) ? "voiced" : prev?.status === "voicing" ? "voicing" : "text";
    return next;
  });
  await refreshDubStatus(ctx.repo, sid, lang);
  ctx.emit({ type: "patch", seriesId: sid });
  const t = saved?.translations?.[lang];
  const stale = !!t?.audio_url && !takeIsCurrent(t);
  return {
    status: "ok",
    message: `Frase corregida en ${lang}: «${text}».${stale ? " Su toma de voz queda vieja: se rehace con generate_dub_voices." : ""}`,
    data: { line_id: line.id, language: lang, translation: t ?? null, stale_take: stale },
  };
}

// ───────────────────────── generate_dub_voices ─────────────────────────

const GENERATE_DUB_VOICES_SCHEMA = z.object({
  language: LANGUAGE,
  node_id: z.string().optional().describe("Solo este episodio (por defecto, todos)."),
  dry_run: z.boolean().optional().describe("true para ver el coste sin generar (el usuario debe aprobar el gasto)."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste de esta llamada en este turno."),
});

export async function runGenerateDubVoices(i: z.infer<typeof GENERATE_DUB_VOICES_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = findDub(series, i.language);
  if (!lang) return noDubError(series, i.language);
  const [nodesAll, shots, linesAll, characters, jobs] = await Promise.all([
    ctx.repo.listNodes(sid),
    ctx.repo.listShots(sid),
    ctx.repo.listLines(sid),
    ctx.repo.listCharacters(sid),
    ctx.repo.listJobs(sid),
  ]);
  if (i.node_id && !nodesAll.some((n) => n.id === i.node_id)) return { status: "error", message: `Episodio ${i.node_id} no encontrado.` };
  const nodes = sortNodes(nodesAll);
  const lines = spokenLines(linesAll.filter((l) => !i.node_id || l.node_id === i.node_id));
  const active = activeDubJobsByLine(jobs, lang);
  const state = (l: DialogueLine) => dubLineState(l.translations?.[lang], active.has(l.id));
  const untranslated = lines.filter((l) => state(l) === "untranslated");
  const pending = lines.filter((l) => ["text", "stale_take", "failed"].includes(state(l)));
  const inFlight = lines.filter((l) => state(l) === "voicing");
  const warnings: string[] = [];
  if (untranslated.length) warnings.push(`${untranslated.length} frase(s) sin traducir (no se generan): tradúcelas con create_dub.`);

  if (!pending.length) {
    const ids = inFlight.map((l) => active.get(l.id)!.id);
    return {
      status: "ok",
      message: inFlight.length
        ? `No hay voces nuevas que generar en ${lang}: ${inFlight.length} toma(s) ya en curso.`
        : `Todas las frases traducidas a ${lang} tienen su toma vigente.`,
      warnings,
      ...(ids.length ? { data: { job_ids: ids } } : {}),
    };
  }

  // Voz de cada frase: la muestra del personaje (o del narrador). Sin ella no se puede doblar.
  const samples = new Map<string, string>();
  const noVoice: string[] = [];
  for (const l of pending) {
    const v = dubVoiceSample(l, characters);
    if ("error" in v) noVoice.push(`${describeLine(l, nodes, shots, l.translations?.[lang]?.text)} → ${v.error}`);
    else samples.set(l.id, v.url);
  }
  if (noVoice.length) {
    return {
      status: "error",
      code: "missing_voices",
      message:
        `${noVoice.length} frase(s) no tienen de quién sacar la voz:\n- ${noVoice.slice(0, 20).join("\n- ")}` +
        `${noVoice.length > 20 ? `\n- … y ${noVoice.length - 20} más` : ""}\n\n` +
        `Confirma la voz de esos personajes en su ficha (design_character_voice + choose_character_voice) o asigna la frase a su personaje. Las voces NO se crean en ElevenLabs.`,
    };
  }

  const cost = Math.round(pending.length * DUB_VOICE_COST_PER_LINE * 1000) / 1000;
  const cap = budgetCap();
  if (cost > cap) return { status: "blocked", message: `Las voces costarían ~$${cost.toFixed(3)}, más que el tope ($${cap.toFixed(2)}).` };

  if (i.dry_run || !i.user_confirmed_cost) {
    const byNode = nodes
      .map((n) => ({ n, k: pending.filter((l) => l.node_id === n.id).length, stale: pending.filter((l) => l.node_id === n.id && state(l) !== "text").length }))
      .filter((x) => x.k > 0);
    const rows = byNode.map((x) => `| ${x.n.code} | ${x.k}${x.stale ? ` (${x.stale} a rehacer)` : ""} | ~$${(x.k * DUB_VOICE_COST_PER_LINE).toFixed(3)} |`);
    const table = ["| Episodio | Frases | Coste |", "|---|---|---|", ...rows, `| **Total** | **${pending.length}** | **~$${cost.toFixed(3)}** |`].join("\n");
    return {
      status: "needs_confirmation",
      message:
        `**Voces del doblaje en ${langLabel(lang)} (${lang})**\n\n${table}\n\n` +
        `Cada frase con la voz de su personaje (ElevenLabs Voice Clone v4 desde su muestra, sin crear voces). Cada toma se comprueba escuchándola y, si no dice el texto, se repite una vez (sin coste extra apreciable).`,
      cost_usd: cost,
      warnings,
      options: [
        { id: "yes", label: "Sí, generar", input_patch: { user_confirmed_cost: true, dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  const guard = await confirmGuard(ctx, cost);
  if (guard) return guard;

  const jobIds: string[] = [];
  for (const l of pending) {
    const t = l.translations![lang];
    const code = nodes.find((n) => n.id === l.node_id)?.code ?? "";
    const job = await ctx.repo.createJob({
      series_id: sid,
      node_id: l.node_id,
      kind: "narration",
      provider: "wiroai",
      model: VOICE_CLONE_TTS_MODEL,
      label: `Doblaje ${lang} · ${code} · ${l.speaker ?? "Narrador"}`,
      cost_usd: DUB_VOICE_COST_PER_LINE,
      target: { entity: "line_dub", id: l.id, slot: lang },
      payload: {
        prompt: t.text,
        reference_audio_urls: [samples.get(l.id)!],
        language_code: lang,
        engine: VOICE_CLONE_ENGINE,
        // Para `finalizeDubTake`: el texto de la toma (lo que queda en `voiced_text`) y el intento.
        dub_text: t.text,
        attempt: 1,
        prev_cost_usd: 0,
      },
    });
    jobIds.push(job.id);
    await patchLineTranslation(ctx.repo, sid, l.id, lang, (prev) => (prev ? { ...prev, status: "voicing", qa: null } : null));
  }
  await setSeriesDub(ctx.repo, sid, lang, { status: "voicing", error: null });
  ctx.emit({ type: "patch", seriesId: sid });
  { const { getEngine } = await import("@/lib/jobs/engine"); getEngine().kick(); }
  return {
    status: "ok",
    message: `${jobIds.length} toma(s) de voz en cola en ${lang}. Espera con wait_for_jobs([${jobIds.map((id) => `"${id}"`).join(", ")}]) y mira el resultado con get_dub_status.`,
    warnings,
    data: { job_ids: jobIds, language: lang },
  };
}

// ───────────────────────── prepare_dub_sfx ─────────────────────────

const PREPARE_DUB_SFX_SCHEMA = z.object({
  node_id: z.string().describe("ID del episodio."),
  language: LANGUAGE,
});

/**
 * Planos del montaje cuyo fondo sin voz perdió golpes que sonaban bajo una frase: los de `audio_stems`
 * del clip ACTUAL con `under_voice_events`, con sus golpes (s dentro del clip) y sus notas de sonido.
 * Pura (test en dub-tools.test.ts).
 */
export function dubSfxCandidates(
  montage: { clips: { shot_id: string; in: number; out: number; speed?: number | null }[] },
  shots: Pick<Shot, "id" | "order_index" | "clip_video_url" | "audio_stems" | "sound">[],
): { shot_id: string; order_index: number; hits: number[]; notes: string; from: number; to: number }[] {
  const out: { shot_id: string; order_index: number; hits: number[]; notes: string; from: number; to: number }[] = [];
  let t = 0;
  for (const c of montage.clips) {
    const sp = c.speed && c.speed > 0 ? c.speed : 1;
    const from = t;
    t += Math.max(0, (c.out - c.in) / sp);
    const shot = shots.find((s) => s.id === c.shot_id);
    const st = shot?.audio_stems;
    if (!shot || !st || st.clip_url !== shot.clip_video_url || !st.under_voice_events?.length) continue;
    const hits = Array.from(new Set(st.under_voice_events.map((e) => Math.round(e.at * 100) / 100))).sort((a, b) => a - b);
    out.push({ shot_id: shot.id, order_index: shot.order_index, hits, notes: (shot.sound ?? "").trim(), from: Math.round(from * 100) / 100, to: Math.round(t * 100) / 100 });
  }
  return out;
}

export async function runPrepareDubSfx(i: z.infer<typeof PREPARE_DUB_SFX_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = findDub(series, i.language);
  if (!lang) return noDubError(series, i.language);
  const node = await ctx.repo.getNode(i.node_id);
  if (!node || node.series_id !== sid) return { status: "error", message: `Episodio ${i.node_id} no encontrado.` };
  if (!node.montage) return { status: "error", message: `${node.code} no tiene montaje: móntalo primero (assemble_episode sin idioma).` };
  const shots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
  const candidates = dubSfxCandidates(node.montage, shots);
  const warnings: string[] = [];
  const withStems = shots.filter((s) => s.audio_stems && s.audio_stems.clip_url === s.clip_video_url).length;
  if (!candidates.length) {
    return {
      status: "ok",
      message: withStems
        ? `${node.code}: ningún clip tiene golpes bajo la voz que el fondo sin voz pierda. No hace falta reponer efectos.`
        : `${node.code}: los clips aún no tienen la voz separada del fondo (se hace al montar el original). Monta el episodio sin idioma y vuelve a llamar.`,
      data: { created: 0, kept: 0, removed: 0 },
    };
  }

  const { designSoundPrompts } = await import("@/lib/montage/sound-design");
  const prev = node.montage.ambience.filter((a) => a.dub_only);
  const items: MontageAmbience[] = [];
  let created = 0;
  let kept = 0;
  let costUsd = 0;
  for (const c of candidates) {
    const n = c.order_index + 1;
    if (!c.notes) {
      warnings.push(`Plano ${n}: ${c.hits.length} golpe(s) bajo la voz, pero el plano no describe su sonido (campo «sound»): no se repone. Descríbelo con update_shot y vuelve a llamar.`);
      continue;
    }
    const old = prev.find((a) => a.shot_id === c.shot_id && (a.source_text ?? "").trim() === c.notes && (a.hits ?? []).join(",") === c.hits.join(","));
    if (old) {
      items.push({ ...old, from: c.from, to: c.to });
      kept++;
      continue;
    }
    const shot = shots.find((s) => s.id === c.shot_id);
    const context = (shot?.timeline ?? []).map((b) => b.action).filter(Boolean).join(" ") || shot?.description || null;
    const p = await designSoundPrompts(c.notes, context);
    costUsd += p.costUsd;
    if (!p.impact) {
      warnings.push(`Plano ${n}: sus notas de sonido («${c.notes.slice(0, 50)}») no describen un impacto: no se repone (el ambiente de la escena lo cubre).`);
      continue;
    }
    const { nanoid } = await import("nanoid");
    items.push({
      id: nanoid(),
      kind: "shot_sfx",
      dub_only: true,
      // `manual`: se conserva al reconstruir el montaje mientras siga el plano (mergeMontageAssets).
      manual: true,
      shot_id: c.shot_id,
      scene_id: shot?.scene_id ?? null,
      from: c.from,
      to: c.to,
      start_anchor: { shot_id: c.shot_id, offset: 0 },
      end_anchor: { shot_id: c.shot_id, offset: 0 },
      hits: c.hits,
      prompt: p.impact,
      source_text: c.notes,
      gain_db: -6,
      asset: null,
    });
    created++;
  }

  const removed = prev.filter((a) => !items.some((x) => x.id === a.id)).length;
  const { withNodeLock } = await import("@/lib/jobs/targets");
  await withNodeLock(`node:${node.id}`, async () => {
    const fresh = await ctx.repo.getNode(node.id);
    if (!fresh?.montage) return;
    const ambience = [...fresh.montage.ambience.filter((a) => !a.dub_only), ...items];
    await ctx.repo.updateNode(node.id, { montage: { ...fresh.montage, ambience } });
  });
  ctx.emit({ type: "patch", seriesId: sid });
  const pendingAudio = items.filter((a) => !a.asset).length;
  return {
    status: "ok",
    message:
      `${node.code}: ${created} efecto(s) de doblaje nuevos, ${kept} conservado(s)${removed ? `, ${removed} quitado(s) (el clip cambió)` : ""}.` +
      (pendingAudio ? ` Sus audios se generan con generate_montage_audio (o al montar con assemble_episode).` : "") +
      (costUsd ? ` Diseño de sonido: ~$${costUsd.toFixed(3)}.` : ""),
    cost_usd: costUsd || undefined,
    warnings,
    data: { created, kept, removed, items: items.map((a) => ({ id: a.id, shot_id: a.shot_id, hits: a.hits, prompt: a.prompt })) },
  };
}

// ───────────────────────── get_dub_status ─────────────────────────

const GET_DUB_STATUS_SCHEMA = z.object({
  language: z.string().optional().describe("Solo este idioma (por defecto, todos los doblajes)."),
});

export async function runGetDubStatus(i: z.infer<typeof GET_DUB_STATUS_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  let series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const langs = i.language ? [findDub(series, i.language)].filter((x): x is string => !!x) : series.dubs.map((d) => d.lang);
  if (i.language && !langs.length) return noDubError(series, i.language);
  if (!langs.length) return { status: "ok", message: "La serie no tiene doblajes. Créalo con create_dub {language}.", data: { dubs: [] } };
  const [nodesAll, shots, lines, jobs] = await Promise.all([ctx.repo.listNodes(sid), ctx.repo.listShots(sid), ctx.repo.listLines(sid), ctx.repo.listJobs(sid)]);
  const nodes = sortNodes(nodesAll).filter((n) => spokenLines(lines.filter((l) => l.node_id === n.id)).length > 0);
  // Un job que falló en el proveedor no llega a guardar nada: el estado de la serie se pone al día aquí.
  for (const lang of langs) await refreshDubStatus(ctx.repo, sid, lang);
  series = (await getSeriesWithDubs(ctx.repo, sid)) ?? series;

  // Ficha / portada / publicación (lo que ve el espectador del portal fuera del vídeo).
  const [seasonsAll, choicesAll, translationsAll] = await Promise.all([ctx.repo.listSeasons(sid), ctx.repo.listChoices(sid), ctx.repo.listTranslations(sid)]);
  const { collectMetaSources, metaState, metaRef } = await import("@/lib/dub/translate-meta");
  const { coverIsStale } = await import("@/lib/i18n/languages");
  const metaSources = collectMetaSources(series, seasonsAll, nodesAll, choicesAll);
  const listingOf = (lang: string, dub: SeriesDub | undefined) => {
    const byRef = new Map(translationsAll.filter((t) => t.lang === lang).map((t) => [metaRef(t), t]));
    const states = metaSources.map((m) => metaState(m, byRef.get(metaRef(m))));
    const coverJob = jobs.find((j) => j.target?.entity === "cover" && j.target.slot === lang && ["queued", "submitting", "running", "persisting"].includes(j.status));
    return {
      texts: metaSources.length,
      translated: states.filter((x) => x === "ok" || x === "edited").length,
      edited: states.filter((x) => x === "edited").length,
      stale: states.filter((x) => x === "stale").length,
      missing: states.filter((x) => x === "missing").length,
      cover: { url: dub?.cover_url ?? null, stale: dub ? coverIsStale(dub, series!.cover_url) : false, in_progress: !!coverJob },
      published: !!dub?.published,
    };
  };

  const dubs = langs.map((lang) => {
    const dub = series!.dubs.find((d) => d.lang === lang);
    const active = activeDubJobsByLine(jobs, lang);
    const episodes = nodes.map((n) => {
      const nl = lines.filter((l) => l.node_id === n.id);
      const c = countDub(nl, lang, active);
      const titles = n.montage?.titles ?? [];
      const tt = n.montage?.title_translations?.[lang] ?? {};
      const out = n.montage?.outputs?.[lang] ?? null;
      const failed = spokenLines(nl)
        .filter((l) => dubLineState(l.translations?.[lang], active.has(l.id)) === "failed")
        .map((l) => ({ line_id: l.id, label: describeLine(l, nodesAll, shots, l.translations?.[lang]?.text), heard: l.translations?.[lang]?.qa?.heard ?? null }));
      return {
        node_id: n.id,
        code: n.code,
        ...c,
        titles: titles.length,
        titles_translated: titles.filter((t) => tt[t.id]).length,
        render: out ? { url: out.url, built_at: out.built_at, duration_seconds: out.duration_seconds } : null,
        failed_lines: failed,
      };
    });
    return { lang, status: dub?.status ?? "text", error: dub?.error ?? null, cost_usd: dub?.cost_usd ?? 0, episodes, listing: listingOf(lang, dub) };
  });

  const text = dubs
    .map((d) => {
      const rows = d.episodes.map(
        (e) => `| ${e.code} | ${e.translated}/${e.lines}${e.edited ? ` (${e.edited} editadas)` : ""} | ${e.voiced}/${e.lines}${e.voicing ? ` · ${e.voicing} en curso` : ""}${e.stale ? ` · ${e.stale} viejas` : ""} | ${e.failed} | ${e.titles_translated}/${e.titles} | ${e.render ? "sí" : "no"} |`,
      );
      const failed = d.episodes.flatMap((e) => e.failed_lines).slice(0, 10);
      return (
        `**${langLabel(d.lang)} (${d.lang})** · ${d.status}${d.error ? ` · ${d.error}` : ""} · gastado ~$${d.cost_usd.toFixed(3)}\n\n` +
        ["| Episodio | Traducidas | Con voz | Fallidas | Rótulos | Render |", "|---|---|---|---|---|---|", ...rows].join("\n") +
        `\n\nFicha (portal): ${d.listing.translated}/${d.listing.texts} textos${d.listing.stale ? ` · ${d.listing.stale} desactualizados` : ""}` +
        ` · portada ${d.listing.cover.in_progress ? "creándose" : d.listing.cover.url ? (d.listing.cover.stale ? "desactualizada" : "lista") : "falta"}` +
        ` · ${d.listing.published ? "publicado" : "no publicado"}` +
        (failed.length ? `\n\nTomas fallidas:\n${failed.map((f) => `- ${f.label}${f.heard ? ` (se oyó «${f.heard.slice(0, 60)}»)` : ""}`).join("\n")}` : "")
      );
    })
    .join("\n\n");
  return { status: "ok", message: text, data: { dubs } };
}

// ───────────────────────── delete_dub ─────────────────────────

const DELETE_DUB_SCHEMA = z.object({
  language: LANGUAGE,
  user_confirmed: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar que quiere borrar el doblaje."),
});

export async function runDeleteDub(i: z.infer<typeof DELETE_DUB_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await getSeriesWithDubs(ctx.repo, sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = findDub(series, i.language);
  if (!lang) return noDubError(series, i.language);
  const [nodes, lines, jobs] = await Promise.all([ctx.repo.listNodes(sid), ctx.repo.listLines(sid), ctx.repo.listJobs(sid)]);
  const withLang = lines.filter((l) => l.translations?.[lang]);
  const voiced = withLang.filter((l) => takeIsCurrent(l.translations?.[lang])).length;
  const renders = nodes.filter((n) => n.montage?.outputs?.[lang]).length;
  if (!i.user_confirmed) {
    return {
      status: "needs_confirmation",
      message:
        `¿Borrar el doblaje en ${langLabel(lang)} (${lang})? Se pierden ${withLang.length} traducción(es)` +
        `${voiced ? `, ${voiced} toma(s) de voz` : ""}${renders ? ` y ${renders} render(s)` : ""}. Lo gastado (~$${(series.dubs.find((d) => d.lang === lang)?.cost_usd ?? 0).toFixed(3)}) no se recupera.`,
      cost_usd: 0,
      options: [
        { id: "yes", label: "Sí, borrar", input_patch: { user_confirmed: true } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  // Tomas en cola de ese idioma: se cancelan (las que ya están en el proveedor terminan y se descartan).
  let canceled = 0;
  for (const j of jobs) {
    if (j.target?.entity === "line_dub" && j.target.slot === lang && j.status === "queued") {
      await ctx.repo.updateJob(j.id, { status: "canceled", finished_at: new Date().toISOString() });
      canceled++;
    }
  }
  for (const l of withLang) await patchLineTranslation(ctx.repo, sid, l.id, lang, () => null);
  // Ficha, temporadas y episodios en ese idioma; la portada va con la fila del idioma.
  await ctx.repo.deleteTranslations(sid, lang);
  const remaining = await setSeriesDub(ctx.repo, sid, lang, null);
  const { withNodeLock } = await import("@/lib/jobs/targets");
  for (const n of nodes) {
    if (!n.montage) continue;
    await withNodeLock(`node:${n.id}`, async () => {
      const fresh = await ctx.repo.getNode(n.id);
      const m = fresh?.montage;
      if (!m) return;
      const outputs = { ...(m.outputs ?? {}) };
      const tt = { ...(m.title_translations ?? {}) };
      const had = lang in outputs || lang in tt || (!remaining.length && m.ambience.some((a) => a.dub_only));
      if (!had) return;
      delete outputs[lang];
      delete tt[lang];
      // Los efectos `dub_only` valen para todos los idiomas: solo se quitan con el último doblaje.
      const ambience = remaining.length ? m.ambience : m.ambience.filter((a) => !a.dub_only);
      await ctx.repo.updateNode(n.id, {
        montage: { ...m, ambience, outputs: Object.keys(outputs).length ? outputs : null, title_translations: Object.keys(tt).length ? tt : null },
      });
    });
  }
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Doblaje en ${langLabel(lang)} (${lang}) borrado: ${withLang.length} traducción(es) quitadas${canceled ? `, ${canceled} toma(s) en cola canceladas` : ""}.`,
    data: { language: lang, lines: withLang.length, canceled },
  };
}

// ───────────────────────── Exportación ─────────────────────────

export const DUB_TOOLS: ToolDef[] = [
  def({
    name: "create_dub",
    description:
      "Añade un doblaje de la serie a otro idioma (BCP-47, distinto del de la serie; inglés, español, francés, alemán, italiano, portugués, polaco, turco, ruso, neerlandés, checo, árabe, chino, japonés, húngaro, coreano o hindi) y traduce con el LLM todas las " +
      "frases de todos los episodios y los rótulos del montaje, ajustando cada frase a lo que dura la original, con nombres propios " +
      "intactos y el registro de cada personaje. Coste: céntimos (~0,05 $ por episodio): sin user_confirmed_cost devuelve el coste a " +
      "confirmar. Respeta las frases editadas a mano; al repetirla solo traduce lo que falte o cuya frase original cambió (retranslate:true " +
      "rehace todas menos las editadas). Después, el usuario revisa el texto (update_dub_line) antes de generar las voces.",
    schema: CREATE_DUB_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runCreateDub(i, ctx), "create_dub"),
    runStructured: runCreateDub,
  }),
  def({
    name: "update_dub_line",
    description:
      "Corrige a mano la traducción de UNA frase en un doblaje (queda marcada como editada: no se vuelve a traducir). Si cambia el " +
      "texto, su toma de voz queda vieja y se rehace con generate_dub_voices. Gratis.",
    schema: UPDATE_DUB_LINE_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runUpdateDubLine(i, ctx), "update_dub_line"),
    runStructured: runUpdateDubLine,
  }),
  def({
    name: "generate_dub_voices",
    description:
      "Genera las tomas de voz de un doblaje (DE PAGO: ~0,003 $ por frase), con confirmación del coste ANTES de encolar: cada frase con " +
      "la voz de su personaje (o del narrador) clonada en cada llamada con ElevenLabs Voice Clone v4 (por Wiro) desde la muestra de su ficha; NUNCA se crean voces en " +
      "ElevenLabs. Solo encola las frases sin toma, con la toma vieja (cambió el texto) o fallida. Cada toma se limpia, se comprueba " +
      "transcribiéndola y se repite una vez si no dice el texto. Error si alguna frase no tiene personaje con voz. node_id limita a un episodio.",
    schema: GENERATE_DUB_VOICES_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runGenerateDubVoices(i, ctx), "generate_dub_voices"),
    runStructured: runGenerateDubVoices,
  }),
  def({
    name: "prepare_dub_sfx",
    description:
      "Para el doblaje de un episodio: crea en el montaje los efectos que reponen los golpes del clip que sonaban DEBAJO de una frase " +
      "y que el fondo sin voz pierde (un impacto corto en cada golpe, a partir de las notas de sonido del plano; solo suenan en los " +
      "doblajes). Si el plano no describe su sonido o no es un impacto, avisa sin crear nada. Sus audios se generan con " +
      "generate_montage_audio (o al montar). Diseño de sonido: céntimos.",
    schema: PREPARE_DUB_SFX_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runPrepareDubSfx(i, ctx), "prepare_dub_sfx"),
    runStructured: runPrepareDubSfx,
  }),
  def({
    name: "get_dub_status",
    description:
      "Progreso de los doblajes (o de uno): por idioma y episodio, frases traducidas y editadas, con voz, en curso, viejas y fallidas " +
      "(con lo que se oyó), rótulos traducidos y si hay render en ese idioma. Gratis.",
    schema: GET_DUB_STATUS_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runGetDubStatus(i, ctx), "get_dub_status"),
    runStructured: runGetDubStatus,
  }),
  def({
    name: "delete_dub",
    description:
      "Borra un doblaje: sus traducciones, tomas de voz, rótulos traducidos y renders en ese idioma (cancela las tomas en cola). Pide " +
      "confirmación (user_confirmed:true) porque lo gastado no se recupera. Solo si el usuario lo pide.",
    schema: DELETE_DUB_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runDeleteDub(i, ctx), "delete_dub"),
    runStructured: runDeleteDub,
  }),
];
