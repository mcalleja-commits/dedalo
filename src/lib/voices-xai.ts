/**
 * Catálogo ESTÁTICO de voces de Grok (xAI TTS, `grok-imagine-video-1.5`): las 28 voces reales del
 * catálogo de xAI (`GET https://api.x.ai/v1/tts/voices`), con descriptores derivados de un análisis
 * acústico real de una muestra en español (`scripts/voices/xai-es-ES-analysis.json`), NO inventados.
 *
 * `R2V_REGISTRY` (`src/lib/r2v/registry.ts`) exige para Grok un `voice_id` de ESTE catálogo en
 * `Character.voice.voice_ids.xai` (nunca audio propio): por eso Dédalo necesita elegir uno por
 * personaje, no solo describir la voz en texto. Ver `src/lib/voice-xai-match.ts` (elección) y
 * `director/tool-groups/voice.ts` (`list_provider_voices`/`set_character_provider_voice`).
 *
 * Los descriptores NO sustituyen a `Character.voice.description`: son una clasificación aproximada
 * (terciles dentro de cada sexo) para poder EXPLICAR y COMPARAR voces, no una medida exacta de timbre.
 */

export type XaiVoiceGender = "male" | "female";
export type XaiPitch = "grave" | "medio" | "agudo";
export type XaiExpressiveness = "monótona" | "media" | "expresiva";
export type XaiPace = "pausada" | "media" | "rápida";
export type XaiEnergy = "suave" | "media" | "intensa";

export interface XaiVoiceEntry {
  voice_id: string;
  name: string;
  gender: XaiVoiceGender;
  pitch: XaiPitch;
  expressiveness: XaiExpressiveness;
  pace: XaiPace;
  energy: XaiEnergy;
  /** Métricas crudas del análisis (Hz, Hz, segundos, RMS) — las usa `voice-xai-match.ts` para desempatar. */
  f0_median: number;
  f0_range: number;
  duration_s: number;
  energy_raw: number;
  /** URL de la preview en español (hoy la única grabada) + si es un fallback (el idioma pedido no es es-ES). */
  previewUrl(language?: string | null): { url: string; isSpanishFallback: boolean };
}

/** Idiomas con preview real grabada hoy (ver `scripts/voices/xai-previews.mjs` para añadir otros). */
const RECORDED_PREVIEW_LANGUAGES = ["es-es"];

/** URL + aviso de fallback de la preview de una voz para un idioma de serie dado. */
export function xaiVoicePreviewUrl(voiceId: string, language?: string | null): { url: string; isSpanishFallback: boolean } {
  const normalized = (language ?? "es-es").toLowerCase();
  const effective = RECORDED_PREVIEW_LANGUAGES.includes(normalized) ? normalized : "es-es";
  return {
    url: `/voices/xai/${effective === "es-es" ? "es-ES" : effective}/${voiceId}.mp3`,
    isSpanishFallback: effective !== normalized,
  };
}

/**
 * Datos crudos del análisis real (`scripts/voices/xai-es-ES-analysis.json`, 13-12-2026): voice_id,
 * sexo, f0 mediana (Hz), f0 rango p90-p10 (Hz, expresividad), duración (s, mismo texto para las 28) y
 * energía (RMS). Cambia SOLO si se regenera el análisis (`xai-previews.mjs`) y se copian aquí los
 * valores nuevos: este fichero no lee el JSON en runtime (catálogo estático, sin I/O).
 */
const RAW_ANALYSIS: [string, XaiVoiceGender, number, number, number, number][] = [
  ["liora", "female", 174, 132, 9.96, 0.081],
  ["luna", "female", 176, 92, 9.34, 0.065],
  ["eve", "female", 184, 110, 9.65, 0.086],
  ["aurora", "female", 186, 91, 9.34, 0.067],
  ["celeste", "female", 211, 132, 9, 0.067],
  ["ursa", "female", 211, 151, 9.96, 0.085],
  ["ara", "female", 216, 88, 9.65, 0.076],
  ["iris", "female", 222, 100, 9, 0.068],
  ["carina", "female", 225, 171, 9, 0.065],
  ["helios", "male", 94, 44, 9, 0.068],
  ["orion", "male", 102, 88, 9.96, 0.061],
  ["zenith", "male", 105, 51, 8.69, 0.056],
  ["rex", "male", 109, 66, 9.34, 0.08],
  ["perseus", "male", 110, 65, 9, 0.075],
  ["altair", "male", 112, 43, 9.65, 0.076],
  ["lux", "male", 117, 43, 9.34, 0.072],
  ["castor", "male", 119, 61, 8.69, 0.066],
  ["kepler", "male", 119, 85, 9, 0.068],
  ["zagan", "male", 119, 64, 10.92, 0.077],
  ["cosmo", "male", 120, 64, 9.34, 0.066],
  ["rigel", "male", 121, 68, 9.65, 0.067],
  ["naksh", "male", 128, 88, 9.34, 0.081],
  ["leo", "male", 130, 56, 9.96, 0.073],
  ["sirius", "male", 134, 73, 8.69, 0.068],
  ["sal", "male", 136, 87, 9.34, 0.074],
  ["lumen", "male", 138, 66, 8.69, 0.064],
  ["atlas", "male", 152, 74, 9.65, 0.076],
  ["helix", "male", 157, 82, 9, 0.074],
];

/** Posición (0, 1 o 2) de `rank` dentro de `n` elementos ordenados, repartidos en 3 tramos lo más
 * iguales posible (igual método que un tercil, sin interpolar). Rank 0-based, orden ascendente. */
export function tercileBucket(rank: number, n: number): 0 | 1 | 2 {
  const b = Math.floor((rank * 3) / n);
  return (b > 2 ? 2 : b) as 0 | 1 | 2;
}

/** Posiciones (ranks) de `values` en orden ascendente, estable (empate = conserva el orden de entrada). */
function ranksOf(values: number[]): number[] {
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b] || a - b);
  const ranks = new Array<number>(values.length);
  order.forEach((originalIndex, rank) => (ranks[originalIndex] = rank));
  return ranks;
}

const PITCH_LABELS: XaiPitch[] = ["grave", "medio", "agudo"];
const EXPRESSIVENESS_LABELS: XaiExpressiveness[] = ["monótona", "media", "expresiva"];
const PACE_LABELS: XaiPace[] = ["rápida", "media", "pausada"]; // ascendente en duración: más corta = más rápida
const ENERGY_LABELS: XaiEnergy[] = ["suave", "media", "intensa"];

/**
 * Deriva el catálogo completo (descriptores por tercil, DENTRO de cada sexo) a partir de los datos
 * crudos. Pura y determinista: la usa `scripts/r2v-tests/*.test.ts` para probar la derivación sin
 * depender del catálogo ya calculado (`XAI_VOICES`). `raw` es inyectable solo para los tests.
 */
export function deriveXaiVoiceCatalog(raw: readonly (readonly [string, XaiVoiceGender, number, number, number, number])[] = RAW_ANALYSIS): XaiVoiceEntry[] {
  const genders: XaiVoiceGender[] = ["male", "female"];
  const result: XaiVoiceEntry[] = [];

  for (const gender of genders) {
    const group = raw.filter((r) => r[1] === gender);
    const n = group.length;
    const pitchRanks = ranksOf(group.map((r) => r[2]));
    const expressivenessRanks = ranksOf(group.map((r) => r[3]));
    const paceRanks = ranksOf(group.map((r) => r[4])); // ascendente en duración → bucket0 = más corta = rápida
    const energyRanks = ranksOf(group.map((r) => r[5]));

    group.forEach(([voice_id, g, f0_median, f0_range, duration_s, energy_raw], i) => {
      const entry: XaiVoiceEntry = {
        voice_id,
        name: voice_id.charAt(0).toUpperCase() + voice_id.slice(1),
        gender: g,
        pitch: PITCH_LABELS[tercileBucket(pitchRanks[i], n)],
        expressiveness: EXPRESSIVENESS_LABELS[tercileBucket(expressivenessRanks[i], n)],
        pace: PACE_LABELS[tercileBucket(paceRanks[i], n)],
        energy: ENERGY_LABELS[tercileBucket(energyRanks[i], n)],
        f0_median,
        f0_range,
        duration_s,
        energy_raw,
        previewUrl(language) {
          return xaiVoicePreviewUrl(voice_id, language);
        },
      };
      result.push(entry);
    });
  }
  return result;
}

/** Catálogo real de Grok ya derivado (28 voces). Calculado una sola vez al cargar el módulo. */
export const XAI_VOICES: XaiVoiceEntry[] = deriveXaiVoiceCatalog();

/** Busca una voz del catálogo por `voice_id`; `null` si no existe. */
export function findXaiVoice(voiceId: string): XaiVoiceEntry | null {
  return XAI_VOICES.find((v) => v.voice_id === voiceId) ?? null;
}
