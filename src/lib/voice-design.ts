/**
 * Diseño de voz con ElevenLabs Voice Design vía Vulcano (ver `director/tool-groups/voice.ts`,
 * `design_character_voice`/`choose_character_voice`, y `references/03-personajes.md`). Voice Design
 * CREA la voz desde una descripción (`voice_prompt`, en inglés) y devuelve 3 previews a partir de un
 * `sample_text` (en personaje); nunca se guarda en ElevenLabs (la cuenta de empresa tiene slots
 * limitados: sin `name` ni una segunda llamada con `generated_voice_id`). Funciones PURAS (sin red,
 * sin Repo): validación de `voice_prompt`/`sample_text`, mapeo de la respuesta de Vulcano a
 * `CharacterVoice.design.previews`, y las dos fusiones (guardar las 3 previews / elegir una ya subida
 * a nuestro S3). Se prueban desde `scripts/r2v-tests/voice.test.ts`.
 */
import type { CharacterVoice } from "@/lib/types";

export const VOICE_PROMPT_MIN_CHARS = 30;
export const VOICE_PROMPT_MAX_CHARS = 1000;
export const VOICE_SAMPLE_TEXT_MIN_CHARS = 100;
export const VOICE_SAMPLE_TEXT_MAX_CHARS = 1000;

/** Etiquetas v3 entre corchetes (`[Galician accent]`, `[tired]`…): Voice Design NO las interpreta
 * (eso solo lo hace `eleven_v3` TTS) — las leería en voz alta, así que se rechazan. */
const BRACKET_TAG_RE = /\[[^\]\n]*\]/;

/** Valida `voice_prompt` (descripción EN INGLÉS de la voz): longitud 30-1000 caracteres. */
export function validateVoicePrompt(prompt: string): { ok: true } | { ok: false; error: string } {
  const len = prompt.trim().length;
  if (len < VOICE_PROMPT_MIN_CHARS || len > VOICE_PROMPT_MAX_CHARS) {
    return {
      ok: false,
      error: `voice_prompt debe tener entre ${VOICE_PROMPT_MIN_CHARS} y ${VOICE_PROMPT_MAX_CHARS} caracteres (tiene ${len}).`,
    };
  }
  return { ok: true };
}

/** Valida `sample_text` (texto EN PERSONAJE para las 3 previews): longitud 100-1000, sin etiquetas v3. */
export function validateVoiceSampleText(text: string): { ok: true } | { ok: false; error: string } {
  const trimmed = text.trim();
  const len = trimmed.length;
  if (len < VOICE_SAMPLE_TEXT_MIN_CHARS || len > VOICE_SAMPLE_TEXT_MAX_CHARS) {
    return {
      ok: false,
      error: `sample_text debe tener entre ${VOICE_SAMPLE_TEXT_MIN_CHARS} y ${VOICE_SAMPLE_TEXT_MAX_CHARS} caracteres (tiene ${len}).`,
    };
  }
  if (BRACKET_TAG_RE.test(trimmed)) {
    return {
      ok: false,
      error: "sample_text no debe llevar etiquetas v3 entre corchetes (p. ej. [tired, restrained]): Voice Design no las interpreta, las leería en voz alta. Quítalas del texto.",
    };
  }
  return { ok: true };
}

/**
 * La muestra elegida es la voz del personaje en TODA la serie: tiene que ser una voz natural y limpia.
 * Voice Design reproduce también la calidad de grabación que sugiere la descripción, y en personajes de
 * época salían voces «de radio» (filtradas, con ruido, enlatadas). Palabras que lo provocan:
 */
const AUDIO_EFFECT_RE =
  /\b(radio|walkie[- ]?talkie|telephone|phone(?:[- ]call)?|over the phone|intercom|megaphone|loudspeaker|pa system|broadcast(?:er|ing)?|announcer|newsreel|news ?reader|vintage|old[- ]time|old[- ]fashioned recording|old recording|archival|archive footage|gramophone|phonograph|vinyl|crackl\w*|static|hiss\w*|lo[- ]?fi|muffled|tinny|distorted|filtered|band[- ]?limited|reverb\w*|echo\w*|cockpit comms?|headset)\b/gi;

/** Palabras de la descripción que harían que la voz suene grabada con efecto (radio, teléfono, vintage…). */
export function findAudioEffectWords(prompt: string): string[] {
  return [...new Set((prompt.match(AUDIO_EFFECT_RE) ?? []).map((w) => w.toLowerCase()))];
}

const CLEAN_RECORDING =
  " Clean, studio-quality close-mic recording of a natural, full-range voice: no radio, telephone, vintage or lo-fi effect, no reverb, no background noise.";
const CLEAN_RECORDING_SHORT = " Clean studio recording, natural voice, no radio or vintage effect.";

/** Añade al final de `voice_prompt` la petición de grabación limpia (cabiendo en el máximo de caracteres). */
export function withCleanRecording(prompt: string): string {
  const p = prompt.trim().replace(/\.?$/, ".");
  if (p.length + CLEAN_RECORDING.length <= VOICE_PROMPT_MAX_CHARS) return p + CLEAN_RECORDING;
  if (p.length + CLEAN_RECORDING_SHORT.length <= VOICE_PROMPT_MAX_CHARS) return p + CLEAN_RECORDING_SHORT;
  return p.slice(0, VOICE_PROMPT_MAX_CHARS - CLEAN_RECORDING_SHORT.length) + CLEAN_RECORDING_SHORT;
}

export interface VoiceDesignPreview {
  generated_voice_id: string;
  url: string;
  duration_secs: number | null;
}

/** Forma mínima de la respuesta de `model/VoiceDesign` que necesitamos leer (ver `providers/vulcano.ts`). */
export interface VoiceDesignResult {
  content?: {
    text?: string;
    previews?: { generated_voice_id?: string; audio_url?: string; duration_secs?: number }[];
  };
}

/** Mapea `result.content.previews` de Vulcano a `CharacterVoice.design.previews`; descarta entradas sin audio_url/id. */
export function mapVoiceDesignPreviews(result: VoiceDesignResult): VoiceDesignPreview[] {
  const raw = result.content?.previews ?? [];
  return raw
    .filter((p): p is { generated_voice_id: string; audio_url: string; duration_secs?: number } => typeof p.audio_url === "string" && !!p.generated_voice_id)
    .map((p) => ({
      generated_voice_id: p.generated_voice_id,
      url: p.audio_url,
      duration_secs: typeof p.duration_secs === "number" ? p.duration_secs : null,
    }));
}

/**
 * Fusiona un nuevo diseño (3 previews recién generadas) en `Character.voice`: solo toca `design`
 * (reemplaza el anterior si lo había), NUNCA `sample_url` — la muestra elegida la vez anterior sigue
 * siendo la voz real del personaje hasta que el usuario elija una de las nuevas con `choose_character_voice`.
 */
export function mergeVoiceDesign(
  current: CharacterVoice | null | undefined,
  design: { prompt: string; text: string; previews: VoiceDesignPreview[]; createdAt: string },
): CharacterVoice {
  return {
    ...(current ?? {}),
    design: { prompt: design.prompt, text: design.text, previews: design.previews, created_at: design.createdAt, chosen_index: null },
  };
}

/** Índice 1|2|3 (como lo pide el usuario/Director) al índice 0-based del array `previews`. */
export function previewArrayIndex(preview: number): number {
  return preview - 1;
}

/**
 * Fusiona la elección del usuario (preview N → ya copiada a nuestro S3) en `Character.voice`: fija
 * `sample_url`/`sample_text`/`engine`/`generated_at` y marca `design.chosen_index`, conservando el resto
 * (`description`, `voice_ids`…).
 */
export function mergeVoiceChoice(
  current: CharacterVoice | null | undefined,
  opts: { preview: number; sampleUrl: string; generatedAt: string },
): CharacterVoice {
  const design = current?.design;
  return {
    ...(current ?? {}),
    sample_url: opts.sampleUrl,
    sample_text: design?.text ?? current?.sample_text ?? null,
    engine: "voice_design",
    generated_at: opts.generatedAt,
    ...(design ? { design: { ...design, chosen_index: opts.preview } } : {}),
  };
}

/** Tarjeta de elección de las muestras (la emite `design_character_voice` y la reconstruye
 * `chat-reconstruct.ts` al recargar): una opción con reproductor por muestra + «Otras 3» + «Ajustar».
 * Las etiquetas llevan el nombre del personaje para que la respuesta sea inequívoca aunque haya varias
 * tarjetas en el mismo turno. */
export function voicePickOptions(name: string, urls: string[]): {
  question: string;
  options: { label: string; description?: string; audio_url?: string }[];
} {
  return {
    question: `Escucha las muestras de ${name} y elige una`,
    options: [
      ...urls.map((url, idx) => ({ label: `Muestra ${idx + 1} de ${name}`, audio_url: url })),
      { label: `Otras 3 muestras de ${name}`, description: "Sin coste, misma voz descrita" },
      { label: `Ajustar la voz de ${name}`, description: "Cambia la descripción y prueba de nuevo" },
    ],
  };
}

/** Enlaces `[Muestra N de Nombre](url)` del resultado de `design_character_voice` → nombre + URLs. */
export function parseVoiceDesignLinks(text: string): { name: string; urls: string[] } | null {
  const re = /\[Muestra (\d+) de ([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  const urls: string[] = [];
  let name = "";
  for (const m of text.matchAll(re)) {
    name = m[2];
    urls.push(m[3]);
  }
  return urls.length > 0 ? { name, urls } : null;
}
