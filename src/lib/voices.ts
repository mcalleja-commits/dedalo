/**
 * Catálogo de voces TTS disponibles para narración y diálogos (español).
 * Se sintetizan con ElevenLabs nativo en Vulcano (modelo `elevenlabs/elevenlabs`,
 * engine `eleven_multilingual_v2`). El `id` es el voice_id de ElevenLabs que
 * espera el modelo (payload.id). Español castellano/multilingüe.
 */
export interface VoiceOption {
  id: string;
  label: string;
  note: string;
}

export const VOICES: VoiceOption[] = [
  { id: "gD1IexrzCvsXPHUuT0s3", label: "Sara Martín", note: "femenina · castellano, cercana (protagonista)" },
  { id: "XrExE9yKIg1WjnnlVkGX", label: "Matilda", note: "femenina · cálida, etérea" },
  { id: "JBFqnCBsd6RMkjVDRZzb", label: "George", note: "masculina · grave, narrador" },
  { id: "pqHfZKP75CvOlQylNhV4", label: "Bill", note: "masculina · áspera, madura" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah", note: "femenina · suave, joven" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", label: "Liam", note: "masculina · neutra, serena" },
  { id: "onwK4e9ZLuTAKqWW03F9", label: "Daniel", note: "masculina · firme, locutor" },
  { id: "pNInz6obpgDQGcFmaJgB", label: "Adam", note: "masculina · profunda" },
];

export const voiceLabel = (id?: string | null) => VOICES.find((v) => v.id === id)?.label ?? (id || "—");
