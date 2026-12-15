// Tests del sexo del personaje (`src/lib/character-gender.ts`, autoridad `Character.gender` +
// respaldo por palabras clave de TODA la ficha), que usa `set_character_provider_voice`/Grok (ver
// `src/lib/voice-xai-match.ts`) para filtrar su catálogo. La muestra de ElevenLabs (Voice Design,
// `src/lib/voice-design.ts`) ya no depende del sexo: Voice Design la crea desde `voice_prompt` libre.
// Mismo patrón que `director-wizard-guard.test.ts`: Repo falso en memoria, sin `jobs/engine.ts`.
// Ejecutar: node scripts/r2v-tests/character-gender.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Character } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);

const { resolveCharacterGender, inferGenderFromCharacterFields } = await import("@/lib/character-gender");

// ── 1) `resolveCharacterGender`: los 5 personajes reales del encargo ────────────────────────────────
{
  // Lucía: sin `gender`, locked_prompt en inglés describiéndola con pronombres femeninos.
  const lucia: Character = {
    id: "lucia", series_id: "s1", name: "Lucía",
    voice: { description: "Voz media-grave, contenida y firme, español de Galicia, acento gallego suave." },
    locked_prompt: "Portrait of Lucía, a 34-year-old village nurse. Her face is calm, her eyes tired but warm. She wears a faded blue apron.",
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(lucia), "female", "Lucía: pronombres femeninos (her/she) en el prompt bloqueado");

  // Martina: hija de Lucía, 9 años.
  const martina: Character = {
    id: "martina", series_id: "s1", name: "Martina",
    description: "Lucía's 9-year-old daughter, curious and talkative.",
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(martina), "female", 'Martina: "daughter" en la descripción');

  // Andrés: pescador anciano.
  const andres: Character = {
    id: "andres", series_id: "s1", name: "Andrés",
    locked_prompt: "Portrait of Andrés, a 72-year-old old fisherman with weathered hands and a grey beard.",
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(andres), "male", '"fisherman" en el prompt bloqueado');

  // Ramón: alcalde del pueblo.
  const ramon: Character = {
    id: "ramon", series_id: "s1", name: "Ramón",
    role: "village mayor",
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(ramon), "male", '"mayor" en el rol');

  // La Criatura: figura humanoide femenina.
  const criatura: Character = {
    id: "criatura", series_id: "s1", name: "La Criatura",
    description: "A humanoid female figure made of shifting shadows.",
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(criatura), "female", '"female" explícito en la descripción');

  console.log("resolveCharacterGender (5 personajes reales) OK");
}

// ── 2) `gender` explícito manda SIEMPRE sobre lo que diga el resto de la ficha ──────────────────────
{
  const contradictory: Character = {
    id: "x", series_id: "s1", name: "X", gender: "male",
    description: "A humanoid female figure.", // contradice `gender`, que es la autoridad
    created_at: "2026-01-01T00:00:00Z",
  };
  assert.equal(resolveCharacterGender(contradictory), "male", "gender explícito gana siempre, aunque la ficha sugiera lo contrario");
  console.log("gender explícito como autoridad OK");
}

// ── 3) Empate o sin ninguna palabra clave → null (mejor no decidir que adivinar mal) ────────────────
{
  assert.equal(inferGenderFromCharacterFields({ description: "Un lugar misterioso, sin nadie dentro." }), null);
  assert.equal(inferGenderFromCharacterFields({ description: "He said she was right.", role: null }), null, "mismo número de pistas de cada sexo: empate");
  console.log("empate/sin pistas → null OK");
}

console.log("character-gender: todos los tests OK");
