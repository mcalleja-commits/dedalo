/**
 * Elige qué voces del catálogo de Grok (`src/lib/voices-xai.ts`) encajan mejor con la voz descrita de
 * un personaje. Pura y determinista (sin Repo, sin red): mismas entradas, mismo resultado siempre — se
 * prueba desde `scripts/r2v-tests/voice.test.ts`. La usan `list_provider_voices`
 * (`director/tool-groups/voice.ts`) y el bloque «Voz en Grok» de `CharacterCard.tsx`.
 *
 * El personaje no tiene un campo `gender`: se infiere de `Character.voice.description` (o se da como
 * parámetro) buscando palabras clave en español. Si no se puede inferir ni se da, se valoran las 28
 * voces sin filtrar por sexo (mejor eso que adivinar mal).
 */
import { XAI_VOICES, type XaiVoiceEntry, type XaiVoiceGender } from "./voices-xai";

export type { XaiVoiceGender } from "./voices-xai";

type Criterion = "pitch" | "expressiveness" | "pace" | "energy";
/** Extremo de la característica que pide la descripción: 0 = el tercil más bajo, 2 = el más alto. */
type Target = 0 | 2;

export interface RankXaiVoicesOptions {
  /** Si se omite, se infiere de `description` (ver `inferXaiGenderFromDescription`); si no se puede, se valoran las 28 voces. */
  gender?: XaiVoiceGender | null;
  description?: string | null;
  /** Reservado para cuando haya previews en más idiomas; hoy no afecta al orden (solo a `previewUrl`). */
  language?: string | null;
  topN?: number;
  /** Catálogo sobre el que ordenar (p. ej. el vivo de Vulcano, `voices-xai-live.ts`); por defecto, el estático. */
  voices?: XaiVoiceEntry[];
}

export interface RankedXaiVoice {
  voice: XaiVoiceEntry;
  score: number;
  reason: string;
}

/** Quita acentos y pasa a minúsculas, para que el matching de palabras clave no dependa de tildes. */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

const MALE_WORDS = ["hombre", "masculin", "varon", "chico", "nino"];
const FEMALE_WORDS = ["mujer", "femenin", "chica", "nina"];

/**
 * Sexo a partir de palabras clave en español (incluida la línea estructurada "Sexo: …" de la
 * checklist de `03-personajes.md`, que son las mismas palabras en otra posición). `null` si no hay
 * ninguna palabra clara, o si aparecen las de los dos sexos a la vez (ambiguo: mejor no decidir).
 */
export function inferXaiGenderFromDescription(description?: string | null): XaiVoiceGender | null {
  if (!description) return null;
  const text = normalize(description);
  const male = MALE_WORDS.some((w) => text.includes(w));
  const female = FEMALE_WORDS.some((w) => text.includes(w));
  if (male && !female) return "male";
  if (female && !male) return "female";
  return null;
}

/** Palabras clave → qué característica piden y en qué extremo (ver tabla de la tarea en el encargo). */
const KEYWORD_RULES: { words: string[]; criterion: Criterion; target: Target }[] = [
  { words: ["grave", "profunda", "baja"], criterion: "pitch", target: 0 },
  { words: ["aguda", "alta"], criterion: "pitch", target: 2 },
  { words: ["monotona", "plana", "contenida"], criterion: "expressiveness", target: 0 },
  { words: ["expresiva", "cantarina", "viva"], criterion: "expressiveness", target: 2 },
  { words: ["pausada", "lenta"], criterion: "pace", target: 2 },
  { words: ["rapida", "atropellada"], criterion: "pace", target: 0 },
  { words: ["suave", "susurro"], criterion: "energy", target: 0 },
  { words: ["potente", "energica", "fuerte"], criterion: "energy", target: 2 },
  // Pistas de edad: niño/niña/infantil → el tono más agudo de su sexo; anciano/mayor → más grave y pausado.
  { words: ["infantil", "nino", "nina"], criterion: "pitch", target: 2 },
  { words: ["anciano", "mayor"], criterion: "pitch", target: 0 },
  { words: ["anciano", "mayor"], criterion: "pace", target: 2 },
];

/** Criterios que pide la descripción (sin duplicar por criterio: la última regla que case manda). */
function matchCriteria(description?: string | null): Map<Criterion, Target> {
  const matched = new Map<Criterion, Target>();
  if (!description) return matched;
  const text = normalize(description);
  for (const rule of KEYWORD_RULES) {
    if (rule.words.some((w) => text.includes(w))) matched.set(rule.criterion, rule.target);
  }
  return matched;
}

const BUCKET_LABELS: Record<Criterion, [string, string, string]> = {
  pitch: ["grave", "medio", "agudo"],
  expressiveness: ["monótona", "media", "expresiva"],
  pace: ["rápida", "media", "pausada"],
  energy: ["suave", "media", "intensa"],
};

function bucketOf(voice: XaiVoiceEntry, criterion: Criterion): 0 | 1 | 2 {
  return BUCKET_LABELS[criterion].indexOf(voice[criterion]) as 0 | 1 | 2;
}

/** Puntos de UN criterio: 2 si la voz está en el tercil pedido, 1 si es el contiguo, 0 si es el opuesto. */
function criterionScore(voice: XaiVoiceEntry, criterion: Criterion, target: Target): number {
  return 2 - Math.abs(bucketOf(voice, criterion) - target);
}

/** Métrica cruda de cada criterio, para desempatar dentro del mismo tercil (más cerca del extremo pedido). */
function rawValue(voice: XaiVoiceEntry, criterion: Criterion): number {
  if (criterion === "pitch") return voice.f0_median;
  if (criterion === "expressiveness") return voice.f0_range;
  if (criterion === "pace") return voice.duration_s;
  return voice.energy_raw;
}

/** Escala aproximada de cada métrica cruda, solo para que el desempate no quede dominado por la unidad con más rango. */
const RAW_SCALE: Record<Criterion, number> = { pitch: 200, expressiveness: 150, pace: 12, energy: 0.1 };

function tieBreakValue(voice: XaiVoiceEntry, matched: Map<Criterion, Target>): number {
  let total = 0;
  for (const [criterion, target] of matched) {
    const normalized = rawValue(voice, criterion) / RAW_SCALE[criterion];
    total += target === 2 ? normalized : -normalized;
  }
  return total;
}

/** Resumen corto en español de cómo suena una voz: siempre los cuatro descriptores, para que el
 * usuario pueda comparar aunque no coincidan exactamente con lo que pidió. */
function describeVoice(voice: XaiVoiceEntry): string {
  return `Tono ${voice.pitch}, ritmo ${voice.pace}, expresividad ${voice.expressiveness}, energía ${voice.energy}.`;
}

/**
 * Ordena el catálogo de voces de Grok por cercanía a lo que pide `description` (y filtra por `gender`,
 * dado o inferido de la propia descripción). Determinista: mismo input, mismo orden siempre.
 */
export function rankXaiVoices(opts: RankXaiVoicesOptions): RankedXaiVoice[] {
  const { description = null, topN = 28 } = opts;
  const gender = opts.gender ?? inferXaiGenderFromDescription(description);
  const all = opts.voices ?? XAI_VOICES;
  const pool = gender ? all.filter((v) => v.gender === gender) : all;
  const matched = matchCriteria(description);

  return pool
    .map((voice) => ({
      voice,
      score: Array.from(matched.entries()).reduce((sum, [criterion, target]) => sum + criterionScore(voice, criterion, target), 0),
      tie: tieBreakValue(voice, matched),
    }))
    .sort((a, b) => b.score - a.score || b.tie - a.tie || a.voice.voice_id.localeCompare(b.voice.voice_id))
    .slice(0, Math.max(1, topN))
    .map(({ voice, score }) => ({ voice, score, reason: describeVoice(voice) }));
}
