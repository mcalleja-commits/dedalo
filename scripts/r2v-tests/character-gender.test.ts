// Tests del sexo del personaje (`src/lib/character-gender.ts`, autoridad `Character.gender` +
// respaldo por palabras clave de TODA la ficha) y de cómo lo usan `pickDefaultVoiceId`
// (`src/lib/voice-sample.ts`, nunca una voz femenina por defecto a ciegas) y la tool
// `generate_character_voice` (rechaza un `voice_id` del sexo contrario salvo `force_voice:true`).
// Mismo patrón que `director-wizard-guard.test.ts`: Repo falso en memoria, sin `jobs/engine.ts`.
// Ejecutar: node scripts/r2v-tests/character-gender.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Character } from "@/lib/types";
import type { Repo } from "@/lib/repo";
import type { ToolContext } from "@/lib/director/tool-groups/shared";

register("./_alias-loader.mjs", import.meta.url);

const { resolveCharacterGender, inferGenderFromCharacterFields } = await import("@/lib/character-gender");
const { pickDefaultVoiceId, voiceGenderMismatch } = await import("@/lib/voice-sample");
const { VOICES } = await import("@/lib/voices");
const { VOICE_TOOLS } = await import("@/lib/director/tool-groups/voice");

const generateVoice = VOICE_TOOLS.find((t) => t.name === "generate_character_voice")!;
assert.ok(generateVoice, "generate_character_voice debe existir");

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

// ── 4) `pickDefaultVoiceId`: nunca una mujer por defecto para un hombre, ni al revés ────────────────
{
  const andres = { name: "Andrés", gender: "male" as const, voice: { description: "voz áspera y grave, de un anciano pescador curtido" } };
  const bill = VOICES.find((v) => v.label === "Bill")!;
  assert.equal(pickDefaultVoiceId(andres), bill.id, "Andrés (áspera/anciano, masculino) → Bill");

  const martina = { name: "Martina", gender: "female" as const, voice: { description: "voz joven y suave, aguda, de niña curiosa" } };
  const sarah = VOICES.find((v) => v.label === "Sarah")!;
  assert.equal(pickDefaultVoiceId(martina), sarah.id, "Martina (joven/suave, femenina) → Sarah");

  const lucia = { name: "Lucía", gender: "female" as const, voice: { description: "media-grave, contenida y firme" } };
  const luciaVoice = VOICES.find((v) => v.id === pickDefaultVoiceId(lucia))!;
  assert.equal(luciaVoice.gender, "female", "Lucía: la voz elegida debe ser femenina");
  console.log("pickDefaultVoiceId (Andrés/Martina/Lucía) OK");
}

// ── 5) `voiceGenderMismatch` ─────────────────────────────────────────────────────────────────────
{
  const bill = VOICES.find((v) => v.label === "Bill")!; // masculina
  assert.equal(voiceGenderMismatch(bill.id, "male"), false);
  assert.equal(voiceGenderMismatch(bill.id, "female"), true);
  assert.equal(voiceGenderMismatch(bill.id, null), false, "sin sexo conocido: no se puede contradecir, false");
  console.log("voiceGenderMismatch OK");
}

// ── 6) `generate_character_voice`: rechaza un voice_id del sexo contrario salvo force_voice ─────────
function makeCtx(characters: Character[]): ToolContext {
  const list = [...characters];
  const repo = {
    listCharacters: async () => list,
    getSeries: async () => ({ language: "es-ES" }) as never,
  } as unknown as Repo;
  return { repo, state: { seriesId: "s1" }, emit: () => {}, actor: "director" };
}

const andresCharacter: Character = {
  id: "andres", series_id: "s1", name: "Andrés", gender: "male",
  voice: { description: "voz áspera y grave, de un anciano pescador" },
  created_at: "2026-01-01T00:00:00Z",
};
const sarahId = VOICES.find((v) => v.label === "Sarah")!.id; // femenina
const billId = VOICES.find((v) => v.label === "Bill")!.id; // masculina

{
  const ctx = makeCtx([andresCharacter]);
  const mismatch = await generateVoice.runStructured!({ character_id: "andres", voice_id: sarahId, dry_run: true }, ctx);
  assert.equal(mismatch.status, "error", "voz femenina para un personaje masculino: rechazada");
  assert.match(mismatch.message, /sexo/i);

  const forced = await generateVoice.runStructured!({ character_id: "andres", voice_id: sarahId, force_voice: true, dry_run: true }, ctx);
  assert.notEqual(forced.status, "error", "con force_voice:true sí se acepta (sigue el flujo normal de confirmación)");

  const matching = await generateVoice.runStructured!({ character_id: "andres", voice_id: billId, dry_run: true }, ctx);
  assert.notEqual(matching.status, "error", "voz masculina para un personaje masculino: aceptada sin force_voice");
  console.log("generate_character_voice (gate de sexo + force_voice) OK");
}

console.log("character-gender: todos los tests OK");
