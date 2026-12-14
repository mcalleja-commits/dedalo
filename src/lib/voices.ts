/**
 * Catálogo de voces TTS disponibles para narración y diálogos (español).
 * Se sintetizan con ElevenLabs nativo en Vulcano (modelo `elevenlabs/elevenlabs`,
 * engine `eleven_multilingual_v2`). El `id` es el voice_id de ElevenLabs que
 * espera el modelo (payload.id). Español castellano/multilingüe.
 *
 * `gender` es la autoridad para filtrarlas por el sexo del personaje (ver `pickDefaultVoiceId` en
 * `src/lib/voice-sample.ts` y `resolveCharacterGender` en `src/lib/character-gender.ts`): nunca
 * elegir una voz femenina para un personaje masculino (o al revés) sin que lo pida el usuario.
 */
export interface VoiceOption {
  id: string;
  label: string;
  gender: "male" | "female";
  note: string;
}

export const VOICES: VoiceOption[] = [
  { id: "gD1IexrzCvsXPHUuT0s3", label: "Sara Martín", gender: "female", note: "femenina · castellano, cercana (protagonista)" },
  { id: "XrExE9yKIg1WjnnlVkGX", label: "Matilda", gender: "female", note: "femenina · cálida, etérea" },
  { id: "JBFqnCBsd6RMkjVDRZzb", label: "George", gender: "male", note: "masculina · grave, narrador" },
  { id: "pqHfZKP75CvOlQylNhV4", label: "Bill", gender: "male", note: "masculina · áspera, madura" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah", gender: "female", note: "femenina · suave, joven" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", label: "Liam", gender: "male", note: "masculina · neutra, serena" },
  { id: "onwK4e9ZLuTAKqWW03F9", label: "Daniel", gender: "male", note: "masculina · firme, locutor" },
  { id: "pNInz6obpgDQGcFmaJgB", label: "Adam", gender: "male", note: "masculina · profunda" },
];

export const voiceLabel = (id?: string | null) => VOICES.find((v) => v.id === id)?.label ?? (id || "—");
