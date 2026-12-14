/**
 * Sexo de un personaje, para elegir su voz de catálogo (Grok/xai, ver `src/lib/voice-xai-match.ts`).
 * `Character.gender` es la AUTORIDAD (lo fija `create_character`/`update_character`, ver
 * `references/03-personajes.md`); esta función es solo el respaldo para personajes que todavía no lo
 * tienen: cuenta palabras clave (español + inglés, el prompt bloqueado se escribe en inglés) en TODA
 * la ficha —descripción de voz, rol, descripción libre, prompt bloqueado y personalidad—, no solo en
 * la descripción de voz (que casi nunca dice el sexo explícitamente, p. ej. "media-grave, contenida y
 * firme" no lleva ninguna palabra de sexo). Pura y determinista.
 */

export type CharacterGender = "male" | "female";

/** Subconjunto de `Character` que necesita el resolver (para no acoplarlo al tipo completo). */
export interface GenderResolvableCharacter {
  gender?: CharacterGender | null;
  voice?: { description?: string | null } | null;
  role?: string | null;
  description?: string | null;
  locked_prompt?: string | null;
  personality?: string | null;
}

// Palabras clave en español (sin acentos: el texto se normaliza antes de comparar) e inglés. Son
// PREFIJOS con límite de palabra solo al principio (`\bpalabra`), para cazar también "femenina"/
// "femenino" con el stem "femenin", sin exigir que la palabra termine justo ahí.
const FEMALE_WORDS = ["mujer", "femenin", "chica", "nina", "hija", "madre", "abuela", "senora", "woman", "female", "girl", "daughter", "mother", "she", "her"];
const MALE_WORDS = ["hombre", "masculin", "chico", "nino", "hijo", "padre", "abuelo", "senor", "varon", "man", "male", "boy", "son", "father", "he", "his", "fisherman", "mayor"];

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function countMatches(text: string, words: string[]): number {
  let total = 0;
  for (const word of words) {
    const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g");
    total += (text.match(re) ?? []).length;
  }
  return total;
}

/**
 * Sexo a partir de las palabras clave de TODA la ficha (español + inglés). Mayoría de coincidencias
 * gana; empate (incluido 0-0, sin ninguna palabra clave) → `null`, mejor no decidir que adivinar mal.
 */
export function inferGenderFromCharacterFields(c: GenderResolvableCharacter): CharacterGender | null {
  const text = normalize(
    [c.voice?.description, c.role, c.description, c.locked_prompt, c.personality].filter((s): s is string => !!s).join(" \n "),
  );
  if (!text.trim()) return null;
  const female = countMatches(text, FEMALE_WORDS);
  const male = countMatches(text, MALE_WORDS);
  if (female === male) return null;
  return female > male ? "female" : "male";
}

/**
 * Sexo efectivo de un personaje: `gender` si ya está fijado (autoridad); si no, se infiere de la
 * ficha con `inferGenderFromCharacterFields`. Úsala siempre que haga falta el sexo para algo (filtrar
 * voces de catálogo, por ejemplo) en vez de leer `gender` o inferir a mano.
 */
export function resolveCharacterGender(c: GenderResolvableCharacter): CharacterGender | null {
  return c.gender ?? inferGenderFromCharacterFields(c);
}
