// Tests de los adapters de transporte R2V directo (src/lib/providers/{xai-direct,imagerouter,wiro-direct}.ts).
// Solo prueban las funciones PURAS de construcción de petición (build*Request): nunca `submit`/`poll`,
// nunca `fetch`. Ejecutar: node scripts/r2v-tests/adapters.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { JobPayload } from "@/lib/providers/types";

register("./_alias-loader.mjs", import.meta.url);

const { buildXaiRequest } = await import("@/lib/providers/xai-direct");
const { buildImageRouterRequest } = await import("@/lib/providers/imagerouter");
const { buildWiroRequest } = await import("@/lib/providers/wiro-direct");

// ── xai-direct ──────────────────────────────────────────────────────────────

// 1) Payload completo (imágenes + audios de referencia): se traduce tal cual, sin tocar red.
{
  const payload: JobPayload = {
    prompt: "A hero walks forward.",
    model: "grok-imagine-video-1.5",
    reference_images: [{ url: "https://cdn.example.com/a.png" }],
    reference_audios: [{ voice_id: "eve" }],
    resolution: "720p",
    aspect_ratio: "16:9",
    duration_seconds: 8,
  };
  const req = buildXaiRequest(payload);
  assert.equal(req.url, "https://api.x.ai/v1/videos/generations");
  assert.equal(req.method, "POST");
  assert.deepEqual(req.headerNames, ["Authorization", "Content-Type"]);
  assert.deepEqual(req.body, {
    model: "grok-imagine-video-1.5",
    prompt: "A hero walks forward.",
    reference_images: [{ url: "https://cdn.example.com/a.png" }],
    reference_audios: [{ voice_id: "eve" }],
    resolution: "720p",
    aspect_ratio: "16:9",
    duration_seconds: 8,
  });
}

// 2) Payload mínimo (sin referencias ni resolución): modelo por defecto, sin claves vacías de más.
{
  const payload: JobPayload = { prompt: "Just the prompt." };
  const req = buildXaiRequest(payload);
  assert.equal(req.body.model, "grok-imagine-video-1.5");
  assert.equal(req.body.prompt, "Just the prompt.");
  assert.equal("reference_images" in req.body, false);
  assert.equal("reference_audios" in req.body, false);
  assert.equal("resolution" in req.body, false);
}

console.log("xai-direct OK");

// ── imagerouter ─────────────────────────────────────────────────────────────

// 3) 2+ imágenes de referencia: van aparte en `imageRefs` (multipart), NUNCA dentro de `body` JSON
// (confirmado: docs.imagerouter.io/api-reference/video-generation — `image[]` es multipart-only).
{
  const payload: JobPayload = {
    prompt: "Dance sequence.",
    model: "minimax/h3",
    "image[]": ["https://cdn.example.com/ref1.png", "https://cdn.example.com/ref2.png"],
    duration_seconds: 5,
  };
  const req = buildImageRouterRequest(payload);
  assert.equal(req.url, "https://api.imagerouter.io/v1/openai/videos/generations");
  assert.equal(req.contentType, "multipart");
  assert.equal(req.body.model, "minimax/h3");
  assert.equal(req.body.seconds, 5);
  assert.deepEqual(req.imageRefs, ["https://cdn.example.com/ref1.png", "https://cdn.example.com/ref2.png"]);
  assert.equal("image" in req.body, false, "con 2+ referencias no debe meterse ninguna en el cuerpo JSON");
}

// 4) Sin duración ni referencias: `seconds` cae a "auto", JSON puro, `imageRefs` vacío.
{
  const payload: JobPayload = { prompt: "No refs.", model: "bytedance/seedance-2.5" };
  const req = buildImageRouterRequest(payload);
  assert.equal(req.contentType, "json");
  assert.equal(req.body.seconds, "auto");
  assert.equal("image" in req.body, false);
  assert.deepEqual(req.imageRefs, []);
}

// 5) Exactamente 1 imagen: cabe en el cuerpo JSON como `image` (string), confirmado en la doc oficial
// ("URL string — passed as JSON string or form field"); no hace falta multipart.
{
  const payload: JobPayload = { prompt: "Single ref.", model: "minimax/h3", "image[]": ["https://cdn.example.com/only.png"] };
  const req = buildImageRouterRequest(payload);
  assert.equal(req.contentType, "json");
  assert.equal(req.body.image, "https://cdn.example.com/only.png");
  assert.deepEqual(req.imageRefs, []);
}

console.log("imagerouter OK");

// ── wiro-direct ──────────────────────────────────────────────────────────────

// 6) `image`/`audio` del payload compilado llegan como array (regla genérica del compilador): con
// una sola URL se aplanan a string; `duration`/`ratio`/`generateAudio` quedan TOP-LEVEL (Wiro real
// no los envuelve en `extra_params`, eso es solo la abstracción de Vulcano — ver registry.ts).
{
  const payload: JobPayload = {
    prompt: "Close-up, character speaks.",
    image: ["https://cdn.example.com/char.png"],
    audio: ["https://cdn.example.com/voice.mp3"],
    duration_seconds: 6,
    aspect_ratio: "9:16",
    extra_params: { generateAudio: true },
  };
  const req = buildWiroRequest(payload);
  assert.equal(req.url, "https://api.wiro.ai/v1/Run/bytedance/seedance-2-5-reference");
  assert.deepEqual(req.headerNames, ["x-api-key"]);
  assert.equal(req.fields.inputImage, "https://cdn.example.com/char.png");
  assert.equal(req.fields.inputAudio, "https://cdn.example.com/voice.mp3");
  assert.equal(req.fields.generateAudio, "true");
  assert.equal(req.fields.duration, "6");
  assert.equal(req.fields.ratio, "9:16");
  assert.equal("extra_params" in req.fields, false, "Wiro real no tiene envoltorio extra_params");
}

// 7) Múltiples imágenes: el campo `inputImage` se repite (array), no se junta en un único string
// (convenio `combinefileinput` de Wiro: cada URL va directamente en el mismo `{id}`).
{
  const payload: JobPayload = { prompt: "Two refs.", image: ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"] };
  const req = buildWiroRequest(payload);
  assert.deepEqual(req.fields.inputImage, ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"]);
}

// 8) Sin imagen ni audio: no se mandan esas claves (nunca `undefined` metido a la fuerza).
{
  const payload: JobPayload = { prompt: "Text only.", duration_seconds: 4 };
  const req = buildWiroRequest(payload);
  assert.equal("inputImage" in req.fields, false);
  assert.equal("inputAudio" in req.fields, false);
}

console.log("wiro-direct OK");
console.log("adapters.test.ts OK");
