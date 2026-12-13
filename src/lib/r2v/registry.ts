/**
 * Registro de modelos con capacidad Reference-to-Video (R2V): uno por combinación
 * modelo+transporte. Ver `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` §6-9.
 *
 * Cada entrada documenta, con fuentes públicas verificadas (o `verified:false` + nota si no se
 * pudo confirmar), el endpoint real, el convenio de etiquetas (`<IMAGE_0>`, `Image 1`…) y los
 * límites del modelo. `src/lib/r2v/compiler.ts` lee estas reglas para construir el payload; nunca
 * hace llamadas de red.
 *
 * Modelos de Vulcano SIN soporte R2V (p. ej. `grok_imagine_video_15`, `veo_3`, hoy sin referencias
 * múltiples): NO tienen entrada aquí a propósito. `getR2VModel` devuelve `null` para ellos y el
 * compilador/validador lo tratan como caso normal (se cae al flujo i2v/t2v de siempre, sin error:
 * ver `compiler.ts` paso 1).
 */

/**
 * Cómo se envía la petición HTTP real de este modelo. `"legacy"` no corresponde a ninguna entrada del
 * registro: lo usa `compiler.ts` cuando el modelo pedido no tiene soporte R2V, para señalar que se
 * mantiene el flujo de siempre (un fotograma inicial, sin referencias múltiples) en vez de fallar.
 */
export type R2VTransport = "xai_direct" | "imagerouter" | "wiro_direct" | "vulcano_wiro" | "legacy";

/**
 * Regla de un tipo de referencia (imagen/audio/vídeo) para un modelo: en qué campo del payload van,
 * qué etiqueta se usa en el prompt (`{n}` = índice), desde qué número empieza y cuántas admite como
 * máximo. `format` indica cómo se serializa cada elemento de la lista.
 */
export interface R2VRefRule {
  field: string;
  template: string;
  start: number;
  max?: number;
  format?: "url" | "url_object" | "voice_id" | "base64";
}

export interface R2VModelEntry {
  id: string;
  label: string;
  transport: R2VTransport;
  endpoint: string;
  image?: R2VRefRule;
  audio?: R2VRefRule;
  video?: R2VRefRule;
  maxTotalRefs?: number;
  /** true = una imagen de primer fotograma explícita ocupa el índice 0; las referencias empiezan en 1. */
  supportsFirstFrame?: boolean;
  durations: { min: number; max: number };
  resolutions: string[];
  aspectRatios: string[];
  defaults?: Record<string, unknown>;
  pricePerSecond?: number | null;
  verified: boolean;
  verifiedSources?: string[];
  notes?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1) Grok Imagine Video 1.5 — API directa de xAI.
// Fuentes: https://docs.grok.com/developers/model-capabilities/video/reference-to-video,
// https://docs.grok.com/developers/rest-api-reference/inference/videos,
// https://docs.grok.com/cookbook/examples/photo-to-talking-character, https://docs.grok.com/docs/models
// Verificado: nombres de campo, convenio de etiquetas <IMAGE_n>/<AUDIO_n> desde 0, máximos (14
// imágenes, 3 voces, 15s en R2V), resoluciones (480p/720p/1080p — la guía R2V dice "hasta 720p" pero
// el esquema REST expone 1080p; se deja la lista completa del esquema), precio $0,08/s.
const GROK_IMAGINE_15_XAI: R2VModelEntry = {
  id: "grok_imagine_video_15_xai_direct",
  label: "Grok Imagine Video 1.5 (xAI directo)",
  transport: "xai_direct",
  endpoint: "https://api.x.ai/v1/videos/generations",
  image: { field: "reference_images", template: "<IMAGE_{n}>", start: 0, max: 14, format: "url_object" },
  audio: { field: "reference_audios", template: "<AUDIO_{n}>", start: 0, max: 3, format: "voice_id" },
  supportsFirstFrame: true, // `image` (primer fotograma) ocupa <IMAGE_0>; las referencias pasan a empezar en <IMAGE_1>.
  durations: { min: 1, max: 15 }, // La guía R2V documenta hasta 15s con referencias; el esquema REST general permite 1-15.
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "5:2"],
  defaults: { model: "grok-imagine-video-1.5", resolution: "720p", aspect_ratio: "16:9" },
  pricePerSecond: 0.08,
  verified: true,
  verifiedSources: [
    "https://docs.grok.com/developers/model-capabilities/video/reference-to-video",
    "https://docs.grok.com/developers/rest-api-reference/inference/videos",
    "https://docs.grok.com/cookbook/examples/photo-to-talking-character",
    "https://docs.grok.com/docs/models",
  ],
  notes:
    "`generate_audio` no aparece en el esquema REST revisado: no se incluye en `defaults`. " +
    "Las voces (`voice_id`) vienen del catálogo de Text to Speech de xAI (p. ej. eve/rex/leo); " +
    "subir un archivo de voz propio está restringido a socios autorizados (no asumir disponible).",
};

// ─────────────────────────────────────────────────────────────────────────────
// 2 y 3) MiniMax H3 y Seedance 2.5, "vía ImageRouter".
//
// IMPORTANTE: en la arquitectura de Dédalo (memoria "Proveedores dinámicos Dédalo"), ImageRouter no
// se llama nunca directamente: todo pasa por el router `imagerouter_dynamic` de Vulcano
// (`payload.router_model`). El transporte "imagerouter" de este registro es ESE camino.
//
// Verificado contra la spec OpenAPI pública de ImageRouter (el esquema que Vulcano reenvía):
//   - Catálogo: GET https://api.imagerouter.io/v3/models
//   - Vídeo: POST https://api.imagerouter.io/v1/openai/videos/generations. Cuerpo JSON:
//     {prompt?, model (obligatorio), response_format?, quality?, size?, seconds?}. Las imágenes de
//     referencia van por `multipart/form-data` (`image` o `image[]`), no en el cuerpo JSON.
//   - Sin campo de audio de referencia, y sin convenio de etiqueta documentado (`@Image1`,
//     `<IMAGE_0>`…): `image[]` no dice cómo asociar cada imagen a una mención del prompt. Por eso
//     estas dos entradas quedan `verified:false`: endpoint/campos sí están confirmados, el convenio
//     de etiquetas (lo que `compiler.ts` necesita para escribir el prompt) no.
//   - `size` es texto libre (formato no documentado); no existe `aspect_ratio`.
//   - Auth no declarada para este endpoint; por analogía con `/v1/api-keys` se infiere
//     `Authorization: Bearer <clave>` (sin confirmar).
// Fuentes: https://api.imagerouter.io/.well-known/openapi.yaml, https://imagerouter.io/docs (SPA sin
// contenido estático accesible), https://imagerouter.io/llms.txt.
const IMAGEROUTER_NOTES =
  "Endpoint y campos confirmados contra la spec OpenAPI pública (POST /v1/openai/videos/generations, " +
  "multipart `image`/`image[]`, `seconds`, `size`, `model`). NO confirmado: convenio de etiquetas para " +
  "asociar cada imagen a un `@alias`, audio de referencia, formato de `size`, ni la auth exacta. Se " +
  "asume (sin probar) un convenio `Image {n}` desde 1, como MiniMax H3/fal — NO USAR sin probarlo.";

const MINIMAX_H3_IMAGEROUTER: R2VModelEntry = {
  id: "minimax_h3_imagerouter",
  label: "MiniMax H3 Reference-to-Video (vía ImageRouter/Vulcano)",
  transport: "imagerouter",
  endpoint: "https://api.imagerouter.io/v1/openai/videos/generations",
  // TODO: unverified — convenio de etiquetas no documentado en la spec pública; max sin confirmar.
  image: { field: "image[]", template: "Image {n}", start: 1 },
  durations: { min: 1, max: 60 }, // `seconds`: "auto" o 1-60 según el esquema general (no específico de H3).
  resolutions: [], // `size` es texto libre; formato no documentado.
  aspectRatios: [],
  defaults: { model: "minimax/h3" },
  pricePerSecond: null, // Catálogo de Vulcano: output 0.65 USD, unidad no confirmada (¿por vídeo? ¿por segundo?).
  verified: false,
  verifiedSources: ["https://api.imagerouter.io/.well-known/openapi.yaml", "https://imagerouter.io/docs"],
  notes: IMAGEROUTER_NOTES,
};

const SEEDANCE_25_IMAGEROUTER: R2VModelEntry = {
  id: "seedance_25_imagerouter",
  label: "Seedance 2.5 Reference-to-Video (vía ImageRouter/Vulcano)",
  transport: "imagerouter",
  endpoint: "https://api.imagerouter.io/v1/openai/videos/generations",
  // TODO: unverified — igual que MiniMax H3 arriba.
  image: { field: "image[]", template: "Image {n}", start: 1 },
  durations: { min: 1, max: 60 },
  resolutions: [],
  aspectRatios: [],
  defaults: { model: "bytedance/seedance-2.5" },
  pricePerSecond: null, // Catálogo de Vulcano: output 1.2 USD, unidad no confirmada.
  verified: false,
  verifiedSources: ["https://api.imagerouter.io/.well-known/openapi.yaml", "https://imagerouter.io/docs"],
  notes: IMAGEROUTER_NOTES,
};

// ─────────────────────────────────────────────────────────────────────────────
// 4) Seedance 2.5 Reference-to-Video — Wiro directo (api.wiro.ai).
// Confirmado en https://wiro.ai/docs (introducción + autenticación): base URL `https://api.wiro.ai/v1`;
// auth con cabecera `x-api-key` (+ opcional `x-signature`/`x-nonce` con firma); ejecución con
// `POST /Run/{owner}/{model}` (ejemplo documentado: `POST .../Run/google/nano-banana`; aquí el modelo
// sería `bytedance/seedance-2-5-reference`, id confirmado `validated:true` en el catálogo de Vulcano).
// Los parámetros concretos (si `image`/`audio` admiten array, nombres de duración/resolución) viven en
// `/Tool/Detail`, que exige API key real: no consultado (prohibido por las reglas de esta tarea).
// Lo que SÍ se sabe de este modelo concreto viene de la guía interna de Vulcano (`vulcano_get_guide`,
// probado en dev el 12-12-2026): un ÚNICO `image` (no array) + un ÚNICO `audio` por petición — pensado
// para UN personaje con su voz por clip, no para R2V multi-personaje. No es documentación pública de
// Wiro en sí, así que la entrada queda `verified:false`.
const SEEDANCE_25_WIRO_DIRECT: R2VModelEntry = {
  id: "seedance_25_wiro_direct",
  label: "Seedance 2.5 Reference-to-Video (Wiro directo)",
  transport: "wiro_direct",
  endpoint: "https://api.wiro.ai/v1/Run/bytedance/seedance-2-5-reference",
  // TODO: unverified — Wiro no publica el esquema de parámetros de este modelo sin API key;
  // max:1 viene de la guía interna de Vulcano (un personaje+voz por clip), no de wiro.ai/docs.
  image: { field: "image", template: "[Image {n}]", start: 1, max: 1, format: "url" },
  audio: { field: "audio", template: "[Audio {n}]", start: 1, max: 1, format: "url" },
  durations: { min: 1, max: 30 },
  resolutions: ["720p"], // único valor visto en el ejemplo; otros valores sin confirmar.
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"],
  defaults: { extra_params: { generateAudio: true } }, // `duration`/`ratio` van dentro de extra_params.
  pricePerSecond: 0.23, // Observado vía Vulcano (usage.total_cost), no un precio publicado por Wiro.
  verified: false,
  verifiedSources: ["https://wiro.ai/docs", "https://wiro.ai/docs/markdown/full-documentation.md"],
  notes:
    "Auth y patrón `POST /Run/{owner}/{model}` confirmados en wiro.ai/docs. El resto (array en " +
    "`image`/`audio`, nombres de duración/resolución) sale de /Tool/Detail, no consultado (exige API " +
    "key real). `max:1` es una inferencia del uso real documentado en Vulcano, no de wiro.ai/docs.",
};

// ─────────────────────────────────────────────────────────────────────────────
// 5) Seedance 2.5 Reference-to-Video — vía el router `wiroai_dynamic` de Vulcano: cómo llama Dédalo
// a Wiro HOY (ver `FRAME_IMAGE_MODEL`/`ELEMENT_IMAGE_MODEL` en production.ts/shared.ts), nunca con
// clave propia de Wiro. Verificado con catálogo de Vulcano (solo lectura, sin generar):
// `vulcano_get_router_models(wiroai)` → `bytedance/seedance-2-5-reference` `runnable`+`validated`;
// `vulcano_get_guide` documenta el payload probado en dev el 12-12-2026 (`image`/`audio` por URL
// https, `extra_params:{generateAudio,ratio,duration}`) y el coste real observado, ~0,23 USD/s.
const SEEDANCE_25_VULCANO_WIRO: R2VModelEntry = {
  id: "seedance_25_vulcano_wiro",
  label: "Seedance 2.5 Reference-to-Video (Vulcano · router wiroai_dynamic)",
  transport: "vulcano_wiro",
  // No es una URL HTTP real: la llamada real la hace el adaptador de Vulcano ya existente
  // (`provider:"wiroai"`, `model:"wiroai_dynamic"`, `payload.router_model`). Aquí se documenta el
  // identificador lógico para que quede claro qué modelo del router se está usando.
  endpoint: "vulcano:wiroai_dynamic/bytedance/seedance-2-5-reference",
  image: { field: "image", template: "[Image {n}]", start: 1, max: 1, format: "url" },
  audio: { field: "audio", template: "[Audio {n}]", start: 1, max: 1, format: "url" },
  durations: { min: 1, max: 30 }, // `max_video_seconds` general de Vulcano (vídeo siempre asíncrono, 1-30s).
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"],
  defaults: { router_model: "bytedance/seedance-2-5-reference", extra_params: { generateAudio: true } },
  pricePerSecond: 0.23,
  verified: true,
  verifiedSources: [
    "vulcano_get_router_models(router=wiroai, search=seedance) — catálogo, consulta de solo lectura",
    "vulcano_get_guide — sección 'Voz fija y sincronía de labios (Wiro)', payload validado en dev",
  ],
  notes:
    "Igual que el transporte Wiro directo, este modelo acepta UN `image` + UN `audio` por petición " +
    "(pensado para un personaje con voz fija por clip), no varias referencias de identidad distintas. " +
    "`compiler.ts` debe avisar (warning), no fallar, si el plano tiene más de una referencia visual.",
};

export const R2V_REGISTRY: Record<string, R2VModelEntry> = {
  [GROK_IMAGINE_15_XAI.id]: GROK_IMAGINE_15_XAI,
  [MINIMAX_H3_IMAGEROUTER.id]: MINIMAX_H3_IMAGEROUTER,
  [SEEDANCE_25_IMAGEROUTER.id]: SEEDANCE_25_IMAGEROUTER,
  [SEEDANCE_25_WIRO_DIRECT.id]: SEEDANCE_25_WIRO_DIRECT,
  [SEEDANCE_25_VULCANO_WIRO.id]: SEEDANCE_25_VULCANO_WIRO,
};

/** Busca un modelo R2V por id; `null` si no existe (modelo sin soporte R2V: caso normal, no error). */
export function getR2VModel(id: string): R2VModelEntry | null {
  return R2V_REGISTRY[id] ?? null;
}

// Pares wiro_direct ↔ vulcano_wiro del MISMO modelo lógico (para `transportForModel`).
const R2V_TRANSPORT_SIBLING: Record<string, string> = {
  [SEEDANCE_25_WIRO_DIRECT.id]: SEEDANCE_25_VULCANO_WIRO.id,
  [SEEDANCE_25_VULCANO_WIRO.id]: SEEDANCE_25_WIRO_DIRECT.id,
};

/**
 * Transporte efectivo de un modelo, según `DEDALO_R2V_TRANSPORT` ("vulcano" por defecto, o "direct").
 * - `xai_direct` e `imagerouter`: hoy solo existen con ese transporte (no hay alternativa registrada
 *   para el otro modo), así que ignoran la variable de entorno.
 * - `vulcano_wiro`/`wiro_direct`: con `env=vulcano` (o sin fijar) se prefiere `vulcano_wiro`; con
 *   `env=direct` se prefiere `wiro_direct`. Si el modelo concreto no tiene el hermano registrado en
 *   `R2V_TRANSPORT_SIBLING`, se queda con su propio transporte (no hay a qué caer).
 */
export function transportForModel(entry: R2VModelEntry): R2VTransport {
  if (entry.transport === "xai_direct" || entry.transport === "imagerouter") return entry.transport;
  const mode = process.env.DEDALO_R2V_TRANSPORT === "direct" ? "direct" : "vulcano";
  const hasSibling = !!R2V_TRANSPORT_SIBLING[entry.id];
  if (entry.transport === "vulcano_wiro") return mode === "vulcano" || !hasSibling ? "vulcano_wiro" : "wiro_direct";
  // entry.transport === "wiro_direct"
  return mode === "direct" || !hasSibling ? "wiro_direct" : "vulcano_wiro";
}

/**
 * Entrada REAL a usar para construir el payload: si `transportForModel` elige un transporte distinto
 * al declarado por `entry` (porque tiene un hermano `wiro_direct`/`vulcano_wiro` y la variable de
 * entorno pide el otro), se usa la entrada del hermano — así `endpoint`, `defaults`, `resolutions` y
 * `transport` quedan siempre coherentes entre sí. `compiler.ts` debe llamar a esto, no a `getR2VModel`
 * a secas, antes de construir el payload.
 */
export function resolveEntryForTransport(entry: R2VModelEntry): R2VModelEntry {
  const effective = transportForModel(entry);
  if (effective === entry.transport) return entry;
  const sibling = R2V_REGISTRY[R2V_TRANSPORT_SIBLING[entry.id]];
  return sibling ?? entry;
}

/** Id de proveedor de voz (`CharacterVoice.voice_ids`) asociado a cada transporte. */
export function providerIdForTransport(transport: R2VTransport): string {
  if (transport === "xai_direct") return "xai";
  if (transport === "imagerouter") return "imagerouter";
  return "wiro"; // wiro_direct y vulcano_wiro comparten el mismo catálogo de voces de Wiro.
}

/**
 * Busca la entrada R2V a partir del modelo NATIVO ya en uso en el resto de Dédalo (p. ej.
 * `resolveEffectiveProduction(...).model`, que puede ser un id base como "grok-imagine-video-1.5" o,
 * en los routers, el `router_model` real — "bytedance/seedance-2-5-reference" — no el alias del router
 * como "wiroai_dynamic"). Las claves de `R2V_REGISTRY` son ids lógicos propios (`entry.id`), así que
 * esta función compara contra `defaults.model`/`defaults.router_model` de cada entrada, que SÍ guardan
 * el id nativo. `null` si el modelo no tiene ninguna entrada R2V (caso normal: sigue el flujo i2v/t2v
 * de siempre). Si hay varias entradas para el mismo modelo nativo (los pares wiro_direct/vulcano_wiro),
 * ya resuelve el transporte efectivo con `resolveEntryForTransport`.
 */
export function findR2VEntryByNativeModel(nativeModel: string | null | undefined): R2VModelEntry | null {
  if (!nativeModel) return null;
  const match = Object.values(R2V_REGISTRY).find(
    (e) => e.defaults?.model === nativeModel || e.defaults?.router_model === nativeModel,
  );
  return match ? resolveEntryForTransport(match) : null;
}
