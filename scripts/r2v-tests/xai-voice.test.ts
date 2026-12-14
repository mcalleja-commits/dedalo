// Tests de la voz de Grok (xAI): catálogo estático derivado del análisis acústico real
// (`src/lib/voices-xai.ts`), el emparejamiento por descripción (`src/lib/voice-xai-match.ts`) y la
// tool `set_character_provider_voice` (`director/tool-groups/voice.ts`), con un Repo falso en
// memoria (mismo patrón que `director-wizard-guard.test.ts`: nada de Repo real ni `jobs/engine.ts`).
// Ejecutar: node scripts/r2v-tests/xai-voice.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Character } from "@/lib/types";
import type { Repo } from "@/lib/repo";
import type { ToolContext } from "@/lib/director/tool-groups/shared";

register("./_alias-loader.mjs", import.meta.url);

const { XAI_VOICES, deriveXaiVoiceCatalog, findXaiVoice, tercileBucket } = await import("@/lib/voices-xai");
const { rankXaiVoices, inferXaiGenderFromDescription } = await import("@/lib/voice-xai-match");
const { VOICE_TOOLS } = await import("@/lib/director/tool-groups/voice");

const setProviderVoice = VOICE_TOOLS.find((t) => t.name === "set_character_provider_voice")!;
const listProviderVoices = VOICE_TOOLS.find((t) => t.name === "list_provider_voices")!;
assert.ok(setProviderVoice, "set_character_provider_voice debe existir");
assert.ok(listProviderVoices, "list_provider_voices debe existir");

// ── 1) Catálogo: 28 voces, descriptores derivados (no inventados) ──────────────────────────────────
{
  assert.equal(XAI_VOICES.length, 28, "28 voces reales del catálogo de xAI");
  assert.equal(XAI_VOICES.filter((v) => v.gender === "male").length, 19);
  assert.equal(XAI_VOICES.filter((v) => v.gender === "female").length, 9);

  const helios = findXaiVoice("helios")!;
  assert.equal(helios.pitch, "grave", "helios (94 Hz, el más grave de los 19 hombres) debe ser grave");
  const helix = findXaiVoice("helix")!;
  assert.equal(helix.pitch, "agudo", "helix (157 Hz, el más agudo de los hombres) debe ser agudo");
  const carina = findXaiVoice("carina")!;
  assert.equal(carina.pitch, "agudo", "carina (225 Hz, la más aguda de las mujeres) debe ser agudo");
  const liora = findXaiVoice("liora")!;
  assert.equal(liora.pitch, "grave", "liora (174 Hz, la más grave de las mujeres) debe ser grave");

  const preview = helios.previewUrl("es-ES");
  assert.equal(preview.url, "/voices/xai/es-ES/helios.mp3");
  assert.equal(preview.isSpanishFallback, false);
  const fallback = helios.previewUrl("en-US");
  assert.equal(fallback.url, "/voices/xai/es-ES/helios.mp3", "sin preview en en-US: cae a la de es-ES");
  assert.equal(fallback.isSpanishFallback, true);
  console.log("catálogo (28 voces, descriptores por tercil, fallback de preview) OK");
}

// ── 2) `tercileBucket`: reparto en 3 tramos lo más iguales posible, determinista ────────────────────
{
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map((r) => tercileBucket(r, 9)), [0, 0, 0, 1, 1, 1, 2, 2, 2]);
  assert.deepEqual([0, 6, 7, 12, 13, 18].map((r) => tercileBucket(r, 19)), [0, 0, 1, 1, 2, 2], "19 elementos: 7/6/6");
  console.log("tercileBucket determinista OK");
}

// ── 3) `deriveXaiVoiceCatalog` es pura: mismos datos crudos, mismo resultado siempre ────────────────
{
  const raw: [string, "male", number, number, number, number][] = [
    ["a", "male", 100, 50, 9, 0.07],
    ["b", "male", 125, 65, 9.5, 0.075],
    ["c", "male", 150, 80, 10, 0.08],
  ];
  const once = deriveXaiVoiceCatalog(raw);
  const twice = deriveXaiVoiceCatalog(raw);
  assert.deepEqual(once.map((e) => ({ ...e, previewUrl: undefined })), twice.map((e) => ({ ...e, previewUrl: undefined })));
  assert.equal(once[0].pitch, "grave"); // "a" (100Hz) es el más grave de los 3 → tercil bajo
  assert.equal(once[1].pitch, "medio");
  assert.equal(once[2].pitch, "agudo"); // "c" (150Hz) el más agudo de los 3 → tercil alto
  console.log("deriveXaiVoiceCatalog pura y determinista OK");
}

// ── 4) `inferXaiGenderFromDescription`: palabras clave, ambiguo o vacío → null ──────────────────────
{
  assert.equal(inferXaiGenderFromDescription("Voz masculina, grave y pausada"), "male");
  assert.equal(inferXaiGenderFromDescription("Niña pequeña, voz aguda y cantarina"), "female");
  assert.equal(inferXaiGenderFromDescription("Hombre y mujer a la vez"), null, "ambiguo: no decide");
  assert.equal(inferXaiGenderFromDescription(null), null);
  assert.equal(inferXaiGenderFromDescription("un aguacate en la nevera"), null, "sin palabras clave: null");
  console.log("inferXaiGenderFromDescription OK");
}

// ── 5) `rankXaiVoices`: ejemplos del encargo ─────────────────────────────────────────────────────
{
  const graveYPausada = rankXaiVoices({ description: "Voz masculina, grave y pausada" });
  assert.ok(graveYPausada.every((r) => r.voice.gender === "male"), "filtra por sexo inferido");
  assert.ok(
    ["helios", "orion", "zenith"].includes(graveYPausada[0].voice.voice_id),
    `top debe ser helios/orion/zenith, fue ${graveYPausada[0].voice.voice_id}`,
  );

  const ninaAguda = rankXaiVoices({ description: "Niña pequeña, voz aguda" });
  assert.ok(ninaAguda.every((r) => r.voice.gender === "female"));
  assert.ok(
    ["carina", "iris"].includes(ninaAguda[0].voice.voice_id),
    `top debe ser carina/iris, fue ${ninaAguda[0].voice.voice_id}`,
  );

  const sinSexo = rankXaiVoices({ description: "Voz grave y pausada, sin más detalles de quién habla" });
  assert.equal(sinSexo.length, 28, "sexo desconocido: no filtra, valora las 28");

  const topN = rankXaiVoices({ gender: "male", topN: 3 });
  assert.equal(topN.length, 3, "respeta topN");
  console.log("rankXaiVoices (ejemplos del encargo) OK");
}

// ── 6) `set_character_provider_voice`: valida contra el catálogo y conserva el resto de `voice` ────
function makeCtx(characters: Character[]): { ctx: ToolContext; getCharacter: (id: string) => Character } {
  const list = [...characters];
  const repo = {
    listCharacters: async () => list,
    updateCharacter: async (id: string, patch: Partial<Character>) => {
      const idx = list.findIndex((c) => c.id === id);
      list[idx] = { ...list[idx], ...patch };
      return list[idx];
    },
    getSeries: async () => ({ language: "es-ES" }) as never,
  } as unknown as Repo;
  return { ctx: { repo, state: { seriesId: "s1" }, emit: () => {}, actor: "director" }, getCharacter: (id) => list.find((c) => c.id === id)! };
}

const baseCharacter: Character = {
  id: "c1",
  series_id: "s1",
  name: "Lucía",
  voice: { description: "voz femenina, aguda y expresiva", sample_url: "https://cdn.example.com/lucia.mp3", voice_ids: { elevenlabs: "abc123" } },
  created_at: "2026-01-01T00:00:00Z",
};

{
  const { ctx, getCharacter } = makeCtx([baseCharacter]);
  const badVoice = await setProviderVoice.runStructured!({ character_id: "c1", provider: "xai", voice_id: "no-existe" }, ctx);
  assert.equal(badVoice.status, "error", "voice_id fuera de catálogo: error");
  assert.equal(getCharacter("c1").voice?.voice_ids?.xai, undefined, "no debe escribir nada si falla");

  const ok = await setProviderVoice.runStructured!({ character_id: "c1", provider: "xai", voice_id: "carina" }, ctx);
  assert.equal(ok.status, "ok");
  const updated = getCharacter("c1");
  assert.equal(updated.voice?.voice_ids?.xai, "carina", "guarda el voice_id en voice_ids.xai");
  assert.equal(updated.voice?.voice_ids?.elevenlabs, "abc123", "conserva el voice_id de otros proveedores");
  assert.equal(updated.voice?.sample_url, "https://cdn.example.com/lucia.mp3", "conserva sample_url");
  assert.equal(updated.voice?.description, "voz femenina, aguda y expresiva", "conserva description");
  console.log("set_character_provider_voice (validación + fusión) OK");
}

{
  // list_provider_voices con character_id: filtra por su sexo inferido y marca la ya elegida.
  const { ctx } = makeCtx([{ ...baseCharacter, voice: { ...baseCharacter.voice, voice_ids: { xai: "carina" } } }]);
  const outcome = await listProviderVoices.runStructured!({ provider: "xai", character_id: "c1", top_n: 5 }, ctx);
  assert.equal(outcome.status, "ok");
  const data = outcome.data as { candidates: { voice_id: string; gender: string }[] };
  assert.ok(data.candidates.length > 0 && data.candidates.length <= 5);
  assert.ok(data.candidates.every((c) => c.gender === "female"), "Lucía es femenina: solo candidatas de mujer");
  console.log("list_provider_voices (filtrado por personaje) OK");
}

console.log("xai-voice: todos los tests OK");
