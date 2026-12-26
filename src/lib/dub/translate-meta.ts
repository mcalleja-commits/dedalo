/**
 * Multidioma · traducción de lo que VE el espectador fuera del vídeo (24-12-2026): la ficha de la serie
 * (título, logline, sinopsis, género), cada temporada o acto (título, logline) y cada episodio (título,
 * resumen y, en un film interactivo, la pregunta de la decisión y el nombre del final). Se guarda en
 * `translations` (una fila por entidad + campo + idioma, ver `Translation` en lib/types.ts).
 *
 * Una llamada al LLM por serie con todo delante (para que los títulos de los episodios suenen a la misma
 * serie). Lo corregido a mano (`edited`) nunca se retraduce; lo que tiene traducción vigente tampoco, salvo
 * con `retranslate`. Una traducción es vieja si su `source_text` ya no es el texto original actual.
 *
 * Las funciones de recogida, prompt, parseo y coste son puras (tests en scripts/r2v-tests/i18n-meta.test.ts).
 */
import type { Repo } from "@/lib/repo";
import type { Character, Choice, Season, Series, StoryNode, Translation, TranslationEntity, TranslationField } from "@/lib/types";
import { TRANSLATABLE_FIELDS } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { parseJsonObject } from "@/lib/continuity-check";
import { languageName } from "./text";
import { cleanTranslation } from "./translate";

/** Un texto original traducible. `key` corto para el prompt (S1, E3…); `ref` = entity:id:field. */
export interface MetaSource {
  key: string;
  entity: TranslationEntity;
  entity_id: string;
  field: TranslationField;
  text: string;
  /** Para el prompt: «Episode E3», «Season 2»… */
  where: string;
}

export const metaRef = (t: Pick<Translation, "entity" | "entity_id" | "field">) => `${t.entity}:${t.entity_id}:${t.field}`;

const SERIES_FIELD: Record<string, keyof Series> = { title: "title", logline: "logline", synopsis: "synopsis", genre: "genre" };
const SEASON_FIELD: Record<string, keyof Season> = { title: "title", logline: "logline" };
const NODE_FIELD: Record<string, keyof StoryNode> = { title: "title", summary: "summary", decision_prompt: "decision_prompt", ending_label: "ending_label" };

/** Todos los textos originales traducibles de la serie (no vacíos), en orden de lectura. */
export function collectMetaSources(series: Series, seasons: Season[], nodes: StoryNode[], choices: Choice[] = []): MetaSource[] {
  const out: MetaSource[] = [];
  let n = 0;
  const push = (entity: TranslationEntity, entity_id: string, field: TranslationField, text: unknown, where: string) => {
    if (typeof text !== "string" || !text.trim()) return;
    out.push({ key: `K${++n}`, entity, entity_id, field, text: text.trim(), where });
  };
  for (const f of TRANSLATABLE_FIELDS.series) push("series", series.id, f, series[SERIES_FIELD[f]], "Series");
  const seasonsSorted = seasons.slice().sort((a, b) => (a.kind === b.kind ? a.number - b.number : a.kind === "season" ? -1 : 1));
  for (const s of seasonsSorted) {
    for (const f of TRANSLATABLE_FIELDS.season) push("season", s.id, f, s[SEASON_FIELD[f]], `${s.kind === "act" ? "Act" : "Season"} ${s.number}`);
  }
  const nodesSorted = nodes
    .slice()
    .sort((a, b) => (a.episode_number ?? 1e9) - (b.episode_number ?? 1e9) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  for (const nd of nodesSorted) {
    for (const f of TRANSLATABLE_FIELDS.episode) push("episode", nd.id, f, nd[NODE_FIELD[f]], `Episode ${nd.code}`);
    for (const c of choices.filter((x) => x.from_node_id === nd.id)) push("choice", c.id, "label", c.label, `Choice after episode ${nd.code}`);
  }
  return out;
}

export type MetaState = "missing" | "stale" | "ok" | "edited";

/** Estado de la traducción de un texto original. */
export function metaState(src: Pick<MetaSource, "text">, tr: Translation | undefined): MetaState {
  if (!tr || !tr.text.trim()) return "missing";
  if (tr.edited) return "edited";
  if ((tr.source_text ?? "").trim() !== src.text.trim()) return "stale";
  return "ok";
}

/** Qué hay que traducir: lo que falta o está viejo (con `retranslate`, también lo vigente; nunca lo editado). */
export function planMeta(sources: MetaSource[], existing: Translation[], retranslate = false): { todo: MetaSource[]; context: { src: MetaSource; text: string }[] } {
  const byRef = new Map(existing.map((t) => [metaRef(t), t]));
  const todo: MetaSource[] = [];
  const context: { src: MetaSource; text: string }[] = [];
  for (const s of sources) {
    const tr = byRef.get(metaRef(s));
    const st = metaState(s, tr);
    if (st === "missing" || st === "stale" || (retranslate && st === "ok")) todo.push(s);
    else context.push({ src: s, text: tr!.text });
  }
  return { todo, context };
}

export const META_TRANSLATION_SYSTEM = `You are the localization editor of a streaming platform. You localize the catalogue texts of a short drama series (what viewers read in the app: titles, loglines, synopses, genre, season and episode titles and summaries, interactive choice prompts, choice buttons and ending names).
Rules:
1. Write as the platform would publish it in the target market: natural, idiomatic, appealing, never a word-for-word calque. Keep the meaning, the hook and the tone; do not add spoilers or claims that are not in the original.
2. SERIES TITLE: adapt it as a local release title. Translate it when it is a descriptive phrase; keep it as is when it is a proper name or a coined word. Keep it short (it is also lettered on the cover poster).
3. PROPER NAMES (characters, places, named objects) stay exactly as written.
4. Similar length to the original (within about 20%). Episode titles and choice buttons stay short. Keep the style (capitals, separators such as "·", question marks).
5. GENRE: the usual genre label in the target market.
6. Keep consistent terminology across all items (the same thing is called the same way everywhere).
Translate only the items marked TRANSLATE. Items marked CONTEXT are already localized: use them for consistency, do not return them.
Return ONLY a JSON object: {"items": {"K1": "…", …}} with exactly the keys marked TRANSLATE.`;

export function buildMetaPrompt(opts: {
  series_title: string;
  source_lang: string;
  target_lang: string;
  names: string[];
  todo: MetaSource[];
  context: { src: MetaSource; text: string }[];
}): { system: string; user: string } {
  const out: string[] = [];
  out.push(`Series: "${opts.series_title}".`);
  out.push(`Localize from ${languageName(opts.source_lang)} [${opts.source_lang}] into ${languageName(opts.target_lang)} [${opts.target_lang}].`);
  if (opts.names.length) out.push(`Proper names (keep exactly as written): ${opts.names.join(", ")}.`);
  const all = [...opts.todo.map((s) => ({ s, fixed: null as string | null })), ...opts.context.map((c) => ({ s: c.src, fixed: c.text }))].sort(
    (a, b) => Number(a.s.key.slice(1)) - Number(b.s.key.slice(1)),
  );
  out.push("", "Items:");
  for (const { s, fixed } of all) {
    const head = `${s.key} [${fixed == null ? "TRANSLATE" : "CONTEXT"}] ${s.where} · ${s.field}`;
    out.push(fixed == null ? `${head}\n   "${s.text}"` : `${head}\n   "${s.text}" → "${fixed}"`);
  }
  return { system: META_TRANSLATION_SYSTEM, user: out.join("\n") };
}

/** Respuesta → texto por clave. `missing` = claves pedidas que no vinieron. */
export function parseMetaResponse(text: string, todo: MetaSource[]): { items: Map<string, string>; missing: string[] } {
  const obj = parseJsonObject(text) ?? {};
  const raw = obj.items && typeof obj.items === "object" ? (obj.items as Record<string, unknown>) : (obj as Record<string, unknown>);
  const items = new Map<string, string>();
  const missing: string[] = [];
  for (const s of todo) {
    const v = typeof raw[s.key] === "string" ? cleanTranslation(raw[s.key] as string) : "";
    if (v) items.set(s.key, v);
    else missing.push(s.key);
  }
  return { items, missing };
}

/** Coste estimado (USD), mismo criterio que la traducción de frases: tokens ≈ caracteres / 3,5. */
export function estimateMetaCost(prompt: { system: string; user: string }, todo: MetaSource[]): number {
  if (!todo.length) return 0;
  const inTok = (prompt.system.length + prompt.user.length) / 3.5;
  const outTok = (todo.reduce((n, s) => n + s.text.length + 12, 0) * 1.25) / 3.5 + 600;
  return Math.round(((inTok * 5 + outTok * 25) / 1_000_000) * 10000) / 10000;
}

export interface MetaPlan {
  sources: MetaSource[];
  todo: MetaSource[];
  prompt: { system: string; user: string };
  cost_usd: number;
}

/** Lo que traduciría `translateSeriesMeta` ahora (sin llamar al LLM). */
export async function planSeriesMeta(repo: Repo, seriesId: string, lang: string, opts: { retranslate?: boolean } = {}): Promise<MetaPlan | null> {
  const series = await repo.getSeries(seriesId);
  if (!series) return null;
  const [seasons, nodes, choices, characters, existing] = await Promise.all([
    repo.listSeasons(seriesId),
    repo.listNodes(seriesId),
    repo.listChoices(seriesId),
    repo.listCharacters(seriesId),
    repo.listTranslations(seriesId, lang),
  ]);
  const sources = collectMetaSources(series, seasons, nodes, choices);
  const { todo, context } = planMeta(sources, existing, opts.retranslate);
  const prompt = buildMetaPrompt({
    series_title: series.title,
    source_lang: series.language,
    target_lang: lang,
    names: characters.map((c: Character) => c.name).filter(Boolean),
    todo,
    context,
  });
  return { sources, todo, prompt, cost_usd: estimateMetaCost(prompt, todo) };
}

export interface MetaTranslationResult {
  translated: number;
  kept: number;
  missing: number;
  cost_usd: number;
  error: string | null;
}

/** Traduce la ficha, temporadas y episodios que falten (una llamada) y los guarda en `translations`. */
export async function translateSeriesMeta(repo: Repo, seriesId: string, lang: string, opts: { retranslate?: boolean } = {}): Promise<MetaTranslationResult> {
  const plan = await planSeriesMeta(repo, seriesId, lang, opts);
  const res: MetaTranslationResult = { translated: 0, kept: 0, missing: 0, cost_usd: 0, error: null };
  if (!plan) return { ...res, error: "serie no encontrada" };
  res.kept = plan.sources.length - plan.todo.length;
  if (!plan.todo.length) return res;
  let out: Awaited<ReturnType<typeof runOneShot>>;
  try {
    out = await runOneShot({ system: plan.prompt.system, content: [{ type: "text", text: plan.prompt.user }], maxTokens: 8000, effort: "low" });
  } catch (e) {
    return { ...res, error: `el traductor falló: ${(e as Error).message}` };
  }
  if (!out) return { ...res, error: "no hay LLM configurado (modo demo): no se puede traducir" };
  res.cost_usd = out.costUsd;
  const parsed = parseMetaResponse(out.text, plan.todo);
  res.missing = parsed.missing.length;
  const fresh = new Map((await repo.listTranslations(seriesId, lang)).map((t) => [metaRef(t), t]));
  for (const s of plan.todo) {
    const text = parsed.items.get(s.key);
    if (!text) continue;
    // Corregida a mano mientras traducíamos: manda la del usuario.
    if (fresh.get(metaRef(s))?.edited) continue;
    await repo.upsertTranslation({ series_id: seriesId, lang, entity: s.entity, entity_id: s.entity_id, field: s.field, text, source_text: s.text, edited: false });
    res.translated++;
  }
  if (!res.translated && plan.todo.length) res.error = `el traductor no devolvió textos (stop=${out.stopReason ?? "?"})`;
  return res;
}
