// Tests de la muestra de voz de un personaje (ElevenLabs Voice Design vía Vulcano, paso 3 de la
// skill): funciones PURAS de `src/lib/voice-design.ts` y `src/lib/providers/vulcano.ts`
// (`buildVoiceDesignBody`), sin Repo ni motor de jobs (mismo motivo que `cover.test.ts`: importar
// `tool-groups/*.ts` o `jobs/engine.ts` desde node revienta). Cubre: el cuerpo HTTP NUNCA lleva
// `name`/`generated_voice_id` (la voz nunca se guarda en ElevenLabs, ver cabecera de
// `director/tool-groups/voice.ts`), la validación de `voice_prompt`/`sample_text`, el mapeo de una
// respuesta real de Vulcano (fixture, ver AGENTS.md del encargo) a `design.previews`, y las dos
// fusiones puras (guardar 3 previews / elegir una).
// Ejecutar: node scripts/r2v-tests/voice.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const {
  VOICE_PROMPT_MIN_CHARS,
  VOICE_PROMPT_MAX_CHARS,
  VOICE_SAMPLE_TEXT_MIN_CHARS,
  VOICE_SAMPLE_TEXT_MAX_CHARS,
  validateVoicePrompt,
  validateVoiceSampleText,
  mapVoiceDesignPreviews,
  mergeVoiceDesign,
  mergeVoiceChoice,
  previewArrayIndex,
} = await import("@/lib/voice-design");
const { buildVoiceDesignBody } = await import("@/lib/providers/vulcano");

// ── 1) Cuerpo HTTP real a Vulcano: model/provider elevenlabs, prompt + text, NUNCA name/generated_voice_id ──
{
  const body = buildVoiceDesignBody({
    prompt: "a middle-aged woman with a strong Galician accent from Galicia, Spain, speaking Spanish, warm and calm tone",
    text: "Llevo tres noches sin dormir, pensando en lo que me dijiste. Esta noche voy a quedarme despierta hasta que amanezca, cueste lo que cueste.",
  });
  assert.deepEqual(body.config, { provider: "elevenlabs", model: "elevenlabs" });
  assert.match(body.prompt as string, /Galician accent/);
  assert.match(body.text as string, /Llevo tres noches/);
  assert.equal("name" in body, false, "NUNCA debe llevar `name`: no se guarda la voz en ElevenLabs");
  assert.equal("generated_voice_id" in body, false, "NUNCA debe llevar `generated_voice_id`: sin segunda llamada que fije la voz");
  assert.equal(Object.keys(body).length, 3, "solo config/prompt/text, nada más");
  console.log("buildVoiceDesignBody (sin name/generated_voice_id) OK");
}

// ── 2) Validación de voice_prompt: 30-1000 caracteres ───────────────────────────────────────────────
{
  assert.equal(validateVoicePrompt("too short").ok, false, "menos de 30 caracteres: inválido");
  assert.equal(validateVoicePrompt("a".repeat(1001)).ok, false, "más de 1000 caracteres: inválido");
  assert.equal(
    validateVoicePrompt("a middle-aged woman with a strong Galician accent from Galicia, Spain").ok,
    true,
    "longitud dentro de rango: válido",
  );
  console.log(`validateVoicePrompt (${VOICE_PROMPT_MIN_CHARS}-${VOICE_PROMPT_MAX_CHARS}) OK`);
}

// ── 3) Validación de sample_text: 100-1000 caracteres, SIN etiquetas v3 entre corchetes ────────────
{
  const tooShort = "Hola, soy Max.";
  assert.equal(validateVoiceSampleText(tooShort).ok, false, "menos de 100 caracteres: inválido");

  const good = "Llevo tres noches sin dormir, pensando en lo que me dijiste. Esta noche voy a quedarme despierta hasta que amanezca, cueste lo que cueste.";
  assert.ok(good.length >= 100 && good.length <= 1000);
  assert.equal(validateVoiceSampleText(good).ok, true, "longitud correcta, sin etiquetas: válido");

  const withTag = `[tired, restrained] ${good}`;
  const withTagResult = validateVoiceSampleText(withTag);
  assert.equal(withTagResult.ok, false, "con etiqueta v3 entre corchetes: inválido (Voice Design no las interpreta)");
  if (!withTagResult.ok) assert.match(withTagResult.error, /etiqueta/i);

  console.log(`validateVoiceSampleText (${VOICE_SAMPLE_TEXT_MIN_CHARS}-${VOICE_SAMPLE_TEXT_MAX_CHARS}, sin corchetes) OK`);
}

// ── 4) Mapeo de una respuesta real de Vulcano (fixture) a design.previews ──────────────────────────
{
  // Forma real confirmada: result.content.previews[] con generated_voice_id/audio_url/duration_secs.
  const vulcanoResult = {
    content: {
      text: "Llevo tres noches sin dormir…",
      previews: [
        { generated_voice_id: "voice_abc123", audio_url: "https://vulcanoai.s3.amazonaws.com/temp/preview1.wav?X-Amz-Expires=3600&Signature=xyz", duration_secs: 16.2 },
        { generated_voice_id: "voice_def456", audio_url: "https://vulcanoai.s3.amazonaws.com/temp/preview2.wav?X-Amz-Expires=3600&Signature=xyz", duration_secs: 15.8 },
        { generated_voice_id: "voice_ghi789", audio_url: "https://vulcanoai.s3.amazonaws.com/temp/preview3.wav?X-Amz-Expires=3600&Signature=xyz", duration_secs: 17.1 },
      ],
    },
    usage: { total_cost: 0 },
    execution_id: "exec_1",
  };
  const previews = mapVoiceDesignPreviews(vulcanoResult);
  assert.equal(previews.length, 3, "3 previews mapeadas");
  assert.equal(previews[0].generated_voice_id, "voice_abc123");
  assert.equal(previews[0].url, vulcanoResult.content.previews[0].audio_url);
  assert.equal(previews[0].duration_secs, 16.2);

  // Previews sin audio_url o sin id se descartan, nunca revientan.
  const partial = { content: { previews: [{ generated_voice_id: "x" }, { audio_url: "https://x" }, { generated_voice_id: "y", audio_url: "https://y" }] } };
  const mapped = mapVoiceDesignPreviews(partial as never);
  assert.equal(mapped.length, 1, "descarta previews incompletas, se queda solo con la válida");

  // Sin content.previews: lista vacía, no lanza.
  assert.deepEqual(mapVoiceDesignPreviews({}), []);
  console.log("mapVoiceDesignPreviews (fixture real + descartes) OK");
}

// ── 5) `mergeVoiceDesign`: guarda las 3 previews en `design`, SIN tocar `sample_url` anterior ──────
{
  const current = { description: "gallega, voz cantarina", sample_url: "https://cdn.example.com/voices/old.mp3" };
  const previews = [
    { generated_voice_id: "v1", url: "https://vulcano/p1.wav?Signature=a", duration_secs: 15 },
    { generated_voice_id: "v2", url: "https://vulcano/p2.wav?Signature=a", duration_secs: 16 },
    { generated_voice_id: "v3", url: "https://vulcano/p3.wav?Signature=a", duration_secs: 17 },
  ];
  const merged = mergeVoiceDesign(current, { prompt: "a warm Galician voice", text: "hola, llevo tres noches sin dormir", previews, createdAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(merged.sample_url, current.sample_url, "NO toca sample_url: la elegida la vez anterior sigue siendo la voz real");
  assert.equal(merged.description, current.description, "conserva description");
  assert.equal(merged.design?.previews.length, 3);
  assert.equal(merged.design?.prompt, "a warm Galician voice");
  assert.equal(merged.design?.chosen_index, null, "diseño recién llegado: nada elegido todavía");
  console.log("mergeVoiceDesign (guarda previews, no toca sample_url) OK");
}

// ── 6) `previewArrayIndex`: 1|2|3 (humano) → 0|1|2 (array) ──────────────────────────────────────────
{
  assert.equal(previewArrayIndex(1), 0);
  assert.equal(previewArrayIndex(2), 1);
  assert.equal(previewArrayIndex(3), 2);
  console.log("previewArrayIndex OK");
}

// ── 7) `mergeVoiceChoice`: fija sample_url/sample_text/engine/generated_at + design.chosen_index ──
{
  const design = {
    prompt: "a warm Galician voice",
    text: "hola, llevo tres noches sin dormir, pensando en lo que me dijiste, cueste lo que cueste amanecer",
    previews: [
      { generated_voice_id: "v1", url: "https://vulcano/p1.wav?Signature=a", duration_secs: 15 },
      { generated_voice_id: "v2", url: "https://vulcano/p2.wav?Signature=a", duration_secs: 16 },
    ],
    created_at: "2026-12-15T00:00:00.000Z",
    chosen_index: null as number | null,
  };
  const current = { description: "gallega, voz cantarina", voice_ids: { wiro: "old-id" }, design };
  const merged = mergeVoiceChoice(current, { preview: 2, sampleUrl: "https://cdn.example.com/voices/chosen.mp3", generatedAt: "2026-12-15T00:05:00.000Z" });
  assert.equal(merged.sample_url, "https://cdn.example.com/voices/chosen.mp3");
  assert.equal(merged.sample_text, design.text, "sample_text = el texto del diseño elegido");
  assert.equal(merged.engine, "voice_design");
  assert.equal(merged.generated_at, "2026-12-15T00:05:00.000Z");
  assert.equal(merged.design?.chosen_index, 2, "marca qué preview se eligió");
  assert.equal(merged.voice_ids?.wiro, "old-id", "conserva voice_ids de otros proveedores");

  const mergedWithoutDesign = mergeVoiceChoice(null, { preview: 1, sampleUrl: "https://cdn.example.com/voices/x.mp3", generatedAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(mergedWithoutDesign.sample_url, "https://cdn.example.com/voices/x.mp3");
  assert.equal(mergedWithoutDesign.sample_text, null, "sin design previo: sample_text a null, no inventa nada");
  assert.equal(mergedWithoutDesign.design, undefined, "sin design previo: no lo crea de la nada");
  console.log("mergeVoiceChoice (fija sample_url + chosen_index) OK");
}

console.log("voice: todos los tests OK");

// ── Voces limpias: sin efecto de radio/vintage (24-12-2026) ──
{
  const VD = await import("@/lib/voice-design");
  assert.deepEqual(VD.findAudioEffectWords("A 1940s radio announcer voice, vintage crackle"), ["radio", "announcer", "vintage", "crackle"]);
  assert.deepEqual(VD.findAudioEffectWords("a young American man in his twenties, warm baritone, old-fashioned formal diction"), []);
  const out = VD.withCleanRecording("a young man, warm baritone");
  assert.match(out, /studio-quality close-mic recording/);
  assert.ok(out.length <= VD.VOICE_PROMPT_MAX_CHARS);
  const long = VD.withCleanRecording("x".repeat(995));
  assert.ok(long.length <= VD.VOICE_PROMPT_MAX_CHARS, "no se pasa del máximo");
  assert.match(long, /no radio or vintage effect/);
  console.log("✓ voces limpias: rechaza palabras de efecto y pide grabación de estudio");
}
