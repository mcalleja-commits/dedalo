/**
 * Doblaje · utilidades PURAS (sin red ni disco): idiomas, duración y sílabas de una frase, comparación
 * del texto oído con el esperado, variante de reintento para XTTS-v2, coste de las voces, de quién es la
 * voz de cada frase y si su toma está vigente. Ver `docs/doblaje-y-voces.md`.
 */
import type { Character, DialogueLine, Job, LineTranslation } from "@/lib/types";
import { xttsLanguage } from "@/lib/providers/vulcano";

/** ElevenLabs Voice Clone v4 en Wiro: ~0,005 $ por frase (01-01-2027; XTTS-v2 costaba ~0,003 y se descartó). */
export const DUB_VOICE_COST_PER_LINE = 0.005;
/** Similitud mínima entre lo que se oye en la toma y el texto (palabras normalizadas). */
export const DUB_TAKE_MIN_SIMILARITY = 0.75;
/** Velocidad de habla para estimar la duración de una frase sin medir (la misma que el planificador). */
const WORDS_PER_SECOND = { dialogue: 2.5, narration: 2.0 } as const;

// ───────────────────────── Idiomas ─────────────────────────

/** BCP-47 canónico ("fr-fr" → "fr-FR"); null si no es un código válido. */
export function canonicalLang(code: string): string | null {
  try {
    const [c] = Intl.getCanonicalLocales(code.trim().replace(/_/g, "-"));
    return c ?? null;
  } catch {
    return null;
  }
}

/** Idioma base ("fr-FR" → "fr"). */
export function baseLang(code: string | null | undefined): string {
  return (code ?? "").toLowerCase().split(/[-_]/)[0];
}

/** ¿Lo habla XTTS-v2? (`xttsLanguage` cae a inglés con lo que no admite). */
export function isXttsLanguage(code: string): boolean {
  const base = baseLang(code);
  return !!base && (base === "en" || xttsLanguage(code) !== "en");
}

/** Nombre del idioma en inglés para el prompt del traductor ("fr-FR" → "French (France)"). */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

// ───────────────────────── Duración y sílabas ─────────────────────────

/** Sílabas aproximadas: grupos de vocales (vale para las lenguas latinas y el inglés como orientación). */
export function countSyllables(text: string): number {
  const groups = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .match(/[aeiouyæœ]+/g);
  return groups?.length ?? 0;
}

/**
 * Segundos que dura la frase ORIGINAL: los medidos en la voz aislada (`line.timing`) si los hay; si no,
 * una estimación por palabras (2,5 palabras/s en diálogo, 2 en narración; mínimo 0,8 s).
 */
export function lineSeconds(line: Pick<DialogueLine, "text" | "kind" | "timing">): number {
  const t = line.timing;
  if (t && Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start) return Math.round((t.end - t.start) * 100) / 100;
  const words = line.text.trim().split(/\s+/).filter(Boolean).length;
  const wps = line.kind === "narration" ? WORDS_PER_SECOND.narration : WORDS_PER_SECOND.dialogue;
  return Math.max(0.8, Math.round((words / wps) * 10) / 10);
}

// ───────────────────────── Comprobación de la toma ─────────────────────────

/** Palabras normalizadas: minúsculas, sin acentos ni puntuación (apóstrofos fuera: «c'est» → «c», «est»). */
export function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Similitud entre lo que se oye y lo que debía decir (0-1), sobre palabras normalizadas: la MENOR entre
 * la parte del texto que se oye (LCS / esperadas) y la parte de lo oído que es texto (LCS / oídas).
 * Penaliza por igual las dos averías de XTTS-v2 vistas en la prueba F0: comerse la segunda oración
 * (faltan palabras) y repetir la frase o meter relleno (sobran). Con la media (2·LCS / suma), perder
 * «Tu m'entends ?» tras «Pas un mot sur le gant, à personne.» daba 0,84 y pasaba.
 */
export function textSimilarity(expected: string, heard: string): number {
  const a = normalizeWords(expected);
  const b = normalizeWords(heard);
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const dp: number[] = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  const lcs = dp[b.length];
  return Math.min(lcs / a.length, lcs / b.length);
}

/**
 * Texto para el reintento de una toma que no dijo lo que debía: XTTS-v2 se come la segunda oración o
 * alucina con trozos muy cortos separados por punto (F0, 24-12-2026). Se unen con comas las oraciones
 * cortas (≤ 4 palabras) con la siguiente, y los puntos suspensivos pasan a coma:
 * «Pas un mot sur le gant. À personne.» → «Pas un mot sur le gant, à personne.»
 * `names` = nombres propios de la serie: si el trozo unido empieza por uno, conserva la mayúscula.
 */
export function retryVariant(text: string, names: string[] = []): string {
  const src = text.replace(/\s*(…|\.\.\.)\s*/g, "… ").replace(/\s+/g, " ").trim();
  const parts = src.match(/[^.!?…]+[.!?…]*/g)?.map((p) => p.trim()).filter(Boolean) ?? [src];
  const words = (s: string) => normalizeWords(s).length;
  const keep = new Set(names.flatMap((n) => normalizeWords(n)));
  const out: string[] = [parts[0]];
  for (let k = 1; k < parts.length; k++) {
    const prev = out[out.length - 1];
    const cur = parts[k];
    // Solo tras punto o puntos suspensivos: «¿Dónde está?» y «¡Corre!» mantienen su entonación.
    if (/[.…]$/.test(prev) && (words(prev) <= 4 || words(cur) <= 4)) {
      const first = normalizeWords(cur)[0] ?? "";
      const joined = keep.has(first) ? cur : cur.replace(/^(\p{Lu})/u, (m) => m.toLowerCase());
      out[out.length - 1] = `${prev.replace(/[.…]+$/, ",")} ${joined}`;
    } else {
      out.push(cur);
    }
  }
  // Puntos suspensivos que quedan dentro de una oración: coma (XTTS hace pausas raras o corta ahí).
  return out
    .join(" ")
    .replace(/…(?=\s*\S)/g, ",")
    .replace(/,\s*,/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resultado de comprobar una toma: lo oído, si vale y por qué no. */
export interface TakeVerdict {
  ok: boolean;
  similarity: number;
  /** Motivo legible si no vale. */
  reason: string | null;
}

/**
 * ¿La toma dice el texto y dura algo razonable? Similitud ≥ 0,75 y, si se conoce la duración de la frase
 * original, no más del doble + 4 s (XTTS-v2 a veces añade 15-25 s de relleno sin palabras).
 */
export function judgeTake(opts: { text: string; heard: string; duration: number | null; originalSeconds?: number | null }): TakeVerdict {
  const similarity = Math.round(textSimilarity(opts.text, opts.heard) * 100) / 100;
  if (similarity < DUB_TAKE_MIN_SIMILARITY) {
    return { ok: false, similarity, reason: `no dice el texto (similitud ${similarity.toFixed(2)} < ${DUB_TAKE_MIN_SIMILARITY})` };
  }
  const orig = opts.originalSeconds ?? null;
  if (orig && opts.duration && opts.duration > orig * 2 + 4) {
    return { ok: false, similarity, reason: `dura ${opts.duration.toFixed(1)} s y la frase original ~${orig.toFixed(1)} s (relleno)` };
  }
  return { ok: true, similarity, reason: null };
}

// ───────────────────────── Voz de cada frase ─────────────────────────

/**
 * Muestra de voz con la que XTTS-v2 clona la voz de la frase (nunca se crean voces en ElevenLabs):
 * - narración: el narrador (`kind === "narrator"`, o el personaje de la frase si es narrador) con su
 *   muestra COMPLETA primero, como la narración del montaje (`generate_montage_audio`);
 * - diálogo: el personaje de la frase (por id, o por el nombre del hablante), recorte de referencia
 *   primero y, si no, la muestra.
 */
export function dubVoiceSample(
  line: Pick<DialogueLine, "kind" | "character_id" | "speaker">,
  characters: Character[],
): { url: string; character: Character } | { error: string } {
  const byId = line.character_id ? characters.find((c) => c.id === line.character_id) : undefined;
  const bySpeaker = !byId && line.speaker
    ? characters.find((c) => c.name.trim().toLowerCase() === line.speaker!.trim().toLowerCase())
    : undefined;
  if (line.kind === "narration") {
    const narrator = (byId?.kind === "narrator" ? byId : undefined) ?? characters.find((c) => c.kind === "narrator") ?? byId ?? bySpeaker;
    if (!narrator) return { error: "es narración y la serie no tiene narrador" };
    const url = narrator.voice?.sample_url || narrator.voice?.reference_url;
    return url ? { url, character: narrator } : { error: `el narrador (${narrator.name}) no tiene voz confirmada` };
  }
  const who = byId ?? bySpeaker;
  if (!who) return { error: `no tiene personaje${line.speaker ? ` («${line.speaker}» no es ninguna ficha)` : ""}` };
  const url = who.voice?.reference_url || who.voice?.sample_url;
  return url ? { url, character: who } : { error: `${who.name} no tiene voz confirmada` };
}

// ───────────────────────── Estado de una frase en un doblaje ─────────────────────────

/** ¿La frase tiene toma VIGENTE en el idioma (generada con su texto actual y comprobada)? */
export function takeIsCurrent(t: LineTranslation | null | undefined): boolean {
  return !!t && t.status === "voiced" && !!t.audio_url && (t.voiced_text ?? null) === t.text;
}

/** ¿La traducción quedó vieja porque cambió la frase original? (las editadas a mano no caducan solas). */
export function translationIsStale(line: Pick<DialogueLine, "text">, t: LineTranslation | null | undefined): boolean {
  return !!t && !t.edited && t.source_text != null && t.source_text.trim() !== line.text.trim();
}

/** Frases que dicen algo (las vacías no se doblan). */
export function spokenLines<T extends Pick<DialogueLine, "text">>(lines: T[]): T[] {
  return lines.filter((l) => /\p{L}/u.test(l.text ?? ""));
}

export type DubLineState = "untranslated" | "text" | "stale_take" | "voicing" | "voiced" | "failed";

/**
 * En qué punto está una frase en un idioma. `activeJob` = hay una toma en curso para ella. Una frase
 * «voicing» sin job activo (el proveedor falló antes de llegar a guardar) cuenta como fallida.
 */
export function dubLineState(t: LineTranslation | null | undefined, activeJob: boolean): DubLineState {
  if (!t || !t.text?.trim()) return "untranslated";
  if (activeJob) return "voicing";
  if (takeIsCurrent(t)) return "voiced";
  if (t.status === "failed" || t.status === "voicing") return "failed";
  if (t.audio_url && (t.voiced_text ?? null) !== t.text) return "stale_take";
  return "text";
}

/** Jobs de toma de doblaje activos, por frase (para un idioma). */
export function activeDubJobsByLine(jobs: Job[], lang: string): Map<string, Job> {
  const out = new Map<string, Job>();
  for (const j of jobs) {
    if (j.target?.entity !== "line_dub" || j.target.slot !== lang || !j.target.id) continue;
    if (!["queued", "submitting", "running", "persisting"].includes(j.status)) continue;
    out.set(j.target.id, j);
  }
  return out;
}

export interface DubCounts {
  lines: number;
  translated: number;
  edited: number;
  voiced: number;
  voicing: number;
  failed: number;
  stale: number;
  pending_voice: number;
}

/** Recuento de un conjunto de frases en un idioma. */
export function countDub(lines: DialogueLine[], lang: string, active: Map<string, Job>): DubCounts {
  const c: DubCounts = { lines: 0, translated: 0, edited: 0, voiced: 0, voicing: 0, failed: 0, stale: 0, pending_voice: 0 };
  for (const l of spokenLines(lines)) {
    c.lines++;
    const t = l.translations?.[lang];
    const st = dubLineState(t, active.has(l.id));
    if (st !== "untranslated") c.translated++;
    if (t?.edited) c.edited++;
    if (st === "voiced") c.voiced++;
    else if (st === "voicing") c.voicing++;
    else if (st === "failed") c.failed++;
    if (st === "stale_take") c.stale++;
    if (st === "text" || st === "stale_take" || st === "failed") c.pending_voice++;
  }
  return c;
}

/** Estado del doblaje de la serie a partir del recuento de todas sus frases (lo que guarda `series.dubs`). */
export function dubStatusFromCounts(c: DubCounts): "text" | "voicing" | "voiced" | "failed" {
  if (c.voicing > 0) return "voicing";
  if (c.lines > 0 && c.voiced === c.lines) return "voiced";
  if (c.failed > 0) return "failed";
  return "text";
}
