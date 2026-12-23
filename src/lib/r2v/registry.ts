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
export type R2VTransport = "xai_direct" | "imagerouter" | "wiro_direct" | "vulcano_wiro" | "vulcano_grok" | "vulcano_openrouter" | "vulcano_imagerouter" | "legacy";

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
  /** Solo audio: duración máxima SUMANDO todas las referencias (s). Seedance 2.5: ~30 s. */
  maxTotalSeconds?: number;
  /**
   * Solo audio: mandar la MUESTRA COMPLETA de la voz (20-30 s) en vez del recorte de ≤ 8 s. Más voz de
   * referencia = voz más fiel y estable entre clips. Solo en modelos sin tope de duración conocido
   * (Muse); en el resto se queda el recorte.
   */
  fullSample?: boolean;
  /**
   * Solo transporte `vulcano_wiro`: `"extra_params"` = `field` es el nombre NATIVO del parámetro en Wiro
   * (p. ej. `inputImageReference` de Kling/MAGI, `inputAll` de Kling) y la lista de URLs viaja en
   * `extra_params[field]`, porque el driver de Vulcano solo traduce `reference_images` → `inputImage` y
   * `reference_audios` → `inputAudio`, y en esos modelos `inputImage` es el PRIMER FOTOGRAMA, no una
   * referencia. Sin `via`, `field` es una clave común de Vulcano (`reference_images`/`reference_audios`).
   */
  via?: "extra_params";
}

/**
 * Forma de enviar el fotograma inicial de un "continue":
 * - `"image"`: campo nativo de fotograma inicial de la petición (`image` de Vulcano → ImageToVideo), junto
 *   a las referencias. Solo donde el proveedor admite las dos cosas a la vez (OpenRouter `frame_images`).
 * - `"image_tagged"`: el fotograma ocupa la PRIMERA etiqueta (`<IMAGE_0>`) y las referencias empiezan en
 *   la siguiente (Grok por la API directa de xAI). Lo resuelve el compilador.
 * - `"in_refs"`: el fotograma va DETRÁS de las referencias (sin mover sus etiquetas) y el prompt dice
 *   «<etiqueta> is the first frame of the video». Para modelos sin campo de primer fotograma: en Wiro, el
 *   ImageToVideo de Vulcano solo manda `image` → `inputImage` y deja fuera las referencias, y Muse falla
 *   con pexit=1 si se combinan (22/23-12-2026).
 * - `"wiro_input_image"`: Wiro con referencias en un campo propio (`inputImageReference` de Kling/MAGI-2):
 *   `inputImage` ES el primer fotograma y va en `extra_params`, por TextToVideo (como Start & end frame).
 */
export type FirstFrameMode = "image" | "image_tagged" | "in_refs" | "wiro_input_image";

export interface R2VModelEntry {
  id: string;
  label: string;
  transport: R2VTransport;
  endpoint: string;
  image?: R2VRefRule;
  audio?: R2VRefRule;
  video?: R2VRefRule;
  maxTotalRefs?: number;
  /**
   * Cómo viaja el FOTOGRAMA INICIAL de un plano "continue" (el último fotograma del clip anterior). Si
   * falta, lo decide el transporte (ver `defaultFirstFrameMode`). Ver `FirstFrameMode`.
   */
  firstFrame?: FirstFrameMode;
  /**
   * Prueba de pago en la que un "continue" con esta forma salió bien (fecha y clip). Solo cuenta para
   * `"image"`: sin verificar, `effectiveFirstFrameMode` manda el fotograma detrás de las referencias,
   * que es la forma que funciona en cualquier modelo con varias imágenes.
   */
  firstFrameVerified?: string;
  /**
   * Documentación (no cambia el payload): el modelo admite primer + último fotograma (Start & end
   * frame: `image` + `last_frame` de ImageToVideo). Las referencias de imagen y voz van SIEMPRE, también
   * en Start & end frame: el modo solo añade los dos fotogramas.
   */
  firstLastFrame?: boolean;
  /**
   * Start & end frame con referencias: el modelo numera los fotogramas DETRÁS de las referencias con la
   * misma plantilla de imagen (Kling 4.0: «@image_1…: reference images first, then first, middle and last
   * frames») y pide que el prompt diga para qué sirve cada imagen. "first_last" = primer y último
   * fotograma; "first" = solo primer fotograma (Kling 4.0 Flash). Ver `packWiroFirstLastWithRefs`.
   */
  framesTaggedAfterRefs?: "first" | "first_last";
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
  firstFrame: "image_tagged", // `image` (primer fotograma) ocupa <IMAGE_0>; las referencias pasan a empezar en <IMAGE_1>.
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
// 2) Grok Imagine Video 1.5 — vía Vulcano (gateway HTTP interno, sin API key de xAI).
// Verificado el 15-12-2026 contra el MCP de Vulcano (vulcano_get_voices, vulcano_get_guide, equipo de
// Vulcano): las funciones TextToVideo/ImageToVideo de `grok/grok_imagine_video_15` aceptan
// `reference_images` (lista de URLs https) y `reference_audios` (lista de voice_ids del catálogo xAI,
// NO URLs de audio — reservadas a socios). Prompt con `<IMAGE_0>`, `<AUDIO_0>`… (0-based, posición en
// lista). Max 14 imágenes (mismo max que el REST general de xAI; la guía R2V de xAI documenta "hasta 7"
// pero sin mencionar un límite distinto para el modo R2V — se conserva 14 del esquema completo hasta
// confirmar), 3 voces, 1-15s (igual que xai_direct). El catálogo de voces es el mismo que xai_direct
// (28 ids: altair…zenith, ver `src/lib/voices-xai.ts`), confirmado con `vulcano_get_voices provider=grok`
// (solo devuelve id/name/language "multilingual", sin gender/description/samples; se mantiene el catálogo
// estático completo). `grok_imagine_video_15_lite` NO soporta reference_audios/reference_images según la
// guía de Vulcano ("reference_audios is not supported for this model"), aunque la descripción de
// `vulcano_get_voices` contradice esto y dice que SÍ funciona en ambos — se mantiene lite en flujo legacy
// hasta confirmar con una llamada de pago real cuál es el comportamiento correcto.
const GROK_IMAGINE_15_VULCANO: R2VModelEntry = {
  id: "grok_imagine_video_15_vulcano",
  label: "Grok Imagine Video 1.5 (Vulcano)",
  transport: "vulcano_grok",
  // Lógico, no URL HTTP: la llamada la hace VulcanoVideoProvider (TextToVideo o ImageToVideo según si
  // hay `image` inicial). Aquí documenta el modelo base que se ejecuta.
  endpoint: "vulcano:grok/grok_imagine_video_15",
  image: { field: "reference_images", template: "<IMAGE_{n}>", start: 0, max: 14, format: "url" },
  audio: { field: "reference_audios", template: "<AUDIO_{n}>", start: 0, max: 3, format: "voice_id" },
  firstLastFrame: true, // image + last_frame en ImageToVideo (guía de Vulcano, probado por Vulcano)
  durations: { min: 1, max: 15 },
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "5:2"],
  defaults: { model: "grok_imagine_video_15", resolution: "720p", aspect_ratio: "16:9" },
  pricePerSecond: 0.08,
  verified: true,
  verifiedSources: [
    "vulcano_get_guide (MCP it-tools:vulcano) — sección Grok 1.5 R2V, probado por equipo Vulcano 15-12-2026",
    "vulcano_get_voices provider=grok (MCP it-tools:vulcano) — catálogo de voces, 15-12-2026",
  ],
  notes:
    "El payload del compilador produce reference_audios como [{voice_id: 'eve'}], pero Vulcano espera " +
    "['eve'] (plain array); `adaptVulcanoGrokPayload` en `jobs/submit.ts` lo desenvuelve. reference_images " +
    "ya va como array de URLs planas (format: 'url'). El fotograma inicial (si el plano encadena con " +
    "'continue') va en `frame_image_url` (→ body.image de Vulcano), separado de reference_images, igual " +
    "que Seedance vía Wiro.",
};

// ─────────────────────────────────────────────────────────────────────────────
// 3 y 4) MiniMax H3 y Seedance 2.5, "vía ImageRouter".
//
// IMPORTANTE: en la arquitectura de Dédalo (memoria "Proveedores dinámicos Dédalo"), ImageRouter no
// se llama nunca directamente: todo pasa por el router `imagerouter_dynamic` de Vulcano
// (`payload.router_model`). El transporte "imagerouter" de este registro es ESE camino.
//
// VERIFICADO (13-12-2026) contra: la spec OpenAPI pública, el endpoint de catálogo real
// `GET https://api.imagerouter.io/v1/models` (lectura libre, sin auth, llamada real hecha para esta
// tarea), `https://imagerouter.io/SKILL.md` y `https://docs.imagerouter.io/api-reference/
// video-generation/index.md` (markdown de la página real de la doc, no la SPA):
//   - Endpoint: POST https://api.imagerouter.io/v1/openai/videos/generations.
//   - Auth: cabecera `Authorization: Bearer <IMAGEROUTER_API_KEY>` (confirmado: varios ejemplos curl
//     reales en SKILL.md, no una analogía).
//   - Cuerpo JSON: {prompt?, model (obligatorio), response_format? ("url" por defecto), quality?,
//     size? ("auto" o "ANCHOxALTO"), seconds? ("auto" o número)}. `image` (SINGULAR, string) admite
//     una URL o un data URI directamente en JSON — confirmado en la doc oficial. Para MÁS de una
//     imagen, solo multipart/form-data con campos `image[]` repetidos, hasta 16 ("Add your image
//     files (up to 16)" en la propia página); esos campos pueden llevar una URL de texto, no hace
//     falta descargar el archivo (mismo texto de la doc: "URL string — passed as JSON string or form
//     field").
//   - SIN campo de audio de referencia: confirmado ausente tanto en la spec OpenAPI pública como en
//     la página de doc oficial (no existe en absoluto para vídeo, no es que falte documentar).
//   - SIN convenio de etiqueta documentado (`@Image1`, `[Image 1]`…): las imágenes se asocian por
//     ORDEN/semántica del prompt, no por una sintaxis de referencia publicada. Por eso estas dos
//     entradas quedan `verified:false` pese a que endpoint/auth/campos/precio ya están confirmados:
//     la pieza central de R2V (cómo el modelo sabe qué imagen es cuál) sigue sin confirmar.
//   - La respuesta es SÍNCRONA: `{created, data:[{url}], latency, cost}` — sin id de job ni endpoint
//     de sondeo (ninguno de los dos existe en la spec pública ni en la doc). `cost` es el coste REAL
//     en USD de esa llamada, no una tarifa por segundo.
//   - `seconds`/`size` válidos y precio de catálogo SÍ son específicos por modelo (ver cada entrada).
const IMAGEROUTER_NOTES =
  "Endpoint, auth (`Authorization: Bearer`), campos (`model`, `prompt`, `size`, `seconds`, `image`/" +
  "`image[]`) y la respuesta síncrona ({data:[{url}], cost}) están confirmados contra la doc real y " +
  "el catálogo. NO confirmado: convenio para asociar cada imagen de `image[]` a una mención del " +
  "prompt (no existe un `@alias`/`[Image n]` documentado) y el comportamiento real con 2+ referencias " +
  "simultáneas — solo una llamada de pago real lo puede confirmar.";

const MINIMAX_H3_IMAGEROUTER: R2VModelEntry = {
  id: "minimax_h3_imagerouter",
  label: "MiniMax H3 Reference-to-Video (ImageRouter directo)",
  transport: "imagerouter",
  endpoint: "https://api.imagerouter.io/v1/openai/videos/generations",
  // API DIRECTA de ImageRouter (solo con DEDALO_R2V_TRANSPORT=direct): `image[]`, hasta 16. Por
  // defecto se usa el hermano vía Vulcano (`MINIMAX_H3_VULCANO_IMAGEROUTER`, 1 sola imagen).
  image: { field: "image[]", template: "Image {n}", start: 1, max: 16 },
  durations: { min: 5, max: 15 }, // `seconds` válidos reales de este modelo (GET /v1/models, 13-12-2026).
  resolutions: ["2560x1440", "2944x1248", "1920x1440", "1440x1440", "1440x1920", "1440x2560"], // `size` real.
  aspectRatios: [], // ImageRouter no tiene `aspect_ratio`: solo `size` ("ANCHOxALTO").
  defaults: { model: "minimax/h3" },
  pricePerSecond: null, // precio real = `cost` de la respuesta, no un $/s. Catálogo: 0.65-1.95 USD/vídeo (post_generation).
  verified: false,
  verifiedSources: [
    "GET https://api.imagerouter.io/v1/models — catálogo real, 13-12-2026",
    "https://imagerouter.io/SKILL.md",
    "https://docs.imagerouter.io/api-reference/video-generation/index.md",
  ],
  notes: IMAGEROUTER_NOTES,
};

const SEEDANCE_25_IMAGEROUTER: R2VModelEntry = {
  id: "seedance_25_imagerouter",
  label: "Seedance 2.5 Reference-to-Video (ImageRouter directo)",
  transport: "imagerouter",
  endpoint: "https://api.imagerouter.io/v1/openai/videos/generations",
  // API DIRECTA de ImageRouter (solo con DEDALO_R2V_TRANSPORT=direct): `image[]`, hasta 16. Por
  // defecto se usa el hermano vía Vulcano (`SEEDANCE_25_VULCANO_IMAGEROUTER`, 1 sola imagen).
  image: { field: "image[]", template: "Image {n}", start: 1, max: 16 },
  durations: { min: 4, max: 30 }, // `seconds` válidos reales de este modelo (GET /v1/models, 13-12-2026).
  resolutions: [
    "854x480", "752x560", "640x640", "560x752", "480x854", "992x432", "1280x720", "1112x834",
    "960x960", "834x1112", "720x1280", "1470x630", "1920x1080", "1664x1248", "1440x1440",
    "1248x1664", "1080x1920", "2206x946",
  ],
  aspectRatios: [],
  defaults: { model: "bytedance/seedance-2.5" },
  pricePerSecond: null, // precio real = `cost` de la respuesta. Catálogo: 0.41-12 USD/vídeo, media 1.2 (post_generation).
  verified: false,
  verifiedSources: [
    "GET https://api.imagerouter.io/v1/models — catálogo real, 13-12-2026",
    "https://imagerouter.io/SKILL.md",
    "https://docs.imagerouter.io/api-reference/video-generation/index.md",
  ],
  notes: IMAGEROUTER_NOTES,
};

// ─────────────────────────────────────────────────────────────────────────────
// 5) Seedance 2.5 Reference-to-Video — Wiro directo (api.wiro.ai).
// VERIFICADO contra `POST /Tool/Detail` real (endpoint de solo lectura y gratuito permitido por esta
// tarea; llamada hecha con WIROAI_API_KEY el 13-12-2026 sin registrar la clave en ningún sitio;
// `slugowner`/`slugproject` limpios = "bytedance"/"seedance-2-5-reference", id de modelo 1916) +
// wiro.ai/docs (autenticación, patrón Run, Model Parameters, Tasks):
//   - `inputImage` (combinefileinput): 1-30 imágenes de referencia, etiqueta `[Image {n}]` desde 1,
//     URL directa en el mismo campo repetido (sin sufijo `Url`, ver "Model Parameters" §Combined). No
//     se cobran.
//   - `inputAudio` (combinefileinput, avanzado): 1-10 audios (wav/mp3), 2-30s cada uno, 30s
//     combinados, etiqueta `[Audio {n}]` desde 1. No se cobran.
//   - `inputVideo` (combinefileinput, no modelado aquí): 1-10 vídeos, mismas reglas, etiqueta
//     `[Video {n}]`; SÍ se cobran.
//   - `resolution` (obligatorio): 480p/720p/1080p, por defecto 720p. (El README del modelo dice
//     "480p o 720p" en "Limitaciones", pero el esquema real de `resolution` sí expone 1080p y el
//     propio `dynamicprice` tiene tarifa para 1080p: se usa el esquema, no el texto descriptivo.)
//   - `ratio` (opcional): adaptive(def.)/16:9/4:3/1:1/3:4/9:16/21:9. Con `inputVideo` se ignora.
//   - `duration` (obligatorio): "auto" o "4".."30" — TEXTO, no número. `generateAudio` (obligatorio):
//     "true"/"false" — también texto.
//   - Todos son campos TOP-LEVEL del cuerpo `Run` (multipart/form-data, por tener campos de archivo):
//     Wiro real no envuelve nada en `extra_params`, eso es solo la abstracción de Vulcano.
// Precio REAL (`dynamicprice`, `priceMethod:"reported-price"`, no un $/s fijo): sin vídeo de
// referencia, $0.0107/1000 tokens (480p/720p) o $0.0117/1000 (1080p); tokens = ancho × alto ×
// (duración_entrada + duración_salida) × 24 / 1024. Imágenes/audios de referencia NO se cobran.
// Ejemplo 8s/720p/9:16 sin vídeo: px=921600, out≈8.0417 → tokens≈173700 → ≈1.86 USD (coherente con los
// ~0.23 USD/s observados vía Vulcano para esta duración/resolución).
// Patrón Run/Task genérico también confirmado en wiro.ai/docs: `POST /Run/{owner}/{model}` →
// `{result,errors,taskid,socketaccesstoken}`; sondeo con `POST /Task/Detail {taskid}` → `tasklist[0]`
// con `status` ("task_postprocess_end" = terminado), `pexit` ("0" = éxito), `outputs[0].url`,
// `totalcost` (string USD real).
const SEEDANCE_25_WIRO_DIRECT: R2VModelEntry = {
  id: "seedance_25_wiro_direct",
  label: "Seedance 2.5 Reference-to-Video (Wiro directo)",
  transport: "wiro_direct",
  endpoint: "https://api.wiro.ai/v1/Run/bytedance/seedance-2-5-reference",
  image: { field: "inputImage", template: "[Image {n}]", start: 1, max: 30, format: "url" },
  audio: { field: "inputAudio", template: "[Audio {n}]", start: 1, max: 10, format: "url" },
  durations: { min: 4, max: 30 },
  resolutions: ["720p", "480p", "1080p"], // 720p primero: es el valor por defecto real del modelo.
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { generateAudio: true },
  pricePerSecond: null, // precio real por tokens (ver nota arriba), no un $/s constante.
  verified: true,
  verifiedSources: [
    "POST /Tool/Detail (bytedance/seedance-2-5-reference) — llamada real de solo lectura con WIROAI_API_KEY, 13-12-2026",
    "https://wiro.ai/docs/markdown/full-documentation.md — Model Parameters, Run a Model, Tasks",
  ],
  notes:
    "TODO (solo confirmable con una llamada de pago real): el coste efectivo (`totalcost`) frente a " +
    "la estimación por fórmula de arriba, y si `inputImage`/`inputAudio` aceptan URL directa en " +
    "multipart sin más campos (patrón documentado) o Wiro exige algo adicional no visible en " +
    "Tool/Detail. `outputFormat` (mp4/mov), `promptEnhancement` y `watermark` existen como parámetros " +
    "opcionales pero no están modelados en este registro.",
};

// ─────────────────────────────────────────────────────────────────────────────
// 6) Seedance 2.5 Reference-to-Video — vía el router `wiroai_dynamic` de Vulcano: actualizado el
// 15-12-2026 según guía oficial de Vulcano (probado en producción por equipo Vulcano ese día). El
// gateway Vulcano ahora pasa los campos comunes `reference_images` + `reference_audios` directamente a
// Wiro (antes solo admitía 1 imagen + 1 audio en campos `image`/`audio`). El modelo REAL de Wiro
// (bytedance/seedance-2-5-reference) admite hasta 30 imágenes y 10 audios (ver SEEDANCE_25_WIRO_DIRECT),
// etiquetas `[Image n]` / `[Audio n]` desde 1. Los campos `duration_seconds`, `resolution` y
// `generate_audio:true` son OBLIGATORIOS para Wiro.
const SEEDANCE_25_VULCANO_WIRO: R2VModelEntry = {
  id: "seedance_25_vulcano_wiro",
  label: "Seedance 2.5 Reference-to-Video (Vulcano · router wiroai_dynamic)",
  transport: "vulcano_wiro",
  // Lógico, no URL HTTP: el provider llama TextToVideo/ImageToVideo según si hay `image` inicial (mismo
  // patrón que Grok). `router_model` real va en el payload.
  endpoint: "vulcano:wiroai_dynamic/bytedance/seedance-2-5-reference",
  image: { field: "reference_images", template: "[Image {n}]", start: 1, max: 30, format: "url" },
  audio: { field: "reference_audios", template: "[Audio {n}]", start: 1, max: 10, format: "url", maxTotalSeconds: 30 },
  firstLastFrame: false, // `inputImage` son referencias; sin `inputImageLast` en su esquema.
  durations: { min: 4, max: 30 }, // Wiro: 4-30s (min real del modelo, ver SEEDANCE_25_WIRO_DIRECT).
  resolutions: ["720p", "480p", "1080p"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { router_model: "bytedance/seedance-2-5-reference", generate_audio: true },
  pricePerSecond: 0.23,
  verified: true,
  verifiedSources: [
    "vulcano_get_guide — sección Seedance 2.5 Reference vía Wiro, actualizado 15-12-2026, probado en producción",
    "POST /Tool/Detail (bytedance/seedance-2-5-reference) — esquema real del modelo, 13-12-2026",
  ],
  notes:
    "Actualizado 15-12-2026: el gateway Vulcano ahora acepta `reference_images` (array) + " +
    "`reference_audios` (array de URLs) y los pasa a Wiro. `duration_seconds`, `resolution` y " +
    "`generate_audio:true` son OBLIGATORIOS para este modelo. El fotograma inicial (si el plano encadena " +
    "con 'continue') va en `frame_image_url` → body.image, separado de reference_images (igual que Grok).",
};

// ─────────────────────────────────────────────────────────────────────────────
// 7) Seedance 2.5 — vía OpenRouter (router `openrouter_dynamic` de Vulcano). Verificado el 15-12-2026
// contra guía oficial de Vulcano (probado en producción): `reference_audios` (array de URLs) SÍ funciona
// en OpenRouter para modelos que anuncian capacidad de audio input (Seedance 2+), y la API rechaza la
// petición con otros modelos. `reference_images`: la guía no lo lista explícitamente para OpenRouter
// (solo para Grok/Wiro/Veo), pero la prueba de pago del 15-12-2026 (E1·plano 1 de «Marea Nocturna»)
// confirma que llegan: el clip reproduce el muelle de la ficha de localización.
const SEEDANCE_25_VULCANO_OPENROUTER: R2VModelEntry = {
  id: "seedance_25_vulcano_openrouter",
  label: "Seedance 2.5 (Vulcano · router openrouter_dynamic)",
  transport: "vulcano_openrouter",
  endpoint: "vulcano:openrouter_dynamic/bytedance/seedance-2.5",
  // `reference_images`: la guía no lo lista, pero la prueba de pago del 15-12-2026 confirma que el
  // modelo las usa. Sin regla de imagen el compilador caería al flujo antiguo y no mandaría ni la voz.
  image: { field: "reference_images", template: "[Image {n}]", start: 1, max: 9, format: "url" },
  firstLastFrame: true, // supported_frame_images: first_frame, last_frame
  audio: { field: "reference_audios", template: "[Audio {n}]", start: 1, max: 10, format: "url", maxTotalSeconds: 30 },
  durations: { min: 4, max: 30 }, // Mismo modelo real que SEEDANCE_25_WIRO_DIRECT: duración 4-30s.
  resolutions: ["720p", "480p", "1080p"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
  defaults: { router_model: "bytedance/seedance-2.5", generate_audio: true },
  pricePerSecond: 0.23, // Mismo modelo que Wiro: ~0,23 USD/s a 720p. Medido 15-12-2026: 4 s a 480p = 0,415 USD (~0,10/s).
  verified: true,
  verifiedSources: [
    "vulcano_get_guide — sección Seedance 2.5 via OpenRouter, actualizado 15-12-2026, probado en producción",
  ],
  notes:
    "OpenRouter acepta `reference_audios` (URLs) en modelos que anuncian audio input (Seedance 2+). " +
    "`reference_images` probado el 15-12-2026 (el clip reproduce la localización de referencia). " +
    "Etiquetas `[Image n]` / `[Audio n]` como en Wiro. `generate_audio:true` obligatorio. " +
    "Tarda más que Wiro (~5 min un clip de 4 s).",
};

// ─────────────────────────────────────────────────────────────────────────────
// ImageRouter VÍA VULCANO (transporte por defecto, guía de Vulcano del 15-12-2026): el driver de
// ImageRouter de Vulcano usa SOLO la primera imagen de `reference_images` (admite una) y NO envía
// ningún audio de entrada → sin regla `audio`: la voz va descrita en el prompt. Vulcano no avisa si
// se le manda algo que el modelo no usa, así que aquí no se declara lo que no llega.
const VULCANO_IMAGEROUTER_NOTES =
  "Vía Vulcano (imagerouter_dynamic): 1 sola imagen (la primera de reference_images, probado por " +
  "Vulcano 15-12-2026) y sin audio de referencia (el driver no lo envía). Etiqueta de la imagen en el " +
  "prompt sin convenio documentado: se usa «Image 1».";

const MINIMAX_H3_VULCANO_IMAGEROUTER: R2VModelEntry = {
  id: "minimax_h3_vulcano_imagerouter",
  label: "MiniMax H3 (Vulcano · router imagerouter_dynamic)",
  transport: "vulcano_imagerouter",
  endpoint: "vulcano:imagerouter_dynamic/minimax/h3",
  image: { field: "reference_images", template: "Image {n}", start: 1, max: 1, format: "url" },
  durations: { min: 5, max: 15 },
  resolutions: ["720p", "1080p"],
  aspectRatios: ["9:16", "16:9", "1:1"],
  defaults: { router_model: "minimax/h3" },
  pricePerSecond: 0.13, // Medido 15-12-2026: 5 s a 1440x2560 = 0,65 USD (catálogo ImageRouter: 0,65-1,95 USD/vídeo).
  verified: true, // Probado 15-12-2026: 5 s, 1440x2560 vertical, 0,65 USD.
  verifiedSources: ["Guía de Vulcano «Vídeo y audio: qué se puede hacer ahora», 15-12-2026"],
  notes: VULCANO_IMAGEROUTER_NOTES,
};

const SEEDANCE_25_VULCANO_IMAGEROUTER: R2VModelEntry = {
  id: "seedance_25_vulcano_imagerouter",
  label: "Seedance 2.5 (Vulcano · router imagerouter_dynamic)",
  transport: "vulcano_imagerouter",
  endpoint: "vulcano:imagerouter_dynamic/bytedance/seedance-2.5",
  image: { field: "reference_images", template: "Image {n}", start: 1, max: 1, format: "url" },
  durations: { min: 4, max: 30 },
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["9:16", "16:9", "1:1"],
  defaults: { router_model: "bytedance/seedance-2.5" },
  pricePerSecond: 0.11, // medido por Vulcano: 0,43 USD por 4 s a 480p
  verified: true,
  verifiedSources: ["Guía de Vulcano «Vídeo y audio: qué se puede hacer ahora», 15-12-2026 (probado 4 s a 480p)"],
  notes: VULCANO_IMAGEROUTER_NOTES,
};

// ─────────────────────────────────────────────────────────────────────────────
// Resto de la lista blanca (`src/config/video-models.json`) vía Vulcano, revisado el 15-12-2026 contra
// la documentación oficial de cada modelo (llms.txt de Wiro; GET openrouter.ai/api/v1/videos/models) y
// el driver de Vulcano:
//   - Wiro (`wiroai_dynamic`): TextToVideo traduce `reference_images` → `inputImage` (repetido),
//     `reference_audios` → `inputAudio`, `aspect_ratio` → `ratio`/`aspectRatio`, `duration_seconds` →
//     `duration` (texto) y `generate_audio` → `generateAudio`. ImageToVideo solo manda `image` →
//     `inputImage` y `last_frame` → `inputImageLast` (las referencias NO viajan en ImageToVideo).
//     `extra_params` se reenvía tal cual a /Run y tiene prioridad.
//   - OpenRouter (`openrouter_dynamic`): `image`/`last_frame` → `frame_images` (first_frame/last_frame)
//     y `reference_images` → `input_references`; `reference_audios` lo acepta en los modelos que anuncian
//     entrada de audio (guía de Vulcano). Su esquema público solo describe los roles first_frame y
//     last_frame de las imágenes: si un modelo admite además `input_references` solo lo dice una prueba
//     de pago (ver `verified` de cada entrada).

const WIRO_REF_NOTE = "Vía Vulcano (wiroai_dynamic), TextToVideo con referencias; un fotograma inicial (ImageToVideo) no lleva referencias.";

/** Seedance 2.5 Flash Reference (Wiro): mismo convenio que Seedance 2.5 Reference, límites más bajos. */
const SEEDANCE_25_FLASH_VULCANO_WIRO: R2VModelEntry = {
  id: "seedance_25_flash_vulcano_wiro",
  label: "Seedance 2.5 Flash Reference (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/bytedance/seedance-v2-5-flash-reference",
  image: { field: "reference_images", template: "[Image {n}]", start: 1, max: 10, format: "url" },
  audio: { field: "reference_audios", template: "[Audio {n}]", start: 1, max: 5, format: "url", maxTotalSeconds: 30 },
  firstLastFrame: false, // `inputImage` son referencias; no tiene `inputImageLast`.
  durations: { min: 4, max: 30 },
  resolutions: ["480p", "720p"], // minúscula (bytedance/*)
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { router_model: "bytedance/seedance-v2-5-flash-reference", generate_audio: true },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/bytedance/seedance-v2-5-flash-reference/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: `${WIRO_REF_NOTE} 1-10 imágenes [Image n]; 1-5 audios [Audio n] de 2-30 s, 30 s en total. generateAudio obligatorio.`,
};

/** MiniMax H3 Max R2V (Wiro): `Image n` / `Audio n` desde 1; audio solo con al menos una imagen. */
const MINIMAX_H3_R2V_VULCANO_WIRO: R2VModelEntry = {
  id: "minimax_h3_r2v_vulcano_wiro",
  label: "MiniMax H3 Max R2V (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/minimax/h3-max-r2v",
  image: { field: "reference_images", template: "Image {n}", start: 1, max: 9, format: "url" },
  audio: { field: "reference_audios", template: "Audio {n}", start: 1, max: 3, format: "url", maxTotalSeconds: 15 },
  maxTotalRefs: 12, // imágenes + vídeos + audios
  firstLastFrame: false,
  durations: { min: 5, max: 15 },
  resolutions: ["480p", "768p"], // Wiro los pide en MAYÚSCULA (480P/768P): lo hace applyVideoProviderParams.
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { router_model: "minimax/h3-max-r2v", generate_audio: true },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/minimax/h3-max-r2v/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: `${WIRO_REF_NOTE} Hasta 9 imágenes (Image n) y 3 audios (Audio n) de 2-15 s, 15 s en total; 12 ficheros como mucho.`,
};

/** HappyWan R2V (Wan 4.0, Wiro): `Image n` / `Audio n`; el audio de salida hay que pedirlo (audioEnabled). */
const HAPPYWAN_R2V_VULCANO_WIRO: R2VModelEntry = {
  id: "happywan_r2v_vulcano_wiro",
  label: "HappyWan R2V (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/alibaba/happywan-r2v",
  image: { field: "reference_images", template: "Image {n}", start: 1, max: 50, format: "url" },
  audio: { field: "reference_audios", template: "Audio {n}", start: 1, max: 10, format: "url" },
  firstFrame: "in_refs", // "continue": el fotograma anterior va detrás de las referencias («Image N is the first frame»).
  firstLastFrame: false, // no tiene parámetro de primer/último fotograma: `inputImage` son referencias.
  durations: { min: 2, max: 45 },
  resolutions: ["480p", "720p", "1080p"], // MAYÚSCULA en Wiro (480P…)
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  // `audioEnabled` (por defecto false) no es una clave común de Vulcano: va en extra_params, como texto.
  defaults: { router_model: "alibaba/happywan-r2v", generate_audio: true, extra_params: { audioEnabled: "true" } },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/alibaba/happywan-r2v/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: `${WIRO_REF_NOTE} Hasta 50 imágenes y 10 audios, citados como «Image n»/«Audio n». Sin audioEnabled el vídeo sale mudo.`,
};

/** Wan 3.0 R2V (Wiro): `Image n` / `Audio n`; audios 15 s en total; audioEnabled. */
const WAN_30_R2V_VULCANO_WIRO: R2VModelEntry = {
  id: "wan_30_r2v_vulcano_wiro",
  label: "Wan 3.0 R2V (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/alibaba/wan-3-0-r2v",
  image: { field: "reference_images", template: "Image {n}", start: 1, max: 10, format: "url" },
  audio: { field: "reference_audios", template: "Audio {n}", start: 1, max: 5, format: "url", maxTotalSeconds: 15 },
  firstLastFrame: false,
  durations: { min: 2, max: 30 },
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { router_model: "alibaba/wan-3-0-r2v", generate_audio: true, extra_params: { audioEnabled: "true" } },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/alibaba/wan-3-0-r2v/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: `${WIRO_REF_NOTE} Hasta 10 imágenes y 5 audios (wav/mp3, 15 s en total).`,
};

/**
 * Kling 4.0 Reference (Wiro): las referencias van en `inputImageReference` (`inputImage` es el primer
 * fotograma) y las voces en `inputAll`; ninguno de los dos es clave común de Vulcano → `extra_params`.
 * Etiquetas `@image_n` (referencias primero, luego primer/último fotograma) y `@voice_n`, desde 1.
 */
const KLING_V4_REF_VULCANO_WIRO: R2VModelEntry = {
  id: "kling_v4_ref_vulcano_wiro",
  label: "Kling 4.0 Reference (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/klingai/kling-v4-reference",
  image: { field: "inputImageReference", template: "@image_{n}", start: 1, max: 10, format: "url", via: "extra_params" },
  // SIN regla de audio a propósito: `inputAll` (voces, `@voice_n`, hasta 3, en extra_params) falla en
  // Wiro con «Task failed with pexit=1» (dos intentos el 16-12-2026 con 3 clips MP3 de 5,8-7,2 s de un
  // solo hablante; el mismo plano sin voces sale bien). Tercer fallo igual el 17-12-2026 en Start & end
  // frame con solo inputImage + inputImageLast + inputAll (sin referencias). La voz se describe en el prompt.
  // inputImage + inputImageLast. Sin referencias (1.ª prueba, 16-12-2026) respetó inicio y final; CON
  // referencias (2.ª, dos intentos) llega al final pero no abre en el inicio → no se ofrece.
  firstLastFrame: false,
  framesTaggedAfterRefs: "first_last",
  // Start & end frame: el límite de 10 imágenes incluye el primer y el último fotograma (quedan 8 para referencias).
  durations: { min: 3, max: 30 },
  resolutions: ["720p", "1080p", "4k"], // minúscula (klingai/*)
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "adaptive"],
  defaults: { router_model: "klingai/kling-v4-reference", generate_audio: true },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/klingai/kling-v4-reference/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes:
    "inputImageReference viaja en extra_params (lista de URLs). Voces de referencia (inputAll) desactivadas: fallan en " +
    "Wiro (pexit=1). Audio nativo por defecto (`audio: native`). Probado 16-12-2026: 4 s a 720p = 0,63 USD.",
};

/** Kling 4.0 Flash Reference (Wiro): como Kling 4.0 Reference, sin voces y solo 720p. */
const KLING_V4_FLASH_REF_VULCANO_WIRO: R2VModelEntry = {
  id: "kling_v4_flash_ref_vulcano_wiro",
  label: "Kling 4.0 Flash Reference (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/klingai/kling-v4-flash-reference",
  image: { field: "inputImageReference", template: "@image_{n}", start: 1, max: 10, format: "url", via: "extra_params" },
  firstLastFrame: false, // solo primer fotograma (inputImage), sin inputImageLast
  framesTaggedAfterRefs: "first", // «reference images first, then the first frame»
  durations: { min: 3, max: 20 },
  resolutions: ["720p"], // sin parámetro de resolución: siempre 720p
  aspectRatios: ["9:16", "16:9", "1:1", "21:9", "adaptive"],
  defaults: { router_model: "klingai/kling-v4-flash-reference", generate_audio: true },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/klingai/kling-v4-flash-reference/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: "Sin referencias de voz: la voz se describe en el prompt. inputImageReference viaja en extra_params.",
};

/**
 * MAGI-2 (Sand AI, Wiro): referencias en `inputImageReference` y audios en `inputAudio`, citados
 * `@Image1`/`@Audio1` (sin espacio ni guion). El primer fotograma (`inputImage`) NO se puede combinar
 * con referencias. Las dos listas viajan en extra_params (así el cuerpo a Wiro es uno solo, JSON).
 */
const MAGI_2_VULCANO_WIRO: R2VModelEntry = {
  id: "magi_2_vulcano_wiro",
  label: "MAGI-2 (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/sandai/magi-2",
  image: { field: "inputImageReference", template: "@Image{n}", start: 1, max: 10, format: "url", via: "extra_params" },
  audio: { field: "inputAudio", template: "@Audio{n}", start: 1, max: 5, format: "url", via: "extra_params" },
  // Sin referencias (ImageToVideo, 1.ª prueba del 16-12-2026) el último fotograma no se respetaba; con
  // referencias (TextToVideo con inputImage/inputImageLast en extra_params, 2.ª prueba) respetó inicio y final.
  firstLastFrame: true,
  // Doc: el primer fotograma «cannot be combined with reference images, videos or audios».
  durations: { min: 4, max: 30 },
  resolutions: ["1080p"], // sin parámetro de resolución: siempre 1080p
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
  defaults: { router_model: "sandai/magi-2", generate_audio: true },
  pricePerSecond: null,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/sandai/magi-2/llms.txt", "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
  notes: "Hasta 10 imágenes y 5 audios de referencia. generateAudio por defecto true (mismo precio).",
};

/**
 * Meta Muse Video 2 (Wiro): referencias en `inputImage` (hasta 20) y voces en `inputAudio` (hasta 5),
 * citadas `@Image1`/`@Audio1`. Viajan por los campos comunes de Vulcano (`reference_images` →
 * `inputImage`, `reference_audios` → `inputAudio`): el MCP rechaza listas en extra_params. Probado
 * de pago el 22-12-2026: 4 s a 720p = 0,32 USD, ficha fiel, diálogo en español y efectos en sincronía.
 */
const MUSE_VIDEO_2_VULCANO_WIRO: R2VModelEntry = {
  id: "muse_video_2_vulcano_wiro",
  label: "Meta Muse Video 2 (Vulcano · wiroai_dynamic)",
  transport: "vulcano_wiro",
  endpoint: "vulcano:wiroai_dynamic/meta/muse-video-2",
  image: { field: "reference_images", template: "@Image{n}", start: 1, max: 20, format: "url" },
  audio: { field: "reference_audios", template: "@Audio{n}", start: 1, max: 5, format: "url", fullSample: true },
  // Wiro: «inputImage: up to 20 images of people, products, places, a style or the first frame». El
  // fotograma anterior va detrás de las referencias y el prompt dice cuál es (no en `image`: pexit=1).
  firstFrame: "in_refs",
  firstFrameVerified: "23-12-2026: clips 18 y 1, 7, 8, 9 del E1 de «Fuera de su tiempo» (abren en el último fotograma del anterior)",
  firstLastFrame: false, // sin `inputImageLast` en su esquema.
  durations: { min: 4, max: 30 },
  resolutions: ["720p"], // 1080p se llama «1080p-wiro»: no se ofrece.
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
  defaults: { router_model: "meta/muse-video-2", generate_audio: true },
  pricePerSecond: 0.08,
  verified: true,
  verifiedSources: ["https://wiro.ai/models/meta/muse-video-2/llms.txt", "Prueba Dedalo 22-12-2026 (Kael, 4 s, 1 imagen + 1 voz)"],
  notes: "Hasta 20 imágenes y 5 audios de referencia. Las frases van entre comillas y con el nombre de quien habla.",
};

const OR_REF_NOTE =
  "Vía Vulcano (openrouter_dynamic): reference_images → input_references, reference_audios → audio de entrada. " +
  "El esquema público de OpenRouter solo describe first_frame/last_frame; las referencias se confirman con una prueba de pago.";

function openRouterEntry(e: {
  id: string;
  label: string;
  routerModel: string;
  imageTag: string;
  audioTag: string;
  imageMax: number;
  audioMax: number;
  audioTotal?: number;
  durations: { min: number; max: number };
  resolutions: string[];
  notes?: string;
  /** false si la prueba de pago mostró que el último fotograma no se respeta. */
  firstLastFrame?: boolean;
  /** Forma del fotograma inicial en "continue" (por defecto `"image"`: `frame_images` de OpenRouter). */
  firstFrame?: FirstFrameMode;
  firstFrameVerified?: string;
}): R2VModelEntry {
  return {
    id: e.id,
    label: e.label,
    transport: "vulcano_openrouter",
    endpoint: `vulcano:openrouter_dynamic/${e.routerModel}`,
    image: { field: "reference_images", template: e.imageTag, start: 1, max: e.imageMax, format: "url" },
    audio: { field: "reference_audios", template: e.audioTag, start: 1, max: e.audioMax, format: "url", ...(e.audioTotal ? { maxTotalSeconds: e.audioTotal } : {}) },
    firstLastFrame: e.firstLastFrame ?? true, // supported_frame_images: first_frame, last_frame
    ...(e.firstFrame ? { firstFrame: e.firstFrame } : {}),
    ...(e.firstFrameVerified ? { firstFrameVerified: e.firstFrameVerified } : {}),
    durations: e.durations,
    resolutions: e.resolutions,
    aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    defaults: { router_model: e.routerModel, generate_audio: true },
    pricePerSecond: null,
    verified: true, // Probado 16-12-2026: Omni Reference con 4 imágenes + 3 voces (las imágenes llegan: el clip reproduce las fichas).
    verifiedSources: [`https://openrouter.ai/api/v1/videos/models (${e.routerModel})`, "Prueba Dedalo 16-12-2026 (Ep. 1 · clip 2 de «Guardianes del Santuario»: 4 imágenes + 3 voces, Omni Reference y Start & end frame)"],
    notes: e.notes ? `${OR_REF_NOTE} ${e.notes}` : OR_REF_NOTE,
  };
}

// Seedance (ByteDance) en OpenRouter: mismo convenio [Image n]/[Audio n] que Seedance 2.5. Límites de la
// API de ByteDance: 2.0 → 9 imágenes y 3 audios (15 s en total); 2.5 Flash → los de su ficha en Wiro.
const SEEDANCE_25_FLASH_VULCANO_OPENROUTER = openRouterEntry({
  id: "seedance_25_flash_vulcano_openrouter", label: "Seedance 2.5 Flash (Vulcano · openrouter_dynamic)",
  routerModel: "bytedance/seedance-2.5-flash", imageTag: "[Image {n}]", audioTag: "[Audio {n}]", imageMax: 9, audioMax: 5, audioTotal: 30,
  durations: { min: 4, max: 30 }, resolutions: ["480p", "720p"],
});
const SEEDANCE_20_VULCANO_OPENROUTER = openRouterEntry({
  id: "seedance_20_vulcano_openrouter", label: "Seedance 2.0 (Vulcano · openrouter_dynamic)",
  routerModel: "bytedance/seedance-2.0", imageTag: "[Image {n}]", audioTag: "[Audio {n}]", imageMax: 9, audioMax: 3, audioTotal: 15,
  durations: { min: 4, max: 15 }, resolutions: ["480p", "720p", "1080p", "4K"],
});
const SEEDANCE_20_FAST_VULCANO_OPENROUTER = openRouterEntry({
  id: "seedance_20_fast_vulcano_openrouter", label: "Seedance 2.0 Fast (Vulcano · openrouter_dynamic)",
  routerModel: "bytedance/seedance-2.0-fast", imageTag: "[Image {n}]", audioTag: "[Audio {n}]", imageMax: 9, audioMax: 3, audioTotal: 15,
  durations: { min: 4, max: 15 }, resolutions: ["480p", "720p"],
});
const SEEDANCE_20_MINI_VULCANO_OPENROUTER = openRouterEntry({
  id: "seedance_20_mini_vulcano_openrouter", label: "Seedance 2.0 Mini (Vulcano · openrouter_dynamic)",
  routerModel: "bytedance/seedance-2.0-mini", imageTag: "[Image {n}]", audioTag: "[Audio {n}]", imageMax: 9, audioMax: 3, audioTotal: 15,
  durations: { min: 4, max: 15 }, resolutions: ["480p", "720p"],
  firstLastFrame: false, notes: "Start & end frame probado 16-12-2026: el último fotograma no se respeta.",
});
// MiniMax H3 en OpenRouter: precio por imagen de referencia (pricing_skus.reference_images) → las admite.
// Convenio y límites los de su ficha R2V en Wiro (Image n / Audio n, 9 imágenes, 3 audios, 15 s).
const HAILUO_3_VULCANO_OPENROUTER = openRouterEntry({
  id: "hailuo_3_vulcano_openrouter", label: "MiniMax Hailuo 3 (Vulcano · openrouter_dynamic)",
  routerModel: "minimax/hailuo-3", imageTag: "Image {n}", audioTag: "Audio {n}", imageMax: 9, audioMax: 3, audioTotal: 15,
  durations: { min: 5, max: 15 }, resolutions: ["2K"], firstLastFrame: false,
  // «do not support frame_images and input_references in the same request»: el inicio va con las referencias.
  firstFrame: "in_refs",
  notes: "Solo 2K; 0,04 USD por imagen de referencia además de 0,13 USD/s. Start & end frame con referencias rechazado por OpenRouter (16-12-2026): «MiniMax Hailuo video generations do not support frame_images and input_references in the same request». Tampoco sin imágenes y solo con las voces (16-12-2026): Vulcano manda reference_audios como input_references de audio, y OpenRouter rechaza igual cualquier referencia junto a los fotogramas.",
});
// Wan (Alibaba) en OpenRouter: convenio y límites de sus fichas R2V en Wiro.
const HAPPYWAN_VULCANO_OPENROUTER = openRouterEntry({
  id: "happywan_vulcano_openrouter", label: "HappyWan (Vulcano · openrouter_dynamic)",
  routerModel: "alibaba/happywan", imageTag: "Image {n}", audioTag: "Audio {n}", imageMax: 50, audioMax: 10,
  durations: { min: 2, max: 45 }, resolutions: ["480p", "720p", "1080p"], firstLastFrame: false, notes: "Start & end frame con referencias rechazado por OpenRouter (16-12-2026): «Alibaba video generations do not accept input_references alongside frame_images». Tampoco sin imágenes y solo con las voces (16-12-2026): Vulcano manda reference_audios como input_references de audio, y OpenRouter rechaza igual cualquier referencia junto a los fotogramas.",
});
const WAN_30_VULCANO_OPENROUTER = openRouterEntry({
  id: "wan_30_vulcano_openrouter", label: "Wan 3.0 (Vulcano · openrouter_dynamic)",
  routerModel: "alibaba/wan-3.0", imageTag: "Image {n}", audioTag: "Audio {n}", imageMax: 10, audioMax: 5, audioTotal: 15,
  durations: { min: 2, max: 30 }, resolutions: ["480p", "720p", "1080p"], firstLastFrame: false, notes: "Start & end frame con referencias rechazado por OpenRouter (16-12-2026): «Alibaba video generations do not accept input_references alongside frame_images». Tampoco sin imágenes y solo con las voces (16-12-2026): Vulcano manda reference_audios como input_references de audio, y OpenRouter rechaza igual cualquier referencia junto a los fotogramas.",
});

// Kling 4.5 Preview (Wiro) NO tiene entrada a propósito: no admite referencias (solo primer y último
// fotograma, citados @image_1/@image_2), así que sigue la ruta legacy: Omni Reference le compone un
// fotograma desde las fichas y Start & end frame manda las dos imágenes elegidas.

export const R2V_REGISTRY: Record<string, R2VModelEntry> = {
  [GROK_IMAGINE_15_XAI.id]: GROK_IMAGINE_15_XAI,
  [GROK_IMAGINE_15_VULCANO.id]: GROK_IMAGINE_15_VULCANO,
  [MINIMAX_H3_IMAGEROUTER.id]: MINIMAX_H3_IMAGEROUTER,
  [SEEDANCE_25_IMAGEROUTER.id]: SEEDANCE_25_IMAGEROUTER,
  [SEEDANCE_25_WIRO_DIRECT.id]: SEEDANCE_25_WIRO_DIRECT,
  [SEEDANCE_25_VULCANO_WIRO.id]: SEEDANCE_25_VULCANO_WIRO,
  [SEEDANCE_25_VULCANO_OPENROUTER.id]: SEEDANCE_25_VULCANO_OPENROUTER,
  [MINIMAX_H3_VULCANO_IMAGEROUTER.id]: MINIMAX_H3_VULCANO_IMAGEROUTER,
  [SEEDANCE_25_VULCANO_IMAGEROUTER.id]: SEEDANCE_25_VULCANO_IMAGEROUTER,
  [SEEDANCE_25_FLASH_VULCANO_WIRO.id]: SEEDANCE_25_FLASH_VULCANO_WIRO,
  [MINIMAX_H3_R2V_VULCANO_WIRO.id]: MINIMAX_H3_R2V_VULCANO_WIRO,
  [HAPPYWAN_R2V_VULCANO_WIRO.id]: HAPPYWAN_R2V_VULCANO_WIRO,
  [WAN_30_R2V_VULCANO_WIRO.id]: WAN_30_R2V_VULCANO_WIRO,
  [KLING_V4_REF_VULCANO_WIRO.id]: KLING_V4_REF_VULCANO_WIRO,
  [KLING_V4_FLASH_REF_VULCANO_WIRO.id]: KLING_V4_FLASH_REF_VULCANO_WIRO,
  [MAGI_2_VULCANO_WIRO.id]: MAGI_2_VULCANO_WIRO,
  [MUSE_VIDEO_2_VULCANO_WIRO.id]: MUSE_VIDEO_2_VULCANO_WIRO,
  [SEEDANCE_25_FLASH_VULCANO_OPENROUTER.id]: SEEDANCE_25_FLASH_VULCANO_OPENROUTER,
  [SEEDANCE_20_VULCANO_OPENROUTER.id]: SEEDANCE_20_VULCANO_OPENROUTER,
  [SEEDANCE_20_FAST_VULCANO_OPENROUTER.id]: SEEDANCE_20_FAST_VULCANO_OPENROUTER,
  [SEEDANCE_20_MINI_VULCANO_OPENROUTER.id]: SEEDANCE_20_MINI_VULCANO_OPENROUTER,
  [HAILUO_3_VULCANO_OPENROUTER.id]: HAILUO_3_VULCANO_OPENROUTER,
  [HAPPYWAN_VULCANO_OPENROUTER.id]: HAPPYWAN_VULCANO_OPENROUTER,
  [WAN_30_VULCANO_OPENROUTER.id]: WAN_30_VULCANO_OPENROUTER,
};

/** Busca un modelo R2V por id; `null` si no existe (modelo sin soporte R2V: caso normal, no error). */
export function getR2VModel(id: string): R2VModelEntry | null {
  return R2V_REGISTRY[id] ?? null;
}

// Pares direct ↔ vulcano del MISMO modelo lógico (para `transportForModel`).
const R2V_TRANSPORT_SIBLING: Record<string, string> = {
  [GROK_IMAGINE_15_XAI.id]: GROK_IMAGINE_15_VULCANO.id,
  [GROK_IMAGINE_15_VULCANO.id]: GROK_IMAGINE_15_XAI.id,
  [SEEDANCE_25_WIRO_DIRECT.id]: SEEDANCE_25_VULCANO_WIRO.id,
  [SEEDANCE_25_VULCANO_WIRO.id]: SEEDANCE_25_WIRO_DIRECT.id,
  [MINIMAX_H3_IMAGEROUTER.id]: MINIMAX_H3_VULCANO_IMAGEROUTER.id,
  [MINIMAX_H3_VULCANO_IMAGEROUTER.id]: MINIMAX_H3_IMAGEROUTER.id,
  [SEEDANCE_25_IMAGEROUTER.id]: SEEDANCE_25_VULCANO_IMAGEROUTER.id,
  [SEEDANCE_25_VULCANO_IMAGEROUTER.id]: SEEDANCE_25_IMAGEROUTER.id,
};

/**
 * Transporte efectivo de un modelo, según `DEDALO_R2V_TRANSPORT` ("vulcano" por defecto, o "direct").
 * - `imagerouter`↔`vulcano_imagerouter`: igual que los demás pares (Vulcano por defecto).
 * - Pares direct/vulcano (`xai_direct`↔`vulcano_grok`, `wiro_direct`↔`vulcano_wiro`): con `env=vulcano`
 *   (o sin fijar) se prefiere vulcano; con `env=direct` se prefiere direct. Si el modelo concreto no
 *   tiene el hermano registrado en `R2V_TRANSPORT_SIBLING`, se queda con su propio transporte.
 */
export function transportForModel(entry: R2VModelEntry): R2VTransport {
  const mode = process.env.DEDALO_R2V_TRANSPORT === "direct" ? "direct" : "vulcano";
  const hasSibling = !!R2V_TRANSPORT_SIBLING[entry.id];

  if (entry.transport === "vulcano_grok") return mode === "vulcano" || !hasSibling ? "vulcano_grok" : "xai_direct";
  if (entry.transport === "xai_direct") return mode === "direct" || !hasSibling ? "xai_direct" : "vulcano_grok";

  if (entry.transport === "vulcano_wiro") return mode === "vulcano" || !hasSibling ? "vulcano_wiro" : "wiro_direct";
  if (entry.transport === "wiro_direct") return mode === "direct" || !hasSibling ? "wiro_direct" : "vulcano_wiro";

  if (entry.transport === "vulcano_imagerouter") return mode === "vulcano" || !hasSibling ? "vulcano_imagerouter" : "imagerouter";
  if (entry.transport === "imagerouter") return mode === "direct" || !hasSibling ? "imagerouter" : "vulcano_imagerouter";

  return entry.transport;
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
  if (transport === "xai_direct" || transport === "vulcano_grok") return "xai";
  if (transport === "imagerouter" || transport === "vulcano_imagerouter") return "imagerouter";
  return "wiro"; // wiro_direct y vulcano_wiro comparten el mismo catálogo de voces de Wiro.
}

/**
 * Busca la entrada R2V a partir del proveedor y modelo NATIVO ya en uso en el resto de Dédalo. Para
 * routers (wiroai/openrouter/imagerouter), el modelo nativo es el `router_model` real (p. ej.
 * "bytedance/seedance-2-5-reference" o "bytedance/seedance-2.5"); para modelos base, es el id del modelo
 * (p. ej. "grok_imagine_video_15"). Las claves de `R2V_REGISTRY` son ids lógicos propios (`entry.id`),
 * así que esta función compara contra `defaults.model`/`defaults.router_model` de cada entrada, que SÍ
 * guardan el id nativo. `null` si el modelo no tiene ninguna entrada R2V (caso normal: sigue el flujo
 * i2v/t2v de siempre). Si hay varias entradas para el mismo modelo nativo (los pares
 * wiro_direct/vulcano_wiro), ya resuelve el transporte efectivo con `resolveEntryForTransport`.
 *
 * IMPORTANTE: para los routers, se necesita el `provider` además del modelo para distinguir entre:
 * - `wiroai` + `bytedance/seedance-2-5-reference` → SEEDANCE_25_VULCANO_WIRO
 * - `openrouter` + `bytedance/seedance-2.5` → SEEDANCE_25_VULCANO_OPENROUTER
 * - `imagerouter` + `bytedance/seedance-2.5` → SEEDANCE_25_IMAGEROUTER
 */
export function findR2VEntryByNativeModel(opts: {
  provider?: string | null;
  model?: string | null;
}): R2VModelEntry | null {
  const { provider, model: nativeModel } = opts;
  if (!nativeModel) return null;

  // Mapa explícito para routers (provider, router_model) → entry.id. Prioriza las rutas Vulcano (el
  // transporte por defecto) sobre las directas, que solo se usan si DEDALO_R2V_TRANSPORT=direct.
  const routerMap: Record<string, Record<string, string>> = {
    wiroai: {
      "bytedance/seedance-2-5-reference": SEEDANCE_25_VULCANO_WIRO.id,
      "bytedance/seedance-v2-5-flash-reference": SEEDANCE_25_FLASH_VULCANO_WIRO.id,
      "minimax/h3-max-r2v": MINIMAX_H3_R2V_VULCANO_WIRO.id,
      "alibaba/happywan-r2v": HAPPYWAN_R2V_VULCANO_WIRO.id,
      "alibaba/wan-3-0-r2v": WAN_30_R2V_VULCANO_WIRO.id,
      "klingai/kling-v4-reference": KLING_V4_REF_VULCANO_WIRO.id,
      "klingai/kling-v4-flash-reference": KLING_V4_FLASH_REF_VULCANO_WIRO.id,
      "sandai/magi-2": MAGI_2_VULCANO_WIRO.id,
      // "klingai/kling-v4-5-preview": sin referencias (solo primer/último fotograma) → ruta legacy.
      // "bytedance/seedance-2-5" (sin "-reference") no tiene entrada R2V (plain 2.5 no soporta refs).
    },
    openrouter: {
      "bytedance/seedance-2.5": SEEDANCE_25_VULCANO_OPENROUTER.id,
      "bytedance/seedance-2.5-flash": SEEDANCE_25_FLASH_VULCANO_OPENROUTER.id,
      "bytedance/seedance-2.0": SEEDANCE_20_VULCANO_OPENROUTER.id,
      "bytedance/seedance-2.0-fast": SEEDANCE_20_FAST_VULCANO_OPENROUTER.id,
      "bytedance/seedance-2.0-mini": SEEDANCE_20_MINI_VULCANO_OPENROUTER.id,
      "minimax/hailuo-3": HAILUO_3_VULCANO_OPENROUTER.id,
      "alibaba/happywan": HAPPYWAN_VULCANO_OPENROUTER.id,
      "alibaba/wan-3.0": WAN_30_VULCANO_OPENROUTER.id,
    },
    imagerouter: {
      "bytedance/seedance-2.5": SEEDANCE_25_VULCANO_IMAGEROUTER.id,
      "minimax/h3": MINIMAX_H3_VULCANO_IMAGEROUTER.id,
    },
  };

  if (provider && routerMap[provider]?.[nativeModel]) {
    const entry = R2V_REGISTRY[routerMap[provider][nativeModel]];
    return entry ? resolveEntryForTransport(entry) : null;
  }

  // Modelos base (grok/gemini) o cualquier otro: búsqueda genérica por `defaults.model`.
  const match = Object.values(R2V_REGISTRY).find(
    (e) => e.defaults?.model === nativeModel || e.defaults?.router_model === nativeModel,
  );
  return match ? resolveEntryForTransport(match) : null;
}

/**
 * Forma por defecto del fotograma inicial según el transporte, si la entrada no la fija:
 * - Grok por xAI directo: `image_tagged` (`<IMAGE_0>`).
 * - Wiro con referencias en campo propio (`via: "extra_params"`, Kling/MAGI-2): `wiro_input_image`.
 * - Wiro con referencias en `inputImage` (Seedance, MiniMax, Wan, HappyWan, Muse): `in_refs`, porque el
 *   ImageToVideo de Vulcano por Wiro solo lleva `image`, no las referencias.
 * - Resto (OpenRouter, Grok e ImageRouter por Vulcano): `image`.
 */
export function defaultFirstFrameMode(entry: R2VModelEntry): FirstFrameMode {
  if (entry.firstFrame) return entry.firstFrame;
  if (entry.transport === "xai_direct") return "image_tagged";
  if (entry.transport === "vulcano_wiro" || entry.transport === "wiro_direct") {
    return entry.image?.via === "extra_params" ? "wiro_input_image" : "in_refs";
  }
  return "image";
}

/** ¿Cabe el fotograma como una imagen más detrás de las referencias? ImageRouter solo usa la primera. */
export function canSendFirstFrameInRefs(entry: R2VModelEntry): boolean {
  if (!entry.image) return false;
  if (entry.transport === "vulcano_imagerouter" || entry.transport === "imagerouter" || entry.transport === "xai_direct") return false;
  return (entry.image.max ?? Infinity) >= 2;
}

/**
 * Forma EFECTIVA del fotograma inicial de un "continue". `"image"` sin `firstFrameVerified` pasa a
 * `"in_refs"` si cabe (forma segura); `override: "in_refs"` es el reintento automático tras un fallo del
 * proveedor con el fotograma en su campo propio (ver `jobs/first-frame-fallback.ts`).
 */
export function effectiveFirstFrameMode(entry: R2VModelEntry, override?: FirstFrameMode | null): FirstFrameMode {
  const base = defaultFirstFrameMode(entry);
  if (override === "in_refs" && canSendFirstFrameInRefs(entry)) return "in_refs";
  if (base === "image" && !entry.firstFrameVerified && canSendFirstFrameInRefs(entry)) return "in_refs";
  return base;
}
