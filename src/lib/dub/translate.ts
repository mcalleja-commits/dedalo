/**
 * Doblaje · traducción de las frases (y los rótulos) de un episodio a otro idioma con el LLM.
 *
 * Una llamada por episodio, con todo el episodio delante: quién habla (y cómo es), la escena, las frases
 * vecinas y lo que dura cada frase en el clip. Las reglas que importan (ver `docs/doblaje-y-voces.md`):
 * - la traducción tiene que CABER en lo que dura la original (la toma doblada empieza donde la original
 *   y como mucho se acelera 1,15×): se dan los segundos y las sílabas aproximadas de cada frase;
 * - nombres propios intactos, mismo registro y personalidad del personaje, sin añadir ni quitar nada;
 * - XTTS-v2 alucina con trozos muy cortos separados por punto (prueba F0, 24-12-2026): entre trozos muy
 *   cortos, comas («Pas un mot sur le gant, à personne.»).
 * Las frases editadas a mano (`translations[lang].edited`) no se vuelven a traducir: van como contexto.
 *
 * Las funciones de prompt y de parseo son puras (tests en `scripts/r2v-tests/dub-translate.test.ts`).
 */
import type { Repo } from "@/lib/repo";
import type { Character, DialogueLine, LineTranslation, Prop, Series, SeriesLocation, Shot, StoryNode } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { parseJsonObject } from "@/lib/continuity-check";
import { countSyllables, languageName, lineSeconds, spokenLines, takeIsCurrent, translationIsStale } from "./text";
import { patchLineTranslation } from "./store";

// ───────────────────────── Entrada del prompt (pura) ─────────────────────────

export interface DubPromptLine {
  /** Clave corta en el prompt (L1, L2…): el modelo no tiene que copiar ids largos. */
  key: string;
  line_id: string;
  speaker: string;
  scene_id: string | null;
  kind: DialogueLine["kind"];
  direction: string | null;
  /** Se oye por radio, teléfono… (el texto no cambia, pero ayuda al registro). */
  voice_fx: string | null;
  seconds: number;
  syllables: number;
  text: string;
  /** true = hay que traducirla; false = solo contexto (ya traducida: `fixed`). */
  translate: boolean;
  fixed: string | null;
}

export interface DubPromptInput {
  series_title: string;
  source_lang: string;
  target_lang: string;
  episode: string;
  logline: string | null;
  /** Nombres propios que no se traducen (personajes, lugares, objetos con nombre). */
  names: string[];
  /** Hablantes y cómo son (registro y personalidad). */
  speakers: { name: string; personality: string | null }[];
  scenes: { id: string; heading: string; summary: string | null }[];
  lines: DubPromptLine[];
  titles: { key: string; id: string; text: string }[];
}

/** ¿Hay que (re)traducir esta frase? Las editadas nunca; las que faltan o quedaron viejas, sí; el resto, solo con `retranslate`. */
export function needsTranslation(line: Pick<DialogueLine, "text">, t: LineTranslation | null | undefined, retranslate = false): boolean {
  if (t?.edited) return false;
  if (!t || !t.text?.trim()) return true;
  if (translationIsStale(line, t)) return true;
  return retranslate;
}

/**
 * Monta la entrada del prompt de un episodio a partir de sus entidades. Las frases, en el orden en que
 * suenan (orden del plano y, dentro del plano, `order_index`).
 */
export function buildDubPromptInput(opts: {
  series: Pick<Series, "title" | "language">;
  node: Pick<StoryNode, "code" | "title" | "script_doc" | "montage">;
  lang: string;
  lines: DialogueLine[];
  shots: Pick<Shot, "id" | "order_index" | "scene_id">[];
  characters: Pick<Character, "id" | "name" | "kind" | "personality">[];
  locations?: Pick<SeriesLocation, "name">[];
  props?: Pick<Prop, "name">[];
  retranslate?: boolean;
}): DubPromptInput {
  const { series, node, lang } = opts;
  const shotOrder = new Map(opts.shots.map((s) => [s.id, s.order_index]));
  const shotScene = new Map(opts.shots.map((s) => [s.id, s.scene_id ?? null]));
  const ordered = spokenLines(opts.lines)
    .slice()
    .sort((a, b) => (shotOrder.get(a.shot_id ?? "") ?? 1e9) - (shotOrder.get(b.shot_id ?? "") ?? 1e9) || a.order_index - b.order_index);
  const nameOf = (l: DialogueLine) =>
    opts.characters.find((c) => c.id === l.character_id)?.name ?? l.speaker ?? (l.kind === "narration" ? "Narrator" : "Unknown");
  const lines: DubPromptLine[] = ordered.map((l, k) => {
    const t = l.translations?.[lang];
    const translate = needsTranslation(l, t, opts.retranslate);
    return {
      key: `L${k + 1}`,
      line_id: l.id,
      speaker: nameOf(l),
      scene_id: (l.shot_id ? shotScene.get(l.shot_id) : null) ?? null,
      kind: l.kind,
      direction: l.direction?.trim() || null,
      voice_fx: l.voice_fx ?? null,
      seconds: lineSeconds(l),
      syllables: countSyllables(l.text),
      text: l.text.trim(),
      translate,
      fixed: translate ? null : (t?.text ?? null),
    };
  });
  const speakersUsed = new Set(lines.map((l) => l.speaker));
  const speakers = opts.characters
    .filter((c) => speakersUsed.has(c.name))
    .map((c) => ({ name: c.name, personality: c.personality?.trim() || null }));
  const names = Array.from(
    new Set([...opts.characters.map((c) => c.name), ...(opts.locations ?? []).map((l) => l.name), ...(opts.props ?? []).map((p) => p.name)].map((n) => n.trim()).filter(Boolean)),
  );
  const scenes = (node.script_doc?.scenes ?? [])
    .filter((s) => lines.some((l) => l.scene_id === s.id))
    .map((s) => ({
      id: s.id,
      heading: s.heading,
      summary: [s.objective, s.conflict].map((x) => x?.trim()).filter(Boolean).join(" / ") || null,
    }));
  const doneTitles = node.montage?.title_translations?.[lang] ?? {};
  const titles = (node.montage?.titles ?? [])
    .filter((t) => t.text?.trim() && (opts.retranslate || !doneTitles[t.id]))
    .map((t, k) => ({ key: `T${k + 1}`, id: t.id, text: t.text.trim() }));
  return {
    series_title: series.title,
    source_lang: series.language || "es-ES",
    target_lang: lang,
    episode: `${node.code}${node.title ? ` — ${node.title}` : ""}`,
    logline: node.script_doc?.logline?.trim() || null,
    names,
    speakers,
    scenes,
    lines,
    titles,
  };
}

// ───────────────────────── Prompt (puro) ─────────────────────────

export const DUB_TRANSLATION_SYSTEM = `You are a professional dubbing translator and adapter for short drama series. You translate spoken lines so that a voice actor can dub them over the original picture.
Rules, in order of importance:
1. FIT THE TIME. Each line comes with how long the original lasts on screen (seconds) and its approximate syllable count. Your translation must be speakable in that time at a natural pace: aim for a similar number of syllables (within about 15%). If a literal translation is longer, rephrase it more concisely in natural speech, keeping the meaning. Never pad a short line.
2. SAME CONTENT. Do not add or remove information, jokes, names, questions or emotions. No explanations, no stage directions, no brackets, no quotation marks, no emojis.
3. PROPER NAMES stay exactly as written (characters, places, objects with a name, titles of things). Do not translate or adapt them.
4. VOICE OF THE CHARACTER. Keep each speaker's register (formal/informal address, slang, age, social status) and personality, consistently across the episode. Use the neighbouring lines and the scene to get the tone right.
5. SPEECH-ENGINE PUNCTUATION. The voice engine garbles very short sentences separated by full stops: join very short fragments with commas instead of full stops (e.g. "Pas un mot sur le gant, à personne." rather than "Pas un mot sur le gant. À personne."). Avoid ellipses ("…"): use a comma. Keep question and exclamation marks where the original has them.
6. On-screen titles (place/time captions, chapter titles): translate them briefly, keeping their style (capitals, separators such as "·"), and keep proper names.
Translate only the items marked TRANSLATE. Lines marked CONTEXT are already translated: use them for consistency, do not return them.
Return ONLY a JSON object: {"lines": {"L1": "…", …}, "titles": {"T1": "…", …}}, with exactly the keys marked TRANSLATE (use {} if there are none).`;

/** Prompt de usuario del episodio (el sistema es `DUB_TRANSLATION_SYSTEM`). */
export function buildTranslationPrompt(input: DubPromptInput): { system: string; user: string } {
  const src = `${languageName(input.source_lang)} [${input.source_lang}]`;
  const dst = `${languageName(input.target_lang)} [${input.target_lang}]`;
  const out: string[] = [];
  out.push(`Series: "${input.series_title}". Episode ${input.episode}.`);
  if (input.logline) out.push(`Episode logline: ${input.logline}`);
  out.push(`Translate from ${src} into ${dst}.`);
  if (input.names.length) out.push(`Proper names (keep exactly as written): ${input.names.join(", ")}.`);
  if (input.speakers.length) {
    out.push("", "Speakers:");
    for (const s of input.speakers) out.push(`- ${s.name}${s.personality ? `: ${s.personality}` : ""}`);
  }
  const fmtLine = (l: DubPromptLine) => {
    const meta = [
      l.speaker + (l.kind === "narration" ? " (voice-over narration)" : ""),
      `${l.seconds.toFixed(1)} s`,
      `~${l.syllables} syllables`,
      ...(l.direction ? [`direction: ${l.direction}`] : []),
      ...(l.voice_fx ? [`heard through: ${l.voice_fx}`] : []),
    ].join(" · ");
    return l.translate ? `${l.key} [TRANSLATE] ${meta}\n   "${l.text}"` : `${l.key} [CONTEXT] ${meta}\n   "${l.text}" → "${l.fixed ?? ""}"`;
  };
  out.push("", "Spoken lines, in the order they are heard:");
  let lastScene: string | null | undefined;
  for (const l of input.lines) {
    if (l.scene_id !== lastScene) {
      const sc = input.scenes.find((s) => s.id === l.scene_id);
      if (sc) out.push(`SCENE ${sc.id} · ${sc.heading}${sc.summary ? ` (${sc.summary})` : ""}`);
      lastScene = l.scene_id;
    }
    out.push(fmtLine(l));
  }
  if (input.titles.length) {
    out.push("", "On-screen titles [TRANSLATE]:");
    for (const t of input.titles) out.push(`${t.key} "${t.text}"`);
  }
  return { system: DUB_TRANSLATION_SYSTEM, user: out.join("\n") };
}

// ───────────────────────── Respuesta (pura) ─────────────────────────

/** Limpia una traducción: comillas de alrededor, acotaciones [..] y espacios. */
export function cleanTranslation(s: string): string {
  return s
    .replace(/\[[^\]\n]{1,80}\]/g, " ")
    .trim()
    .replace(/^["“«„'‘]+|["”»'’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Respuesta del LLM → traducciones por id de frase y de rótulo. `missing` = claves pedidas que no vinieron
 * (o vacías). Tolera texto alrededor del JSON y respuestas en lista (`[{key, text}]`).
 */
export function parseTranslationResponse(
  text: string,
  input: Pick<DubPromptInput, "lines" | "titles">,
): { lines: Map<string, string>; titles: Map<string, string>; missing: string[] } {
  const obj = parseJsonObject(text) ?? {};
  const asMap = (v: unknown): Record<string, unknown> => {
    if (Array.isArray(v)) {
      return Object.fromEntries(
        v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").map((x) => [String(x.key ?? x.id ?? ""), x.text ?? x.translation ?? ""]),
      );
    }
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  };
  const linesRaw = asMap(obj.lines);
  const titlesRaw = asMap(obj.titles);
  const lines = new Map<string, string>();
  const titles = new Map<string, string>();
  const missing: string[] = [];
  for (const l of input.lines.filter((x) => x.translate)) {
    const v = typeof linesRaw[l.key] === "string" ? cleanTranslation(linesRaw[l.key] as string) : "";
    if (v) lines.set(l.line_id, v);
    else missing.push(l.key);
  }
  for (const t of input.titles) {
    const v = typeof titlesRaw[t.key] === "string" ? cleanTranslation(titlesRaw[t.key] as string) : "";
    if (v) titles.set(t.id, v);
    else missing.push(t.key);
  }
  return { lines, titles, missing };
}

// ───────────────────────── Coste (puro) ─────────────────────────

/** Precio del modelo del Director (Opus, USD por millón de tokens; el mismo que `director/llm.ts`). */
const LLM_PRICE = { in: 5, out: 25 };

/**
 * Coste estimado de traducir un episodio (USD): tokens ≈ caracteres / 3,5. Entrada = sistema + prompt;
 * salida = las traducciones (+20 % por si salen algo más largas) + un margen de razonamiento. Del orden de
 * 0,03-0,06 $ por episodio de ~20 frases; 0 si no hay nada que traducir.
 */
export function estimateTranslationCost(input: DubPromptInput): number {
  const toTranslate = input.lines.filter((l) => l.translate);
  if (!toTranslate.length && !input.titles.length) return 0;
  const { system, user } = buildTranslationPrompt(input);
  const inTok = (system.length + user.length) / 3.5;
  const outChars = toTranslate.reduce((s, l) => s + l.text.length + 12, 0) + input.titles.reduce((s, t) => s + t.text.length + 12, 0);
  const outTok = (outChars * 1.2) / 3.5 + 600;
  return Math.round(((inTok * LLM_PRICE.in + outTok * LLM_PRICE.out) / 1_000_000) * 10000) / 10000;
}

// ───────────────────────── Orquestación (repo + LLM) ─────────────────────────

/** Episodios de la serie con frases que doblar, en orden, con su entrada del prompt ya montada. */
export async function planDubTranslation(
  repo: Repo,
  seriesId: string,
  lang: string,
  opts: { node_id?: string | null; retranslate?: boolean } = {},
): Promise<{ series: Series; episodes: { node: StoryNode; input: DubPromptInput; cost_usd: number }[] }> {
  const series = await repo.getSeries(seriesId);
  if (!series) throw new Error("Serie no encontrada.");
  const [nodes, shots, lines, characters, locations, props] = await Promise.all([
    repo.listNodes(seriesId),
    repo.listShots(seriesId),
    repo.listLines(seriesId),
    repo.listCharacters(seriesId),
    repo.listLocations(seriesId),
    repo.listProps(seriesId),
  ]);
  const episodes = nodes
    .filter((n) => (!opts.node_id || n.id === opts.node_id) && spokenLines(lines.filter((l) => l.node_id === n.id)).length + (n.montage?.titles?.length ?? 0) > 0)
    .sort((a, b) => (a.episode_number ?? 1e9) - (b.episode_number ?? 1e9) || a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((node) => {
      const input = buildDubPromptInput({
        series,
        node,
        lang,
        lines: lines.filter((l) => l.node_id === node.id),
        shots: shots.filter((s) => s.node_id === node.id),
        characters,
        locations,
        props,
        retranslate: opts.retranslate,
      });
      return { node, input, cost_usd: estimateTranslationCost(input) };
    });
  return { series, episodes };
}

export interface EpisodeTranslationResult {
  node_id: string;
  code: string;
  translated: number;
  titles: number;
  kept: number;
  missing: string[];
  cost_usd: number;
  error: string | null;
}

/**
 * Traduce UN episodio (una llamada al LLM) y guarda: cada frase en `line.translations[lang]` (texto, frase
 * original de la que sale, `status: "text"` salvo que su toma siga valiendo) y los rótulos en
 * `montage.title_translations[lang]`. Sin nada que traducir, no llama al LLM.
 */
export async function translateEpisode(
  repo: Repo,
  seriesId: string,
  lang: string,
  ep: { node: StoryNode; input: DubPromptInput },
): Promise<EpisodeTranslationResult> {
  const { node, input } = ep;
  const res: EpisodeTranslationResult = {
    node_id: node.id, code: node.code, translated: 0, titles: 0, kept: input.lines.filter((l) => !l.translate).length, missing: [], cost_usd: 0, error: null,
  };
  if (!input.lines.some((l) => l.translate) && !input.titles.length) return res;
  const { system, user } = buildTranslationPrompt(input);
  let out: Awaited<ReturnType<typeof runOneShot>>;
  try {
    out = await runOneShot({ system, content: [{ type: "text", text: user }], maxTokens: 8000, effort: "low" });
  } catch (e) {
    return { ...res, error: `el traductor falló: ${(e as Error).message}` };
  }
  if (!out) return { ...res, error: "no hay LLM configurado (modo demo): no se puede traducir" };
  res.cost_usd = out.costUsd;
  const parsed = parseTranslationResponse(out.text, input);
  res.missing = parsed.missing;
  if (!parsed.lines.size && !parsed.titles.size) {
    return { ...res, error: `el traductor no devolvió traducciones (stop=${out.stopReason ?? "?"})` };
  }

  for (const [lineId, text] of parsed.lines) {
    const saved = await patchLineTranslation(repo, seriesId, lineId, lang, (prev, line) => {
      // Editada a mano mientras traducíamos: manda la del usuario.
      if (prev?.edited) return prev;
      const next: LineTranslation = { ...(prev ?? { status: "text" }), text, source_text: line.text, edited: false };
      next.status = takeIsCurrent(next) ? "voiced" : prev?.status === "voicing" ? "voicing" : "text";
      return next;
    });
    if (saved) res.translated++;
  }

  if (parsed.titles.size && node.montage) {
    const { withNodeLock } = await import("@/lib/jobs/targets");
    await withNodeLock(`node:${node.id}`, async () => {
      const fresh = await repo.getNode(node.id);
      if (!fresh?.montage) return;
      const all = { ...(fresh.montage.title_translations ?? {}) };
      const mine = { ...(all[lang] ?? {}) };
      for (const [id, text] of parsed.titles) {
        if (fresh.montage.titles.some((t) => t.id === id)) {
          mine[id] = text;
          res.titles++;
        }
      }
      all[lang] = mine;
      await repo.updateNode(node.id, { montage: { ...fresh.montage, title_translations: all } });
    });
  }
  return res;
}
