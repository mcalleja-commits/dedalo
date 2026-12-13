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

// 3) Imágenes de referencia: van aparte en `imageRefs`, NUNCA dentro de `body` (la API real las
// espera por multipart, no JSON; ver nota en imagerouter.ts).
{
  const payload: JobPayload = {
    prompt: "Dance sequence.",
    model: "minimax/h3",
    "image[]": ["https://cdn.example.com/ref1.png", "https://cdn.example.com/ref2.png"],
    duration_seconds: 5,
  };
  const req = buildImageRouterRequest(payload);
  assert.equal(req.url, "https://api.imagerouter.io/v1/openai/videos/generations");
  assert.equal(req.body.model, "minimax/h3");
  assert.equal(req.body.seconds, 5);
  assert.deepEqual(req.imageRefs, ["https://cdn.example.com/ref1.png", "https://cdn.example.com/ref2.png"]);
  assert.equal("image[]" in req.body, false, "las referencias no deben colarse en el cuerpo JSON");
}

// 4) Sin duración ni referencias: `seconds` cae a "auto", `imageRefs` vacío.
{
  const payload: JobPayload = { prompt: "No refs.", model: "bytedance/seedance-2.5" };
  const req = buildImageRouterRequest(payload);
  assert.equal(req.body.seconds, "auto");
  assert.deepEqual(req.imageRefs, []);
}

console.log("imagerouter OK");

// ── wiro-direct ──────────────────────────────────────────────────────────────

// 5) `image`/`audio` del payload compilado llegan como array (regla genérica del compilador): se
// aplanan al primer elemento, y `duration`/`ratio` se meten dentro de `extra_params`.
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
  assert.deepEqual(req.headerNames, ["x-api-key", "Content-Type"]);
  assert.equal(req.body.image, "https://cdn.example.com/char.png");
  assert.equal(req.body.audio, "https://cdn.example.com/voice.mp3");
  assert.deepEqual(req.body.extra_params, { generateAudio: true, duration: 6, ratio: "9:16" });
}

// 6) Sin imagen ni audio: no se mandan esas claves (nunca `undefined` metido a la fuerza).
{
  const payload: JobPayload = { prompt: "Text only.", duration_seconds: 4 };
  const req = buildWiroRequest(payload);
  assert.equal("image" in req.body, false);
  assert.equal("audio" in req.body, false);
}

console.log("wiro-direct OK");
console.log("adapters.test.ts OK");
