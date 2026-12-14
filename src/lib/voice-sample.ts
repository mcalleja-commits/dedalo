/**
 * Muestra de voz de un personaje (ElevenLabs `eleven_v3` vía Vulcano, ver `generate_character_voice`
 * en `director/tool-groups/voice.ts`). Funciones PURAS (sin Repo, sin red): validación del texto,
 * estimación de coste, elección de voz por defecto y la fusión que persiste el resultado en
 * `Character.voice` (`jobs/targets.ts`). Se prueban desde `scripts/r2v-tests/voice.test.ts`.
 */
import type { CharacterVoice } from "@/lib/types";
import { VOICES, type VoiceOption } from "@/lib/voices";
import { resolveCharacterGender, type CharacterGender, type GenderResolvableCharacter } from "@/lib/character-gender";

/** Motor TTS que usa Dédalo (interpreta etiquetas `[acento]`/`[tono]`, no las lee en voz alta). */
export const ELEVEN_V3_ENGINE = "eleven_v3";

/** Precio real de ElevenLabs `eleven_v3` vía Vulcano: 0,08 $ por cada 1000 caracteres. */
export const ELEVEN_V3_COST_PER_1000_CHARS = 0.08;

export const SAMPLE_TEXT_MIN_CHARS = 150;
export const SAMPLE_TEXT_MAX_CHARS = 300;

/** Coste estimado (USD) de generar una muestra de voz con `eleven_v3` para este texto. */
export function estimateVoiceSampleCostUsd(text: string): number {
  return (text.length * ELEVEN_V3_COST_PER_1000_CHARS) / 1000;
}

/** ¿El texto empieza por al menos una etiqueta v3 entre corchetes (acento, tono, delivery)? */
function hasLeadingTag(text: string): boolean {
  return /^\s*(\[[^\]]+\]\s*)+/.test(text);
}

/**
 * Valida `sample_text`: longitud 150-300 caracteres y al menos una etiqueta v3 al principio
 * (`[Galician accent from Galicia, Spain] [tired, restrained] …`). No valida idioma ni contenido.
 */
export function validateSampleText(text: string): { ok: true } | { ok: false; error: string } {
  const len = text.trim().length;
  if (len < SAMPLE_TEXT_MIN_CHARS || len > SAMPLE_TEXT_MAX_CHARS) {
    return { ok: false, error: `El texto de la muestra debe tener entre ${SAMPLE_TEXT_MIN_CHARS} y ${SAMPLE_TEXT_MAX_CHARS} caracteres (tiene ${len}).` };
  }
  if (!hasLeadingTag(text)) {
    return { ok: false, error: 'El texto debe empezar con etiquetas v3 entre corchetes (acento y tono), p. ej. "[Galician accent from Galicia, Spain] [tired, restrained] …".' };
  }
  return { ok: true };
}

/** Personaje mínimo que necesitan los helpers de abajo (subconjunto de `Character`). */
export interface VoiceSampleCharacter extends GenderResolvableCharacter {
  name: string;
  voice?: Pick<CharacterVoice, "description" | "voice_ids"> | null;
  voice_description?: string | null;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Palabra clave de la descripción → voces del catálogo que mejor encajan (ver `VOICES`). */
const VOICE_KEYWORD_RULES: { words: string[]; labels: string[] }[] = [
  { words: ["grave", "profunda"], labels: ["George", "Adam"] },
  { words: ["aspera", "ronca", "madura", "anciano", "anciana", "viejo", "vieja"], labels: ["Bill"] },
  { words: ["joven", "suave"], labels: ["Sarah", "Liam"] },
  { words: ["calida", "etere"], labels: ["Matilda"] },
  { words: ["cercana", "protagonista"], labels: ["Sara Martín"] },
  { words: ["firme", "locutor"], labels: ["Daniel"] },
  { words: ["neutra", "serena"], labels: ["Liam"] },
  { words: ["narrador"], labels: ["George"] },
];

/** Texto completo con el que se decide la voz: descripción estructurada + descripción libre para el guion. */
function voiceText(character: VoiceSampleCharacter): string {
  return normalize([character.voice?.description, character.voice_description].filter((s): s is string => !!s).join(" "));
}

/**
 * Puntos por voz según las palabras clave presentes en `text`: suma CUÁNTAS palabras de cada regla
 * coinciden (no solo si hay alguna), para que una regla muy específica con varios aciertos (p. ej.
 * "áspera" + "anciano" → Bill) no quede empatada ni pierda contra una regla genérica de una sola
 * palabra compartida por varias voces (p. ej. "grave" → George/Adam).
 */
function scoreVoicesByKeywords(text: string, catalog: VoiceOption[]): Map<string, number> {
  const scores = new Map<string, number>();
  for (const rule of VOICE_KEYWORD_RULES) {
    const hits = rule.words.filter((w) => text.includes(w)).length;
    if (hits === 0) continue;
    for (const label of rule.labels) {
      const voice = catalog.find((v) => v.label === label);
      if (voice) scores.set(voice.id, (scores.get(voice.id) ?? 0) + hits);
    }
  }
  return scores;
}

/** Voz neutra de respaldo cuando no hay sexo ni palabra clave: NUNCA una por defecto al azar/femenina. */
const NEUTRAL_FALLBACK_LABEL = "Liam";

/**
 * Id de voz ElevenLabs por defecto: el ya elegido (si se regenera); si no, se filtra el catálogo por
 * el sexo del personaje (`resolveCharacterGender`: `gender` si está, si no se infiere de toda la
 * ficha) y, dentro de ese filtro, se puntúa por palabras clave de la descripción contra `VOICES[].note`
 * (grave/profunda, áspera/ronca/madura/anciano, joven/suave, cálida…). Sin sexo conocido NUNCA se cae
 * a la primera del catálogo a ciegas (sería casi siempre femenina): se puntúa igualmente por palabra
 * clave entre las 8, y si tampoco hay ninguna, a una voz neutra (`Liam`), nunca a una al azar.
 */
export function pickDefaultVoiceId(character: VoiceSampleCharacter, catalog: VoiceOption[] = VOICES): string {
  const gender = resolveCharacterGender(character);
  // La voz ya guardada se reusa solo si encaja con el sexo: antes el fallback era siempre la primera del
  // catálogo (Sara Martín, femenina), y hay personajes masculinos que la tienen guardada por error.
  const saved = character.voice?.voice_ids?.elevenlabs;
  if (saved && !voiceGenderMismatch(saved, gender, catalog)) return saved;

  const pool = gender ? catalog.filter((v) => v.gender === gender) : catalog;
  const scores = scoreVoicesByKeywords(voiceText(character), catalog);

  let best: VoiceOption | null = null;
  let bestScore = 0;
  for (const voice of pool) {
    const score = scores.get(voice.id) ?? 0;
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  if (best) return best.id;
  if (gender) return pool[0]?.id ?? catalog[0]?.id ?? "";
  return catalog.find((v) => v.label === NEUTRAL_FALLBACK_LABEL)?.id ?? catalog[0]?.id ?? "";
}

/** ¿`voiceId` es de un sexo que contradice `gender`? `false` si falta cualquiera de los dos datos. */
export function voiceGenderMismatch(voiceId: string, gender: CharacterGender | null, catalog: VoiceOption[] = VOICES): boolean {
  if (!gender) return false;
  const voice = catalog.find((v) => v.id === voiceId);
  return !!voice && voice.gender !== gender;
}

/**
 * Acento regional → etiqueta v3 en inglés (el motor interpreta las etiquetas, no las lee en voz
 * alta). Las palabras son STEMS sin la terminación de género ("galleg" cubre "gallego"/"gallega"),
 * igual que "masculin"/"femenin" en `character-gender.ts`.
 */
const ACCENT_TAG_RULES: { words: string[]; tag: string }[] = [
  { words: ["galleg", "galicia"], tag: "Galician accent from Galicia, Spain" },
  { words: ["andaluz", "andalucia"], tag: "Andalusian accent from Andalusia, Spain" },
  { words: ["catalan", "cataluna", "barcelona"], tag: "Catalan-accented Spanish from Barcelona" },
  { words: ["canari"], tag: "Canarian accent from the Canary Islands, Spain" },
  { words: ["vasc", "euskadi"], tag: "Basque-accented Spanish" },
  { words: ["madrilen", "madrid", "castellan"], tag: "Castilian Spanish accent from Madrid" },
  { words: ["mexican", "mexico"], tag: "Mexican Spanish accent" },
  { words: ["argentin"], tag: "Argentinian Spanish (Rioplatense) accent" },
];
/** Edad/tono → etiquetas v3 en inglés, combinadas en UN solo bloque (p. ej. "[old, hoarse, slow]"). */
const TONE_TAG_RULES: { words: string[]; tag: string }[] = [
  { words: ["anciano", "anciana", "viejo", "vieja", "mayor"], tag: "old" },
  { words: ["aspera", "ronca"], tag: "hoarse" },
  { words: ["grave", "profunda"], tag: "deep" },
  { words: ["pausada", "lenta"], tag: "slow" },
  { words: ["cansado", "cansada"], tag: "tired" },
  { words: ["firme"], tag: "firm" },
  { words: ["calida"], tag: "warm" },
  { words: ["joven"], tag: "youthful" },
  { words: ["aguda", "infantil"], tag: "high-pitched" },
  { words: ["susurro", "suave"], tag: "soft" },
  { words: ["energica", "potente", "fuerte"], tag: "energetic" },
  { words: ["contenida"], tag: "restrained" },
];

/** Etiquetas v3 (acento + tono) EN INGLÉS a partir de la descripción de voz; genérica si no hay ninguna pista. */
/** Expuesta para `scripts/r2v-tests/voice.test.ts` (comprobar el recorte por palabra completa). */
export function buildV3Tag(description: string): string {
  const text = normalize(description);
  const accent = ACCENT_TAG_RULES.find((r) => r.words.some((w) => text.includes(w)));
  const tones = [...new Set(TONE_TAG_RULES.filter((r) => r.words.some((w) => text.includes(w))).map((r) => r.tag))].slice(0, 4);
  const blocks = [accent ? `[${accent.tag}]` : null, tones.length ? `[${tones.join(", ")}]` : null].filter((b): b is string => !!b);
  return blocks.length ? blocks.join(" ") : "[neutral voice, warm tone]";
}

/**
 * Texto de muestra por defecto cuando quien llama a la tool no da uno (p. ej. el botón "Generar voz"
 * del estudio): compone una frase corta EN PRIMERA PERSONA y EN PERSONAJE (sin mencionar que es "una
 * muestra de mi voz") a partir de la descripción de voz ya guardada, con etiquetas v3 en inglés de
 * acento y tono, recortada por palabra completa o rellenada para caer dentro de 150-300 caracteres.
 * Es solo un punto de partida: el Director escribe uno mejor con `references/03-personajes.md`.
 */
export function composeDefaultSampleText(character: VoiceSampleCharacter): string {
  const desc = (character.voice?.description ?? character.voice_description ?? "").trim();
  const tag = buildV3Tag(desc);
  let text = `${tag} Hola, soy ${character.name}. Hoy quiero contarte algo, aunque sea solo un momento, antes de que todo vuelva a su sitio de siempre.`;
  if (text.length > SAMPLE_TEXT_MAX_CHARS) {
    // Recorta por palabra completa (nunca a mitad de una): retrocede hasta el último espacio.
    text = `${text.slice(0, SAMPLE_TEXT_MAX_CHARS - 1).replace(/\s+\S*$/, "").trimEnd()}…`;
  }
  if (text.length < SAMPLE_TEXT_MIN_CHARS) text += " Así soy yo, sin más vueltas ni adornos.";
  return text;
}

/** Resultado de decidir si una generación de muestra de voz debe pararse a confirmar, bloquearse o seguir. */
export type VoiceSampleDecision =
  | { kind: "confirm"; cost: number }
  | { kind: "blocked"; cost: number; cap: number }
  | { kind: "generate"; cost: number };

/**
 * Puerta de coste/confirmación (misma forma que `elementImageGate` en `tool-groups/shared.ts`, pero
 * con coste variable según la longitud del texto en vez de uno fijo). `dryRun` SIEMPRE para; si no,
 * para también cuando quien llama necesita confirmación explícita (`requiresUserConfirmation`, actor
 * "user" de la UI) y todavía no la dio (`confirmed`).
 */
export function decideVoiceSampleAction(opts: {
  costUsd: number;
  budgetCapUsd: number;
  dryRun?: boolean;
  requiresUserConfirmation: boolean;
  confirmed?: boolean;
}): VoiceSampleDecision {
  if (opts.costUsd > opts.budgetCapUsd) return { kind: "blocked", cost: opts.costUsd, cap: opts.budgetCapUsd };
  if (opts.dryRun || (opts.requiresUserConfirmation && !opts.confirmed)) return { kind: "confirm", cost: opts.costUsd };
  return { kind: "generate", cost: opts.costUsd };
}

/**
 * Fusiona el resultado de un job de voz en `Character.voice`: fija `sample_url` y, si se conoce el
 * `voice_id` usado, también `voice_ids.elevenlabs`; conserva `description` y el resto de campos ya
 * guardados. La usa `jobs/targets.ts` (target `{entity:"character", field:"voice_sample_url"}`).
 */
export function mergeVoiceSample(
  current: CharacterVoice | null | undefined,
  url: string,
  opts?: { voiceId?: string | null; sampleText?: string | null; engine?: string | null; generatedAt?: string | null },
): CharacterVoice {
  return {
    ...(current ?? {}),
    sample_url: url,
    ...(opts?.voiceId ? { voice_ids: { ...(current?.voice_ids ?? {}), elevenlabs: opts.voiceId } } : {}),
    ...(opts?.sampleText !== undefined ? { sample_text: opts.sampleText } : {}),
    ...(opts?.engine !== undefined ? { engine: opts.engine } : {}),
    ...(opts?.generatedAt !== undefined ? { generated_at: opts.generatedAt } : {}),
  };
}
