/**
 * Multidioma (24-12-2026): lo que ve el espectador del portal en cada idioma, fuera del vídeo.
 * - `update_dub_text`: corrige a mano un texto traducido (ficha, temporada o episodio).
 * - `generate_dub_cover` 💰: portada con el título en ese idioma (la original editada; misma ilustración).
 * - `set_language_published`: publica o retira un idioma del portal (también el original).
 * El modelo está en `SeriesLanguage` / `Translation` (lib/types.ts) y la vista junta en `lib/i18n/localize.ts`.
 */
import { z } from "zod";
import { def, needSeries, budgetCap, isConfirmationMessage, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { TRANSLATABLE_FIELDS, type TranslationEntity, type TranslationField, isActiveJobStatus } from "@/lib/types";
import { canonicalLang, baseLang, languageName } from "@/lib/dub/text";
import { listSeriesDubs, setSeriesDub } from "@/lib/dub/store";
import { COVER_COST_USD, COVER_IMAGE_MODEL } from "@/lib/cover";
import { coverIsStale } from "@/lib/i18n/languages";

const LANGUAGE = z.string().min(2).describe("Idioma del doblaje (BCP-47, p. ej. fr-FR; vale «fr» si solo hay un francés).");

/** Idioma de un doblaje ya creado (acepta la base si solo hay una variante). */
async function findDubLang(ctx: ToolContext, sid: string, code: string): Promise<string | null> {
  const dubs = await listSeriesDubs(ctx.repo, sid);
  const lang = canonicalLang(code) ?? code;
  const exact = dubs.find((d) => d.lang === lang);
  if (exact) return exact.lang;
  const same = dubs.filter((d) => baseLang(d.lang) === baseLang(lang));
  return same.length === 1 ? same[0].lang : null;
}

const noDub = (code: string): ToolOutcome => ({
  status: "error",
  code: "no_dub",
  message: `No hay doblaje en ${code}. Créalo con create_dub (traduce también la ficha de la serie).`,
});

// ───────────────────────── update_dub_text ─────────────────────────

const UPDATE_DUB_TEXT_SCHEMA = z.object({
  language: LANGUAGE,
  entity: z.enum(["series", "season", "episode", "choice"]).describe("De qué es el texto: la ficha de la serie, una temporada/acto, un episodio o una opción de un film interactivo."),
  entity_id: z.string().optional().describe("Id de la temporada, del episodio (node id) o de la opción (choice id). En «series» no hace falta."),
  field: z
    .enum(["title", "logline", "synopsis", "genre", "summary", "decision_prompt", "ending_label", "label"])
    .describe("Campo: serie → title/logline/synopsis/genre; temporada → title/logline; episodio → title/summary/decision_prompt/ending_label; opción → label."),
  text: z.string().describe("Texto en ese idioma. Vacío = quitar la traducción (se mostrará el original)."),
});

export async function runUpdateDubText(i: z.infer<typeof UPDATE_DUB_TEXT_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = await findDubLang(ctx, sid, i.language);
  if (!lang) return noDub(i.language);
  const entity = i.entity as TranslationEntity;
  const field = i.field as TranslationField;
  if (!TRANSLATABLE_FIELDS[entity].includes(field)) {
    return { status: "error", code: "invalid_field", message: `«${field}» no es un campo traducible de ${entity} (${TRANSLATABLE_FIELDS[entity].join(", ")}).` };
  }
  let entityId = series.id;
  let original: string | null | undefined;
  if (entity === "series") {
    original = (series as unknown as Record<string, string | null | undefined>)[field];
  } else if (entity === "season") {
    const s = i.entity_id ? await ctx.repo.getSeason(i.entity_id) : null;
    if (!s || s.series_id !== sid) return { status: "error", message: `Temporada ${i.entity_id ?? "?"} no encontrada.` };
    entityId = s.id;
    original = (s as unknown as Record<string, string | null | undefined>)[field];
  } else if (entity === "choice") {
    const c = i.entity_id ? (await ctx.repo.listChoices(sid)).find((x) => x.id === i.entity_id) : null;
    if (!c) return { status: "error", message: `Opción ${i.entity_id ?? "?"} no encontrada.` };
    entityId = c.id;
    original = c.label;
  } else {
    const n = i.entity_id ? await ctx.repo.getNode(i.entity_id) : null;
    if (!n || n.series_id !== sid) return { status: "error", message: `Episodio ${i.entity_id ?? "?"} no encontrado.` };
    entityId = n.id;
    original = (n as unknown as Record<string, string | null | undefined>)[field];
  }
  const text = i.text.trim();
  if (!text) {
    await ctx.repo.deleteTranslations(sid, lang, { entity, entity_id: entityId, field });
    ctx.emit({ type: "patch", seriesId: sid });
    return { status: "ok", message: `Traducción quitada: se mostrará el original.`, data: { language: lang, entity, entity_id: entityId, field, translation: null } };
  }
  const saved = await ctx.repo.upsertTranslation({ series_id: sid, lang, entity, entity_id: entityId, field, text, source_text: original ?? null, edited: true });
  ctx.emit({ type: "patch", seriesId: sid });
  const coverNote =
    entity === "series" && field === "title"
      ? " La portada en este idioma lleva el título dibujado: si ya estaba hecha, rehazla con generate_dub_cover."
      : "";
  return { status: "ok", message: `Texto guardado en ${languageName(lang)} (corregido a mano: no se volverá a traducir).${coverNote}`, data: { language: lang, translation: saved } };
}

// ───────────────────────── set_language_published ─────────────────────────

const SET_PUBLISHED_SCHEMA = z.object({
  language: z.string().min(2).describe("Idioma (BCP-47): el original de la serie o uno de sus doblajes."),
  published: z.boolean().describe("true = visible en el portal en ese idioma."),
});

export async function runSetLanguagePublished(i: z.infer<typeof SET_PUBLISHED_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const want = canonicalLang(i.language) ?? i.language;
  const isOriginal = want === series.language || baseLang(want) === baseLang(series.language);
  const lang = isOriginal ? series.language : await findDubLang(ctx, sid, i.language);
  if (!lang) return noDub(i.language);
  const warnings: string[] = [];
  if (!isOriginal && i.published) {
    const [nodes, row, tr] = await Promise.all([
      ctx.repo.listNodes(sid),
      ctx.repo.listSeriesLanguages(sid).then((r) => r.find((x) => x.lang === lang)),
      ctx.repo.listTranslations(sid, lang),
    ]);
    const unRendered = nodes.filter((n) => n.montage && !n.montage.outputs?.[lang]).map((n) => n.code);
    if (unRendered.length) warnings.push(`Sin vídeo en ${languageName(lang)}: ${unRendered.join(", ")} (se verá el original subtitulado o no se verá, según el portal).`);
    if (!tr.some((t) => t.entity === "series" && t.field === "title")) warnings.push("La ficha no está traducida (create_dub la traduce).");
    if (!row?.cover_url) warnings.push("Falta la portada en este idioma (generate_dub_cover); el portal usará la original.");
    else if (coverIsStale(row, series.cover_url)) warnings.push("La portada de este idioma es de una portada original anterior: rehazla con generate_dub_cover.");
  }
  await ctx.repo.upsertSeriesLanguage(sid, lang, isOriginal ? { role: "original", published: i.published } : { published: i.published });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `${languageName(lang)} (${lang}) ${i.published ? "publicado en el portal" : "retirado del portal"}.`,
    warnings,
    data: { language: lang, published: i.published },
  };
}

// ───────────────────────── generate_dub_cover ─────────────────────────

const GENERATE_DUB_COVER_SCHEMA = z.object({
  language: LANGUAGE,
  dry_run: z.boolean().optional().describe("true para ver qué se haría y cuánto cuesta."),
  user_confirmed_cost: z.boolean().optional().describe("true SOLO si el usuario acaba de confirmar el coste en este turno."),
});

/** Prompt de edición: solo cambia el rótulo del título; la ilustración queda igual. Puro (tests). */
export function buildCoverLocalizePrompt(originalTitle: string, newTitle: string, langName: string): string {
  return (
    `Edit reference image 1, a vertical key art poster. Replace ONLY its title lettering "${originalTitle}" with the exact ${langName} title "${newTitle}". ` +
    "Keep the SAME title design: typeface style, weight, colour, texture, lighting effects, size and position; only adjust letter spacing or line breaks so the new text fits in the same area. " +
    "Reproduce the new title letter for letter as written, preserving uppercase/lowercase, accents and punctuation; do not translate, abbreviate or alter it. " +
    "Everything else must stay identical to the reference: illustration, characters and faces, colours, composition, lighting and framing. Do not add any other text, logo or watermark. " +
    "Avoid: misspelled or garbled letters, leftover letters of the old title, duplicated titles, changed faces, new elements."
  );
}

export async function runGenerateDubCover(i: z.infer<typeof GENERATE_DUB_COVER_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "Serie no encontrada." };
  const lang = await findDubLang(ctx, sid, i.language);
  if (!lang) return noDub(i.language);
  if (!series.cover_url) return { status: "blocked", code: "no_cover", message: "La serie no tiene portada original todavía: hazla primero (propose_cover → generate_cover)." };
  const tr = (await ctx.repo.listTranslations(sid, lang)).find((t) => t.entity === "series" && t.entity_id === series.id && t.field === "title");
  if (!tr?.text) return { status: "blocked", code: "title_not_translated", message: `El título no está traducido a ${languageName(lang)}: tradúcelo con create_dub (o update_dub_text).` };
  const jobs = await ctx.repo.listJobs(sid);
  if (jobs.some((j) => j.target?.entity === "cover" && j.target.slot === lang && isActiveJobStatus(j.status))) {
    return { status: "blocked", code: "cover_in_progress", message: `Ya se está creando la portada en ${languageName(lang)}.` };
  }
  const originalTitle = series.wizard?.cover_proposal?.title_text?.trim() || series.title;
  const cost = COVER_COST_USD;
  if (cost > budgetCap()) return { status: "blocked", message: `Coste ($${cost.toFixed(3)}) supera el tope ($${budgetCap()}).` };
  if (tr.text.trim() === originalTitle.trim()) {
    // Mismo título (nombre propio): vale la portada original tal cual, sin gastar.
    if (!i.dry_run) {
      await setSeriesDub(ctx.repo, sid, lang, { cover_url: series.cover_url, cover_source_url: series.cover_url, cover_title_text: tr.text });
      ctx.emit({ type: "patch", seriesId: sid });
    }
    return { status: "ok", message: `El título en ${languageName(lang)} es el mismo («${tr.text}»): se usa la portada original, sin coste.`, data: { language: lang, reused: true } };
  }
  if (i.dry_run || !i.user_confirmed_cost) {
    return {
      status: "needs_confirmation",
      message:
        `**Portada en ${languageName(lang)}** · se edita la portada original cambiando solo el título «${originalTitle}» → «${tr.text}» ` +
        `(misma ilustración y tipografía). Coste ~$${cost.toFixed(2)}.`,
      cost_usd: cost,
      options: [
        { id: "yes", label: "Sí, crearla", input_patch: { user_confirmed_cost: true, dry_run: false } },
        { id: "no", label: "No", input_patch: {} },
      ],
    };
  }
  if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, cost)) {
    return { status: "blocked", message: `No puedo hacerlo sin confirmación del usuario EN ESTE TURNO (coste ~$${cost.toFixed(3)}). Pregúntale y espera su respuesta.` };
  }
  const job = await ctx.repo.createJob({
    series_id: sid,
    kind: "image",
    provider: "wiroai",
    model: "wiroai_dynamic",
    label: `Portada de "${series.title}" en ${languageName(lang)}`,
    target: { entity: "cover", slot: lang },
    cost_usd: cost,
    payload: {
      prompt: buildCoverLocalizePrompt(originalTitle, tr.text, languageName(lang)),
      generation_mode: "i2v",
      aspect_ratio: "9:16",
      resolution: COVER_IMAGE_MODEL.resolution,
      model: COVER_IMAGE_MODEL.model,
      vulcano_provider: COVER_IMAGE_MODEL.vulcano_provider,
      router_model: COVER_IMAGE_MODEL.router_model,
      catalog_cost: COVER_IMAGE_MODEL.catalog_cost,
      reference_image_urls: [series.cover_url],
      // Para guardar el resultado (applyJobResult) y para request_debug.
      title_text: tr.text,
      cover_source_url: series.cover_url,
      lang,
    },
  });
  await import("@/lib/jobs/engine").then(({ getEngine }) => getEngine().kick()).catch(() => {});
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Portada en ${languageName(lang)} encolada (job ${job.id}, ~$${cost.toFixed(2)}). Síguela con wait_for_jobs y enséñasela al usuario cuando esté.`,
    data: { language: lang, job_ids: [job.id] },
  };
}

export const LOCALIZATION_TOOLS: ToolDef[] = [
  def({
    name: "update_dub_text",
    description:
      "Corrige a mano un texto de cara al espectador en un idioma de doblaje: ficha de la serie (title, logline, synopsis, genre), " +
      "temporada/acto (title, logline; entity_id = id de la temporada), episodio (title, summary, decision_prompt, ending_label; " +
      "entity_id = node id) u opción de un film interactivo (label; entity_id = choice id). Queda marcado como editado (no se vuelve a traducir). text vacío = quitar (se mostrará el original). Gratis.",
    schema: UPDATE_DUB_TEXT_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runUpdateDubText(i, ctx), "update_dub_text"),
    runStructured: runUpdateDubText,
  }),
  def({
    name: "generate_dub_cover",
    description:
      "💰 Portada de la serie en un idioma de doblaje: edita la portada original cambiando SOLO el título dibujado por el título " +
      "traducido (misma ilustración y tipografía; nano-banana-3, ~0,17 $). Necesita la portada original y el título traducido " +
      "(create_dub). Si el título es el mismo en ese idioma, reutiliza la original sin coste. Sin user_confirmed_cost devuelve el coste.",
    schema: GENERATE_DUB_COVER_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runGenerateDubCover(i, ctx), "generate_dub_cover"),
    runStructured: runGenerateDubCover,
  }),
  def({
    name: "set_language_published",
    description:
      "Publica o retira la serie del portal en un idioma (el original o un doblaje). Al publicar un doblaje avisa de lo que falta " +
      "(vídeo de algún episodio, ficha, portada). Gratis.",
    schema: SET_PUBLISHED_SCHEMA,
    run: async (i, ctx) => outcomeToText(await runSetLanguagePublished(i, ctx), "set_language_published"),
    runStructured: runSetLanguagePublished,
  }),
];
