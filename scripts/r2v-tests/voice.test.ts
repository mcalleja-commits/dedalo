// Tests de la muestra de voz de un personaje (ElevenLabs `eleven_v3` vía Vulcano, paso 3 de la skill):
// funciones PURAS de `src/lib/voice-sample.ts` y `src/lib/providers/vulcano.ts` (`buildTtsBody`), sin
// Repo ni motor de jobs (mismo motivo que `cover.test.ts`: importar `tool-groups/*.ts` o
// `jobs/engine.ts` desde node revienta). La fusión que persiste el resultado en `Character.voice`
// (`jobs/targets.ts`, target `{entity:"character", field:"voice_sample_url"}`) también es pura
// (`mergeVoiceSample`): se prueba aquí directamente, sin montar un Repo falso.
// Ejecutar: node scripts/r2v-tests/voice.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const {
  ELEVEN_V3_ENGINE,
  ELEVEN_V3_COST_PER_1000_CHARS,
  estimateVoiceSampleCostUsd,
  validateSampleText,
  pickDefaultVoiceId,
  composeDefaultSampleText,
  decideVoiceSampleAction,
  mergeVoiceSample,
  buildV3Tag,
} = await import("@/lib/voice-sample");
const { buildTtsBody } = await import("@/lib/providers/vulcano");
const { VOICES } = await import("@/lib/voices");

// ── 1) Payload real a Vulcano: model elevenlabs, engine eleven_v3, id, prompt ───────────────────────
{
  const body = buildTtsBody({
    prompt: "[Galician accent from Galicia, Spain] [tired, restrained] Llevo tres noches sin dormir…",
    voiceId: "gD1IexrzCvsXPHUuT0s3",
    engine: ELEVEN_V3_ENGINE,
  });
  assert.deepEqual(body.config, { provider: "elevenlabs", model: "elevenlabs" }, 'config.model es "elevenlabs", NO "elevenlabs_tts" (ese id no existe)');
  assert.equal(body.engine, "eleven_v3");
  assert.equal(body.id, "gD1IexrzCvsXPHUuT0s3");
  assert.match(body.prompt as string, /Galician accent/);
  console.log("payload Vulcano (model/engine/id/prompt) OK");
}

// ── 2) Sin voiceId/engine: no se añaden las claves (el gateway no debe recibir `id`/`engine` vacíos) ─
{
  const body = buildTtsBody({ prompt: "hola" });
  assert.equal("id" in body, false);
  assert.equal("engine" in body, false);
  console.log("payload sin voiceId/engine OK");
}

// ── 3) Estimación de coste: 0,08 $ por cada 1000 caracteres ─────────────────────────────────────────
{
  assert.equal(ELEVEN_V3_COST_PER_1000_CHARS, 0.08);
  const text = "a".repeat(270);
  const cost = estimateVoiceSampleCostUsd(text);
  assert.ok(Math.abs(cost - 0.0216) < 1e-9, `270 caracteres ≈ 0,0216 $ (fue ${cost})`);
  console.log("estimación de coste OK");
}

// ── 4) Validación de sample_text: longitud 150-300 y etiqueta v3 al principio ───────────────────────
{
  const tooShort = "[acento] corto.";
  assert.equal(validateSampleText(tooShort).ok, false, "menos de 150 caracteres: inválido");

  const noTag = "Hola, soy Max. ".repeat(15); // >150 caracteres, sin etiqueta al principio
  assert.ok(noTag.length >= 150 && noTag.length <= 300);
  assert.equal(validateSampleText(noTag).ok, false, "sin etiqueta v3 al principio: inválido");

  const good = `[Galician accent from Galicia, Spain] [tired, restrained] ${"Llevo tres noches sin dormir. ".repeat(5)}`.slice(0, 280);
  const okResult = validateSampleText(good);
  assert.equal(okResult.ok, true, "longitud + etiqueta correctas: válido");
  console.log("validación de sample_text OK");
}

// ── 5) Voz y texto por defecto cuando el Director/la UI no dan uno ──────────────────────────────────
{
  // Sin voz previa, sin `gender` y sin ninguna palabra clave de sexo en la ficha: NUNCA a ciegas a la
  // primera del catálogo (sería casi siempre femenina, ver VOICES): a una voz neutra (Liam).
  const noVoiceYet = { name: "Max", voice: null, voice_description: null };
  const liam = VOICES.find((v) => v.label === "Liam")!;
  assert.equal(pickDefaultVoiceId(noVoiceYet), liam.id, "sin sexo ni palabra clave: voz neutra (Liam), nunca la primera del catálogo");

  const withVoice = { name: "Max", voice: { voice_ids: { elevenlabs: VOICES[2].id } } };
  assert.equal(pickDefaultVoiceId(withVoice), VOICES[2].id, "regenerar: reusa el voice_id ya elegido");

  // "gallega" (acento) no lleva ninguna palabra de sexo: el tag es del acento, en inglés para el motor.
  const withDescription = { name: "Lucía", voice: { description: "gallega, voz cantarina" } };
  const text = composeDefaultSampleText(withDescription);
  assert.match(text, /^\[Galician accent from Galicia, Spain\]/, "tag de acento en inglés (v3), no la descripción en español tal cual");
  assert.doesNotMatch(text, /muestra de mi voz/i, "ya no dice literalmente «esta es una muestra de mi voz»");
  assert.equal(validateSampleText(text).ok, true, "el texto por defecto compuesto ya es válido");
  console.log("voz y texto por defecto OK");
}

// ── 5b) El recorte por longitud nunca corta una palabra a mitad ────────────────────────────────────
{
  const name = "Personaje-con-un-nombre-absurdamente-largo-escrito-a-proposito-para-forzar-el-recorte-de-la-muestra-de-voz-por-completo-de-una-vez-y-sin-que-quepa-duda-alguna-de-que-se-ha-recortado-bien";
  const longDesc = "voz grave y profunda, pausada, anciana, cansada, firme, cálida, joven, aguda, susurro, energética, contenida";
  const text = composeDefaultSampleText({ name, voice: { description: longDesc } });
  assert.ok(text.length <= 300, `no debe superar 300 caracteres (tiene ${text.length})`);
  assert.ok(text.endsWith("…"), "este caso debe recortarse (supera 300 sin recortar)");

  // Reconstruye el candidato SIN recortar (mismo tag + misma plantilla) para comprobar que la última
  // palabra del resultado es una palabra COMPLETA de ahí, no un fragmento cortado a mitad.
  const tag = buildV3Tag(longDesc);
  const full = `${tag} Hola, soy ${name}. Hoy quiero contarte algo, aunque sea solo un momento, antes de que todo vuelva a su sitio de siempre.`;
  const lastWord = text.slice(0, -1).trim().split(/\s+/).pop()!.replace(/[.,;:]$/, "");
  const re = new RegExp(`\\b${lastWord}\\b`);
  assert.match(full, re, `"${lastWord}" debe ser una palabra completa del texto original, no un fragmento`);
  console.log("recorte por palabra completa OK");
}

// ── 6) Puerta de coste/confirmación: dry_run SIEMPRE para, nunca encola ─────────────────────────────
{
  assert.deepEqual(
    decideVoiceSampleAction({ costUsd: 0.02, budgetCapUsd: 10, dryRun: true, requiresUserConfirmation: false }),
    { kind: "confirm", cost: 0.02 },
    "dry_run:true para aunque no se exija confirmación de usuario",
  );
  assert.equal(
    decideVoiceSampleAction({ costUsd: 0.02, budgetCapUsd: 10, requiresUserConfirmation: true, confirmed: false }).kind,
    "confirm",
    "actor usuario sin confirmar: para",
  );
  assert.equal(
    decideVoiceSampleAction({ costUsd: 0.02, budgetCapUsd: 10, requiresUserConfirmation: true, confirmed: true }).kind,
    "generate",
    "actor usuario ya confirmado: genera",
  );
  assert.equal(
    decideVoiceSampleAction({ costUsd: 50, budgetCapUsd: 10, requiresUserConfirmation: false }).kind,
    "blocked",
    "coste por encima del cap: bloqueado, ni siquiera pide confirmación",
  );
  console.log("puerta dry_run/confirmación OK");
}

// ── 7) Persistencia del target anidado: sample_url + voice_ids.elevenlabs, conservando description ──
{
  const current = { description: "gallega, voz cantarina", sample_url: null, voice_ids: { wiro: "old-id" } };
  const merged = mergeVoiceSample(current, "https://cdn.example.com/voices/lucia.mp3", {
    voiceId: "gD1IexrzCvsXPHUuT0s3",
    sampleText: "[gallega] hola",
    engine: "eleven_v3",
    generatedAt: "2026-12-14T00:00:00.000Z",
  });
  assert.equal(merged.sample_url, "https://cdn.example.com/voices/lucia.mp3");
  assert.equal(merged.voice_ids?.elevenlabs, "gD1IexrzCvsXPHUuT0s3", "fija voice_ids.elevenlabs");
  assert.equal(merged.voice_ids?.wiro, "old-id", "conserva los voice_ids de otros proveedores");
  assert.equal(merged.description, "gallega, voz cantarina", "conserva la descripción existente");
  assert.equal(merged.sample_text, "[gallega] hola");
  assert.equal(merged.engine, "eleven_v3");

  const mergedWithoutVoiceId = mergeVoiceSample(null, "https://cdn.example.com/voices/x.mp3");
  assert.equal(mergedWithoutVoiceId.sample_url, "https://cdn.example.com/voices/x.mp3");
  assert.equal(mergedWithoutVoiceId.voice_ids, undefined, "sin voiceId: no inventa voice_ids");
  console.log("fusión del target anidado (voice_sample_url) OK");
}

console.log("voice: todos los tests OK");

// Una voz guardada de otro sexo (Sara Martín en un anciano) NO se reusa: se elige una masculina.
{
  const { pickDefaultVoiceId: pick } = await import("@/lib/voice-sample");
  const { VOICES: V } = await import("@/lib/voices");
  const andres = {
    name: "Andrés",
    gender: "male" as const,
    voice: { description: "Voz ronca y grave de anciano, lenta", voice_ids: { elevenlabs: "gD1IexrzCvsXPHUuT0s3" } },
  };
  const picked = V.find((v) => v.id === pick(andres as never));
  if (picked?.gender !== "male") throw new Error(`voz guardada de otro sexo reusada: ${picked?.label}`);
  console.log("ok · voz guardada de otro sexo se descarta →", picked.label);
}
