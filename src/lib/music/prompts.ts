/**
 * Construcción de prompts exactos para música, efectos y narración, y estimación de costes.
 *
 * - **Música** (Eleven Music, `music_v2_5`): prompt del cue + matiz de la escena + intensidad +
 *   leitmotivs + duración EXACTA (3-600 s). Coste: 0.275 USD/min (~0.00458 USD/s). Si el tramo cruza
 *   un cambio de tensión, se puede usar `composition_plan` con secciones.
 * - **Efectos y ambiente** (ElevenLabs Sound Effects, `sound_effects`): prompt EN INGLÉS del ambiente
 *   en bucle (≤30 s, loop:true). Coste: 0.0032 USD/s.
 * - **Narración** (TextToSpeech con la voz del narrador): texto + voz del personaje narrador
 *   (Character con kind="narrator"). Coste: 0.08 USD/1000 caracteres (eleven_v4).
 */
import type { MusicKit, MusicCue, MusicFunction, MontageNarration, MontageAmbience, MontageMusic, SceneMusic, MontageMusicSection } from "@/lib/types";

/** Precio de Eleven Music en USD por segundo (0.275 USD/min). */
export const MUSIC_COST_PER_SECOND = 0.0045833;

/** Precio de ElevenLabs Sound Effects en USD por segundo. */
export const SFX_COST_PER_SECOND = 0.0032;

/** Precio de ElevenLabs TTS (eleven_v4) en USD por 1000 caracteres. */
export const TTS_COST_PER_1000_CHARS = 0.08;

/**
 * Estimación del audio del MONTAJE FINAL de un episodio (música + ambiente a lo largo de toda su duración),
 * antes de que exista el montaje: la usan `estimate_production_cost` y `generate_episode` para incluirla en
 * el coste que confirma el usuario (27-12-2026: el lote de producción termina con el montaje final).
 */
export function estimateMontageAudioUsd(totalSeconds: number): number {
  return Math.max(0, totalSeconds) * (MUSIC_COST_PER_SECOND + SFX_COST_PER_SECOND);
}

/** Duración máxima de un tramo de música continua (10 min = 600 s, límite de Eleven Music). */
export const MAX_MUSIC_DURATION_SECONDS = 600;

/** Duración máxima de un efecto/ambiente (30 s, límite de Sound Effects). */
export const MAX_SFX_DURATION_SECONDS = 30;

export interface MusicPromptResult {
  /** Prompt EXACTO a enviar a Eleven Music (cue + matiz + duración). */
  prompt: string;
  duration_seconds: number;
  /** Plan de composición si el tramo cruza cambios de tensión (secciones con duración e intensidad). */
  composition_plan?: { sections: { duration_seconds: number; intensity: string; description: string }[] };
  /** Leitmotivs que deben sonar (IDs). */
  leitmotif_ids?: string[];
  /** Coste estimado (USD). */
  cost_usd: number;
}

/**
 * Construye el prompt exacto de un tramo de música a partir del cue del kit y el matiz de la escena.
 * - **Prompt base**: el del cue (`MusicCue.prompt`).
 * - **Matiz**: lo que pide la escena (`SceneMusic.mood`), p. ej. "tensión que crece hasta el golpe final".
 * - **Leitmotivs**: los que deben sonar (`SceneMusic.leitmotif_ids` o `MusicCue.leitmotif_ids`).
 * - **Duración**: EXACTA en segundos (Eleven Music respeta el duration_seconds).
 *
 * Si el tramo es largo y cruza un cambio de tensión (p. ej. calma → batalla), se puede usar
 * `composition_plan` con secciones (aquí solo se devuelve si se pasa `sections` explícitamente;
 * el montador decide cuándo usarlo).
 */
export function buildMusicPrompt(opts: {
  cue: MusicCue;
  mood: string;
  duration_seconds: number;
  leitmotif_ids?: string[];
  kit: MusicKit;
  sections?: { duration_seconds: number; intensity: 1 | 2 | 3 | 4 | 5; description: string }[];
}): MusicPromptResult {
  const { cue, mood, duration_seconds, leitmotif_ids, kit, sections } = opts;
  if (duration_seconds < 3 || duration_seconds > MAX_MUSIC_DURATION_SECONDS) {
    throw new Error(`Duración de música debe estar entre 3 y ${MAX_MUSIC_DURATION_SECONDS} s.`);
  }

  // Leitmotivs: los de la escena + los del cue.
  const lmIds = new Set([...(leitmotif_ids ?? []), ...(cue.leitmotif_ids ?? [])]);
  const lms = kit.leitmotifs.filter((lm) => lmIds.has(lm.id));
  const lmText = lms.length ? ` Leitmotifs: ${lms.map((lm) => `${lm.label} (${lm.description}, ${lm.instruments})`).join("; ")}.` : "";

  // Prompt: cue + matiz + leitmotivs + duración.
  const moodText = mood ? ` Mood: ${mood}.` : "";
  const prompt = `${cue.prompt}.${moodText}${lmText} Duration: exactly ${duration_seconds} seconds.`;

  // Plan de composición: si se da, se devuelve con las secciones.
  const composition_plan = sections
    ? {
        sections: sections.map((s) => ({
          duration_seconds: s.duration_seconds,
          intensity: s.intensity === 1 ? "calm" : s.intensity === 2 ? "low" : s.intensity === 3 ? "medium" : s.intensity === 4 ? "high" : "epic",
          description: s.description,
        })),
      }
    : undefined;

  return {
    prompt,
    duration_seconds,
    composition_plan,
    leitmotif_ids: Array.from(lmIds),
    cost_usd: duration_seconds * MUSIC_COST_PER_SECOND,
  };
}

/**
 * Construye el prompt de un ambiente en bucle (ElevenLabs Sound Effects, ≤30 s, loop:true). El prompt
 * debe ser EN INGLÉS y describir un sonido continuo (viento, lluvia, cuervos, tráfico…), no eventos
 * puntuales.
 */
export interface AmbiencePromptResult {
  prompt: string;
  duration_seconds: number;
  loop: boolean;
  cost_usd: number;
}

export function buildAmbiencePrompt(prompt: string, duration_seconds: number = 10): AmbiencePromptResult {
  if (duration_seconds < 0.5 || duration_seconds > MAX_SFX_DURATION_SECONDS) {
    throw new Error(`Duración de ambiente debe estar entre 0.5 y ${MAX_SFX_DURATION_SECONDS} s.`);
  }
  return {
    prompt,
    duration_seconds,
    loop: true,
    cost_usd: duration_seconds * SFX_COST_PER_SECOND,
  };
}

/**
 * Estima el coste de una narración (TextToSpeech) a partir del texto. Coste: 0.08 USD/1000 caracteres.
 */
export interface NarrationCostResult {
  text: string;
  character_count: number;
  cost_usd: number;
}

export function estimateNarrationCost(text: string): NarrationCostResult {
  const count = text.length;
  return {
    text,
    character_count: count,
    cost_usd: (count / 1000) * TTS_COST_PER_1000_CHARS,
  };
}

/**
 * Elige el cue adecuado del kit a partir de la función y la intensidad de la escena. Si hay varios
 * cues con la misma función, elige el que mejor encaje con la intensidad pedida.
 */
export function chooseCue(kit: MusicKit, function_: MusicFunction, intensity: 1 | 2 | 3 | 4 | 5): MusicCue | null {
  const candidates = kit.cues.filter((c) => c.function === function_);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  // Si hay varios, el más cercano en intensidad.
  candidates.sort((a, b) => Math.abs(a.intensity - intensity) - Math.abs(b.intensity - intensity));
  return candidates[0];
}

/**
 * Calcula el coste total de generar todo el audio de un montaje (narración + ambiente + música) que
 * aún no tenga asset. Devuelve el coste por tipo y el total.
 */
export interface MontageAudioCostResult {
  narration_items: number;
  narration_chars: number;
  narration_cost_usd: number;
  ambience_items: number;
  ambience_seconds: number;
  ambience_cost_usd: number;
  music_items: number;
  music_seconds: number;
  music_cost_usd: number;
  total_cost_usd: number;
}

export function estimateMontageAudioCost(opts: {
  narration: MontageNarration[];
  ambience: MontageAmbience[];
  music: MontageMusic[];
}): MontageAudioCostResult {
  const { narration, ambience, music } = opts;

  // Narración: contar solo los que no tengan asset.
  const narrationItems = narration.filter((n) => !n.asset);
  const narrationChars = narrationItems.reduce((sum, n) => sum + n.text.length, 0);
  const narrationCost = (narrationChars / 1000) * TTS_COST_PER_1000_CHARS;

  // Ambiente: contar solo los que no tengan asset.
  const ambienceItems = ambience.filter((a) => !a.asset);
  const ambienceSeconds = ambienceItems.reduce((sum, a) => sum + (a.to - a.from), 0);
  const ambienceCost = ambienceSeconds * SFX_COST_PER_SECOND;

  // Música: contar solo los que no tengan asset.
  const musicItems = music.filter((m) => !m.asset);
  const musicSeconds = musicItems.reduce((sum, m) => sum + (m.to - m.from), 0);
  const musicCost = musicSeconds * MUSIC_COST_PER_SECOND;

  return {
    narration_items: narrationItems.length,
    narration_chars: narrationChars,
    narration_cost_usd: narrationCost,
    ambience_items: ambienceItems.length,
    ambience_seconds: ambienceSeconds,
    ambience_cost_usd: ambienceCost,
    music_items: musicItems.length,
    music_seconds: musicSeconds,
    music_cost_usd: musicCost,
    total_cost_usd: narrationCost + ambienceCost + musicCost,
  };
}


const INTENSITY_WORD = ["", "very soft, calm", "soft, low intensity", "medium intensity", "high intensity, driving", "epic, full intensity"] as const;

/**
 * Estilos EN INGLÉS de una sección de música (una escena dentro de una pista larga, 31-12-2026): las frases
 * del cue del kit (el de la escena o el que toca por función e intensidad), la intensidad y el matiz de la
 * escena. Sin kit, la función y el matiz. Máx. 10 estilos cortos, como los que devuelve Eleven Music.
 */
export function musicSectionStyles(kit: MusicKit | null, m: SceneMusic): string[] {
  const cue = kit ? (m.cue_id ? kit.cues.find((c) => c.id === m.cue_id) : null) ?? chooseCue(kit, m.function, m.intensity) : null;
  const phrases = (cue?.prompt ?? "")
    .split(/[.;]/)
    .flatMap((sentence) => sentence.split(/,| and (?=[a-z])/))
    .map((x) => x.trim().replace(/^(it|this|the cue)\s+/i, ""))
    .filter((x) => x.length >= 4 && x.length <= 70 && !/\bseconds?\b/i.test(x));
  const out: string[] = [];
  const add = (x: string) => {
    const t = x.trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  add("instrumental cinematic film score");
  for (const ph of phrases.slice(0, 6)) add(ph);
  add(INTENSITY_WORD[m.intensity] ?? "medium intensity");
  if (m.mood?.trim()) add(m.mood.trim().slice(0, 80));
  if (!cue) add(`${m.function} music`);
  return out.slice(0, 10);
}

/** Plan de composición de Eleven Music (`{chunks}`) para una pista con secciones (ver `MontageMusic.sections`). */
export function musicCompositionPlan(sections: MontageMusicSection[], opts: { allowVoices?: boolean } = {}): { chunks: Record<string, unknown>[] } {
  const negative = opts.allowVoices ? ["lyrics", "spoken words"] : ["vocals", "singing", "lyrics", "spoken words"];
  return {
    chunks: sections.map((sec, k) => ({
      text: `[Section ${k + 1}]`,
      duration_ms: Math.round(sec.duration_seconds * 1000),
      positive_styles: sec.styles,
      negative_styles: negative,
      context_adherence: "high",
    })),
  };
}
