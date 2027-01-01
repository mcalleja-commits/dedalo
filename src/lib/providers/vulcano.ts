/**
 * VulcanoProvider: adapter HTTP contra la API interna de Vulcano.
 *
 * Patrón tomado de Trazzo (`agente/turno_sdk.py::_vulcano`): dirección interna de la
 * compañía, **sin credenciales** (confianza de red — no hay API key ni token). Es el
 * proveedor secundario (Buzzy es el primario vía OAuth MCP).
 *
 * Contrato:
 *   - POST JSON a `${DEDALO_VULCANO}/model/{TextToImage|ImageToImage|TextToVideo|ImageToVideo}`
 *     y `${DEDALO_VULCANO}/tool/get_async_response`.
 *   - Body lleva `config:{provider,model,project,description}`.
 *   - Imagen: SÍNCRONA → `result.content` es la URL del asset.
 *   - Vídeo: ASÍNCRONO (`asynchronous_method:true`) → `result.async_job_struct.id`;
 *     se pollea `tool/get_async_response` hasta que `result.content` llega
 *     (o `result.status === "error"`).
 *   - Envelope: `success` / `!error`; el payload real vive en `result`. En desarrollo el
 *     PHP puede anteponer avisos al JSON → se recorta desde el primer `{`.
 *
 * Gating: se activa si la env var `DEDALO_VULCANO_URL` está definida (la dirección interna).
 * Sin ella, el router usa MockProvider. No hay token.
 */

import type {
  VideoProvider,
  ImageProvider,
  AudioProvider,
  SubmitResult,
  PollResult,
  JobPayload,
  ProviderCapabilities,
} from "./types";
import { BASE_VIDEO_COST_PER_SECOND } from "@/lib/pricing/vulcano-prices";

/** Dirección interna de Vulcano (sin credenciales). Gating del router por su presencia. */
export const VULCANO_URL = process.env.DEDALO_VULCANO_URL;

const PROJECT = "dedalo";
const PROVIDER = "grok";
const MODELO_IMAGEN = "grok_imagine_image";
const MODELO_VIDEO = "grok_imagine_video_15";

export { BASE_VIDEO_COST_PER_SECOND };

interface VulcanoResult {
  content?: unknown;
  status?: string;
  reason?: string;
  detail?: string;
  async_job_struct?: { id?: string | number };
  /** Id de auditoría de Vulcano (distinto del id del job), presente al completar. */
  execution_id?: string;
  /** Coste REAL de la ejecución (p. ej. `{ total_cost: 0.02 }`), presente al completar. */
  usage?: { total_cost?: number };
  errors?: unknown;
}

/**
 * URL del resultado en `content`: una URL directa (vídeo, imagen, TTS, efectos) o la primera de
 * `content.audios[]` (música de Eleven Music: `[{media}]` —la forma real, 21-12-2026—, `[{url}]` o
 * `["https://…"]`).
 */
export function resultUrlFromContent(content: unknown): string | null {
  if (typeof content === "string") return content.startsWith("http") ? content : null;
  if (content && typeof content === "object") {
    const audios = (content as { audios?: unknown }).audios;
    if (Array.isArray(audios)) {
      for (const a of audios) {
        const o = a && typeof a === "object" ? (a as Record<string, unknown>) : null;
        const u = typeof a === "string" ? a : o ? (o.media ?? o.url ?? o.audio_url) : null;
        if (typeof u === "string" && u.startsWith("http")) return u;
      }
    }
  }
  return null;
}

/** Interpreta el `result` de `tool/get_async_response` como `PollResult` (done/running/failed). */
function pollResultFromVulcano(result: VulcanoResult, fallbackCost?: number): PollResult {
  if (result.status === "error") {
    return { status: "failed", error: String(result.reason ?? result.detail ?? "Error desconocido (Vulcano)") };
  }
  const contentUrl = resultUrlFromContent(result.content);
  if (contentUrl) {
    return {
      status: "done",
      url: contentUrl,
      cost: result.usage?.total_cost ?? fallbackCost,
      executionId: result.execution_id,
    };
  }
  return { status: "running" };
}

/**
 * Vulcano respondió, pero con error (`success:false`): es una respuesta definitiva del proveedor (p. ej.
 * «Task failed with pexit=1» de Wiro al sondear), no un fallo de red. Al sondear se trata como `failed`
 * para no reintentar hasta agotar `MAX_CONSECUTIVE_POLL_ERRORS` con un mensaje de «error de red».
 */
export class VulcanoRejectedError extends Error {}

/**
 * Llama a Vulcano por su dirección interna y devuelve su `result`.
 * Lanza si la env no está configurada, si la red falla o si Vulcano devuelve error.
 */
/** El `config` siempre acarrea project + description (traza en Vulcano), preservando lo que ya traiga. */
export function withVulcanoConfig(body: Record<string, unknown>): Record<string, unknown> {
  const config = { ...((body.config as Record<string, unknown>) ?? {}), project: PROJECT, description: "Dedalo" };
  return { ...body, config };
}

async function callVulcano(route: string, body: Record<string, unknown>): Promise<VulcanoResult> {
  if (!VULCANO_URL) {
    throw new Error("VulcanoProvider: DEDALO_VULCANO no configurada. Usa MockProvider.");
  }

  const payload = withVulcanoConfig(body);

  const t0 = Date.now();
  const res = await fetch(`${VULCANO_URL}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const elapsedMs = Date.now() - t0;
  // Cronometraje por petición (imagen de personaje/localización es SÍNCRONA → esto es su tiempo de generación).
  console.log(`[vulcano] ${route} → ${res.status} en ${elapsedMs}ms (${(elapsedMs / 1000).toFixed(1)}s)`);

  // En desarrollo el PHP puede anteponer avisos antes del JSON: recorta desde el primer `{`.
  const brace = text.indexOf("{");
  if (brace < 0) throw new Error(`Vulcano devolvió una respuesta no-JSON (${res.status})`);
  const d = JSON.parse(text.slice(brace)) as { success?: boolean; error?: unknown; result?: VulcanoResult; errors?: unknown };
  stripInternalFields(d);

  const ok = d.success ?? !d.error;
  if (!ok) {
    const errs = (d.result as VulcanoResult | undefined)?.errors ?? d.errors ?? d.error ?? d;
    throw new VulcanoRejectedError("Vulcano no pudo: " + JSON.stringify(errs).slice(0, 300));
  }
  return d.result ?? {};
}

/**
 * Quita de la respuesta de Vulcano los campos internos que no usamos y que no deben circular por
 * Dedalo (ni en errores, ni en logs, ni en BD): `async_job_struct.script` (línea de comandos y rutas
 * del servidor de Vulcano) y `raw_driver_response` (copia cruda de la respuesta del driver, que
 * repite ese mismo `script`). De `async_job_struct` solo necesitamos el `id`.
 */
function stripInternalFields(d: { result?: VulcanoResult }): void {
  const r = d.result as (VulcanoResult & { raw_driver_response?: unknown }) | undefined;
  if (!r) return;
  delete r.raw_driver_response;
  // Wiro (y otros) devuelven el id como número; Dedalo lo guarda siempre como texto.
  if (r.async_job_struct) {
    const id = r.async_job_struct.id;
    r.async_job_struct = { id: id === undefined || id === null || id === "" ? undefined : String(id) };
  }
}

/** Id del job asíncrono tal como lo espera Vulcano al sondear: los ids numéricos vuelven a número. */
function vulcanoAsyncId(extId: string): string | number {
  return /^\d+$/.test(extId) ? Number(extId) : extId;
}

/** Normaliza el ratio a los que acepta Vulcano; cae a 9:16 (vertical, por defecto en Dedalo). */
function normalizeRatio(ratio?: string | null): string {
  const allowed = ["1:1", "9:16", "16:9", "3:4", "4:3", "2:3", "3:2"];
  return ratio && allowed.includes(ratio) ? ratio : "9:16";
}

/**
 * ImageRouter-vídeo exige `size` = 'auto' o 'ANCHOxALTO' (p. ej. '1024x768'); NO acepta etiquetas
 * tipo "480p". Como cada modelo tiene sus propias combinaciones válidas (p. ej. minimax/h3 rechaza
 * 720x1280), por defecto usamos 'auto' (el modelo elige una resolución válida) y solo respetamos un
 * valor explícito si ya viene como ANCHOxALTO.
 */
function routerVideoSize(resolution?: string | null): string {
  return resolution && /^\d+x\d+$/i.test(resolution) ? resolution.toLowerCase() : "auto";
}

/** Tamaños publicados por ImageRouter para minimax/h3 (los únicos que acepta), por ratio. */
const MINIMAX_H3_SIZES: Record<string, string> = {
  "9:16": "1440x2560",
  "16:9": "2560x1440",
  "1:1": "1440x1440",
  "3:4": "1440x1920",
  "4:3": "1920x1440",
};

/**
 * Dimensiones píxel (width/height) a partir de la resolución ("720p", "480p"… o ya "ANCHOxALTO")
 * y el aspect ratio ("9:16", "16:9"). Muchos modelos de ImageRouter (seedance, kling, veo, wan…)
 * EXIGEN width y height explícitos; y calcularlos desde el 9:16 nos da por fin vídeo vertical real.
 * 720p · 9:16 → 720×1280; 720p · 16:9 → 1280×720.
 */
function routerVideoDimensions(resolution?: string | null, aspectRatio?: string | null): { width: number; height: number } {
  if (resolution && /^\d+x\d+$/i.test(resolution)) {
    const [w, h] = resolution.toLowerCase().split("x").map(Number);
    return { width: w, height: h };
  }
  const m = resolution?.match(/^(\d+)\s*p$/i);
  const shortSide = m ? parseInt(m[1], 10) : 720;
  const am = (aspectRatio ?? "9:16").match(/^(\d+)\s*:\s*(\d+)$/);
  const rw = am ? parseInt(am[1], 10) : 9;
  const rh = am ? parseInt(am[2], 10) : 16;
  let width: number, height: number;
  if (rw <= rh) {
    width = shortSide;
    height = Math.round((shortSide * rh) / rw);
  } else {
    height = shortSide;
    width = Math.round((shortSide * rw) / rh);
  }
  // Al par HACIA ARRIBA: 480·16/9 = 853,3 → 854 (el tamaño estándar; 852 lo rechaza Seedance 2.5).
  return { width: width + (width % 2), height: height + (height % 2) };
}

/**
 * Ajusta el body de VÍDEO a las claves que espera cada proveedor del gateway Vulcano.
 * El modelo base/alias ya va en `config.model`; aquí se añade lo específico de cada driver:
 *
 *   grok        → resolution tal cual ("480p"); duration_seconds; aspect_ratio; image = 1 fotograma. Sin router.
 *                 Grok Imagine Video 1.5 ya genera audio+diálogo NATIVO sin pedir nada.
 *   wiroai      → modelo real (owner/slug, p. ej. "alibaba/happywan") en `model`; resolution en MAYÚSCULA (480P/720P/1080P),
 *                 salvo Seedance (bytedance/*) y Kling (klingai/*), que la exigen en minúscula.
 *   imagerouter → modelo real en `model` (no `router_model`); duración en `seconds`; `size` ('auto' | ANCHOxALTO), NO `resolution`.
 *   openrouter  → modelo real en `model`; aspect_ratio/duration_seconds estándar.
 *
 * `generate_audio` se pide a los routers cuyo modelo lo soporte (minimax/h3…); Grok no lo necesita (audio nativo).
 */
function applyVideoProviderParams(provider: string, body: Record<string, unknown>, job: JobPayload, duration: number): void {
  switch (provider) {
    case "wiroai":
      if (job.router_model) body.model = job.router_model;
      // Los modelos antiguos de Wiro piden MAYÚSCULA (480P); Seedance de ByteDance la exige en
      // minúscula («resolution must be one of: 480p, 720p, 1080p», probado el 15-12-2026).
      if (job.resolution) {
        // Minúscula: Seedance (bytedance/*) y Kling (klingai/*: «720p, 1080p, 4k»). Mayúscula: el resto
        // (MiniMax «480P/768P», HappyWan y Wan «480P/720P/1080P»). Según el llms.txt de cada modelo en Wiro.
        body.resolution = /^(bytedance|klingai|meta)\//i.test(job.router_model ?? "") ? job.resolution.toLowerCase() : job.resolution.toUpperCase();
      }
      if (job.generate_audio) body.generate_audio = true;
      // Start & end frame: en Wiro el fotograma final se llama `inputImageLast` (Kling 4.0 Reference,
      // Kling 4.5 Preview, MAGI-2; llms.txt de cada modelo). Además de la clave común `last_frame`, va en
      // `extra_params`, que Vulcano reenvía tal cual a Wiro y tiene prioridad (guía del MCP, 15-12-2026).
      if (typeof job.last_frame === "string" && job.last_frame) {
        const extra = (body.extra_params as Record<string, unknown> | undefined) ?? {};
        body.extra_params = { ...extra, inputImageLast: job.last_frame };
      }
      break;
    case "imagerouter": {
      // El gateway lee el modelo real en `model` (el alias "imagerouter_dynamic" de config.model
      // resuelve a "dynamic", que NO es ejecutable); router_model solo no basta.
      if (job.router_model) body.model = job.router_model;
      body.seconds = duration; // ImageRouter usa `seconds`
      delete body.resolution; // usa `size` / width+height, no `resolution`
      const rm = (job.router_model ?? "").toLowerCase();
      if (/minimax/.test(rm)) {
        // minimax RECHAZA width/height explícitos y solo admite sus tamaños publicados
        // (api.imagerouter.io/v1/models). Con 'auto' sale APAISADO (2560x1440, probado el 15-12-2026),
        // así que se elige por ratio el tamaño publicado que corresponde; 'auto' solo si no hay.
        body.size = MINIMAX_H3_SIZES[normalizeRatio(job.aspect_ratio)] ?? routerVideoSize(job.resolution);
      } else {
        // El resto (seedance, kling, veo, wan…) EXIGE width y height explícitos; damos ambos
        // (más `size` = ANCHOxALTO) calculados desde resolución + ratio → vídeo vertical real.
        const { width, height } = routerVideoDimensions(job.resolution, job.aspect_ratio);
        body.width = width;
        body.height = height;
        body.size = `${width}x${height}`;
      }
      if (job.generate_audio) body.generate_audio = true;
      break;
    }
    case "openrouter":
      if (job.router_model) body.model = job.router_model;
      if (job.generate_audio) body.generate_audio = true;
      break;
    // grok / gemini (Veo) y cualquier base: resolution/aspect_ratio/duration_seconds estándar.
    // Grok genera audio nativo por sí solo; no hay que mandar generate_audio.
  }
}

/**
 * Ajusta el body de IMAGEN a las claves que espera cada proveedor.
 *
 *   grok        → image (URL o array de referencias); aspect_ratio. Sin resolution ni router.
 *   wiroai      → modelo real (owner/slug) en `model`; resolution ∈ {1K,2K,4K,8K} (por defecto 2K).
 *   imagerouter → modelo real en `router_model`; output_format=png.
 *   openrouter  → modelo real en `router_model`.
 */
function applyImageProviderParams(provider: string, body: Record<string, unknown>, job: JobPayload): void {
  switch (provider) {
    case "wiroai":
      if (job.router_model) body.model = job.router_model;
      // Wiro-imagen exige una resolución tipo 1K/2K/4K/8K; si no viene en ese formato, por defecto 2K.
      body.resolution = job.resolution && /^\d+K$/i.test(job.resolution) ? job.resolution.toUpperCase() : "2K";
      break;
    case "imagerouter":
      // El gateway lee el modelo real en `model` (el alias resuelve a "dynamic", no ejecutable).
      if (job.router_model) body.model = job.router_model;
      body.output_format = "png";
      break;
    case "openrouter":
      if (job.router_model) body.model = job.router_model;
      break;
    // grok / gemini y cualquier base: solo image + aspect_ratio.
  }
}

/**
 * Duración máxima (segundos) de un clip de Grok Imagine Video 1.5 vía Vulcano.
 *
 * No hay forma de consultar el límite real en tiempo de ejecución: el gateway HTTP de Vulcano que
 * usa Dédalo no expone esta ficha (ver nota de `BASE_VIDEO_COST_PER_SECOND` más arriba), y las dos
 * fuentes que sí tenemos no coinciden:
 *   - xAI (el fabricante) documenta hasta 15s para Grok Imagine Video 1.5.
 *   - El gateway de Vulcano acepta `duration_seconds` entre 1 y 30 sin validar contra el modelo real
 *     (lo recorta/pasa tal cual; no sabemos si el modelo lo soporta o lo trunca en silencio).
 * Por eso queda configurable por entorno, con 10s por defecto: más conservador que los 15s que
 * promete xAI, hasta confirmar contra Vulcano cuál es el límite real que no falla ni trunca.
 */
const GROK_VIDEO_MAX_DURATION_SECONDS = Number(process.env.DEDALO_GROK_VIDEO_MAX_DURATION_SECONDS) || 10;

/**
 * Petición EXACTA de vídeo a Vulcano para un job: ruta y cuerpo tal cual viajan (con `config.project`).
 * La usan el envío real (`VulcanoVideoProvider.submit`) y la vista previa del editor, para que lo que se
 * enseña sea lo que se manda. Pura: sin red.
 */
export function buildVulcanoVideoRequest(job: JobPayload): { route: string; body: Record<string, unknown>; duration: number; model: string } {
  // i2v/first_last/r2v parten de una imagen inicial; t2v no.
  const base = job.frame_image_url && job.generation_mode !== "t2v" ? job.frame_image_url : "";
  const provider = job.vulcano_provider ?? PROVIDER;
  const model = job.model ?? MODELO_VIDEO; // en routers, el alias (p. ej. wiroai_dynamic)
  const duration = Math.max(1, Math.min(30, job.duration_seconds ?? 4));

  const body: Record<string, unknown> = {
    config: { provider, model },
    prompt: job.prompt,
    aspect_ratio: normalizeRatio(job.aspect_ratio),
    duration_seconds: duration,
    asynchronous_method: true,
  };
  if (job.resolution) body.resolution = job.resolution;
  if (base) body.image = base;
  // Parámetros propios del modelo (Wiro: `audioEnabled`, `inputImageReference`…; ver `R2VRefRule.via`
  // en r2v/registry.ts). Vulcano los reenvía tal cual al proveedor y tienen prioridad.
  if (job.extra_params && typeof job.extra_params === "object" && !Array.isArray(job.extra_params)) {
    body.extra_params = { ...(job.extra_params as Record<string, unknown>) };
  }

  // Parámetros específicos del proveedor elegido (grok/wiroai/imagerouter/openrouter).
  applyVideoProviderParams(provider, body, job, duration);

  // R2V: reference images y audio (Grok 1.5, Seedance 2.5 Reference vía Wiro, Seedance 2.5 vía OpenRouter,
  // otros modelos que lo soporten). Actualizado 15-12-2026: Vulcano forwarda estos campos comunes a los
  // drivers que los acepten (Grok, Wiro, OpenRouter para audio en modelos Seedance 2+).
  if (job.reference_images && Array.isArray(job.reference_images) && job.reference_images.length > 0) {
    body.reference_images = job.reference_images;
  }
  if (job.reference_audios && Array.isArray(job.reference_audios) && job.reference_audios.length > 0) {
    body.reference_audios = job.reference_audios;
  }

  // Campos de referencia adicionales (last_frame, video, audio/audio_url, task, previous_job_id) que la
  // guía menciona como comunes pero que hoy Dédalo no usa: se pasarían aquí si el job los trajera.
  if (job.last_frame) body.last_frame = job.last_frame;
  if (job.video) body.video = job.video;
  if (job.audio) body.audio = job.audio;
  if (job.audio_url) body.audio_url = job.audio_url;
  if (job.task) body.task = job.task;
  if (job.previous_job_id) body.previous_job_id = job.previous_job_id;

  return { route: base ? "model/ImageToVideo" : "model/TextToVideo", body: withVulcanoConfig(body), duration, model };
}

export class VulcanoVideoProvider implements VideoProvider {
  name = "vulcano";

  capabilities(): ProviderCapabilities {
    return {
      provider: "vulcano",
      display_name: "Vulcano (Grok)",
      models: [
        {
          model: MODELO_VIDEO,
          display_name: "Grok Imagine Video 1.5",
          resolutions: ["480p", "720p", "1080p"],
          ratios: ["9:16", "16:9", "1:1"],
          durations: { min: 1, max: GROK_VIDEO_MAX_DURATION_SECONDS },
          generation_modes: ["t2v", "i2v"],
          cost_per_second: BASE_VIDEO_COST_PER_SECOND[MODELO_VIDEO],
          supports_audio: true, // Grok Imagine Video 1.5 genera audio y diálogo de forma nativa (sin flag)
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const { route, body, duration, model } = buildVulcanoVideoRequest(job);
    const result = await callVulcano(route, body);
    const extId = result.async_job_struct?.id != null ? String(result.async_job_struct.id) : undefined;
    if (!extId) throw new Error("Vulcano no devolvió async_job_struct.id para el vídeo");

    // Coste estimado para el presupuesto: modelos base por su $/s (tabla única); routers, precio de catálogo.
    const catalog = typeof job.catalog_cost === "number" ? (job.catalog_cost as number) : undefined;
    const baseRate = BASE_VIDEO_COST_PER_SECOND[model];
    const cost = baseRate != null ? baseRate * duration : catalog;
    return { extId, cost, request: { route, body } };
  }

  async poll(extId: string): Promise<PollResult> {
    let result: VulcanoResult;
    try {
      result = await callVulcano("tool/get_async_response", {
        result: { async_job_struct: { id: vulcanoAsyncId(extId) } },
      });
    } catch (e) {
      if (e instanceof VulcanoRejectedError) return { status: "failed", error: e.message };
      throw e; // red/5xx: lo reintenta jobs/poll.ts
    }
    return pollResultFromVulcano(result);
  }
}

export class VulcanoImageProvider implements ImageProvider {
  name = "vulcano";

  capabilities(): ProviderCapabilities {
    return {
      provider: "vulcano",
      display_name: "Vulcano (Grok)",
      models: [
        {
          model: MODELO_IMAGEN,
          display_name: "Grok Imagine Image",
          resolutions: ["1024x1024", "1792x1024", "1024x1792"],
          ratios: ["1:1", "16:9", "9:16", "3:4", "4:3"],
          durations: { min: 0, max: 0 },
          generation_modes: ["t2v", "i2v"],
          cost_per_second: 0.075,
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const provider = job.vulcano_provider ?? PROVIDER;
    const model = job.model ?? MODELO_IMAGEN; // en routers, el alias (p. ej. imagerouter_dynamic)

    // Entrada i2i para el fotograma: si ya hay un fotograma inicial, manda ese; si no, compón el
    // fotograma desde las referencias https del plano (personaje/localización) para anclar la cara y
    // estética reales en vez de inventarlas desde el texto. Vulcano acepta `image` como una URL o
    // como array de URLs de referencia; si no hay ninguna, cae a TextToImage (solo guion).
    const httpsRefs = (job.reference_image_urls ?? []).filter(
      (u): u is string => typeof u === "string" && u.startsWith("https://"),
    );
    const imageInput: string | string[] =
      job.frame_image_url
        ? job.frame_image_url
        : httpsRefs.length === 1
          ? httpsRefs[0]
          : httpsRefs; // 0 → [] (TextToImage); >1 → array de referencias
    const hasImage = Array.isArray(imageInput) ? imageInput.length > 0 : !!imageInput;

    const body: Record<string, unknown> = {
      config: { provider, model },
      prompt: job.prompt,
      aspect_ratio: normalizeRatio(job.aspect_ratio ?? "1:1"),
      // Siempre asíncrono (decisión 2 de la spec del motor de jobs): Grok/ImageRouter pueden seguir
      // respondiendo con la URL directa pese a pedirlo (se trata como hecho al momento, ver abajo),
      // pero el camino normal es guardar `ext_job_id` y sondear, igual que vídeo.
      asynchronous_method: true,
    };
    // Wiro (nano-banana): varias referencias van en UN texto separado por comas. Con un array el modelo solo
    // aprovechaba la primera (el plató): las caras de las fichas salían inventadas (27-12-2026, E1 plano 18;
    // mismo prompt con comas = Elian fiel a su ficha).
    if (hasImage) body.image = provider === "wiroai" && Array.isArray(imageInput) ? imageInput.join(",") : imageInput;

    // Parámetros específicos del proveedor elegido (grok/wiroai/imagerouter/openrouter).
    applyImageProviderParams(provider, body, job);

    const result = await callVulcano(hasImage ? "model/ImageToImage" : "model/TextToImage", body);
    const catalog = typeof job.catalog_cost === "number" ? (job.catalog_cost as number) : 0.075;

    const extId = result.async_job_struct?.id != null ? String(result.async_job_struct.id) : undefined;
    if (extId) return { extId, cost: catalog };
    // Defensivo: si el proveedor respondiera igualmente con la URL directa pese a pedir asíncrono,
    // se trata como hecho al instante (no es el camino normal, pero no debe romper el job).
    const url = result.content;
    if (typeof url === "string" && url.startsWith("http")) {
      return { extId: `sync:${url}`, cost: catalog };
    }
    throw new Error("Vulcano no devolvió ni URL de imagen ni async_job_struct.id");
  }

  async poll(extId: string): Promise<PollResult> {
    if (extId.startsWith("sync:")) {
      // El coste ya lo fijó submit (catalog_cost del modelo). Camino defensivo (ver submit): sin
      // usage.total_cost real porque nunca se sondeó, se conserva el estimado.
      return { status: "done", url: extId.slice("sync:".length) };
    }
    const result = await callVulcano("tool/get_async_response", {
      result: { async_job_struct: { id: vulcanoAsyncId(extId) } },
    });
    return pollResultFromVulcano(result);
  }
}

/**
 * Cuerpo HTTP de `model/TextToSpeech` (ElevenLabs vía Vulcano, voz de catálogo). El nombre de modelo
 * del catálogo es `"elevenlabs"` (NO `"elevenlabs_tts"`: ese id no existe y hacía fallar la llamada
 * real); el motor (p. ej. `"eleven_v3"`) viaja en `job.engine`, y el voice_id elegido en `job.voiceId`
 * → `payload.id`. Sin consumidor propio hoy (la muestra de voz de un personaje usa `designVoice` /
 * Voice Design, más abajo); se deja por si una generación de TTS de catálogo (no Voice Design) vuelve
 * a hacer falta.
 */
/** Etiquetas de interpretación de ElevenLabs v3 (`[Galician accent]`, `[whispers]`…). */
const V3_TAG_RE = /\[[^\]\n]{1,80}\]\s*/g;

/** Solo `eleven_v3` interpreta las etiquetas `[…]`; cualquier otro motor las LEE en voz alta. */
export function ttsPromptForEngine(prompt: string, engine?: string | null): string {
  return engine === "eleven_v3" ? prompt : prompt.replace(V3_TAG_RE, "").trim();
}

export function buildTtsBody(job: JobPayload): Record<string, unknown> {
  const body: Record<string, unknown> = {
    config: { provider: "elevenlabs", model: "elevenlabs" },
    prompt: ttsPromptForEngine(job.prompt, job.engine),
  };
  if (job.voiceId) body.id = job.voiceId;
  if (job.engine) body.engine = job.engine;
  if (job.language_code) body.language_code = job.language_code;
  return body;
}

/** Modelo lógico de Dedalo para la narración con voz clonada de una muestra (ver `submit`). */
export const VOICE_CLONE_TTS_MODEL = "voice_clone_tts";
/**
 * Modelo real en Wiro: ElevenLabs Voice Clone v4 (`elevenlabs/voice-clone-v4`, motor `eleven_v4`). Clona
 * la voz de la muestra EN CADA LLAMADA, en la cuenta de Wiro: no crea ni guarda voces en la nuestra de
 * ElevenLabs. ~0,005 $ por frase. Desde el 01-01-2027: XTTS-v2 (`wiro/voice-clone`) sonaba lento, arrastrado
 * y con acento inglés con muestras rápidas (Brooks decía «Callahán» aun escrito «Cálajan»); el usuario lo
 * descartó del todo. MOSS-TTS y Fish S2 Pro se habían descartado antes (cambiaban de voz, decían «Iron»).
 * El idioma lo detecta del texto; admite etiquetas de actuación de v4 ([shouting], [whispering]…).
 */
export const VOICE_CLONE_TTS_ROUTER_MODEL = "elevenlabs/voice-clone-v4";
/** Se guarda en `AudioAsset.engine`: una voz con otro motor (o sin él = XTTS) se rehace al montar. */
export const VOICE_CLONE_ENGINE = VOICE_CLONE_TTS_ROUTER_MODEL;

/** Código de idioma de XTTS-v2 desde el BCP-47 de la serie (es-ES → es); inglés si no lo admite. */
export function xttsLanguage(code?: string | null): string {
  const base = (code ?? "").toLowerCase().split(/[-_]/)[0];
  if (base === "zh") return "zh-cn";
  const ok = ["en", "es", "fr", "de", "it", "pt", "pl", "tr", "ru", "nl", "cs", "ar", "ja", "hu", "ko", "hi"];
  return ok.includes(base) ? base : "en";
}

export class VulcanoAudioProvider implements AudioProvider {
  name = "vulcano";

  capabilities(): ProviderCapabilities {
    return {
      provider: "vulcano",
      display_name: "Vulcano (Audio)",
      models: [
        {
          model: "elevenlabs",
          display_name: "ElevenLabs TTS",
          resolutions: [],
          ratios: [],
          durations: { min: 1, max: 300 },
          generation_modes: ["t2v"],
        },
        {
          model: "music_v2_5",
          display_name: "ElevenLabs Music",
          resolutions: [],
          ratios: [],
          durations: { min: 3, max: 600 },
          generation_modes: ["t2v"],
        },
        {
          model: "sound_effects",
          display_name: "ElevenLabs Sound Effects",
          resolutions: [],
          ratios: [],
          durations: { min: 0.5, max: 30 },
          generation_modes: ["t2v"],
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const provider = job.provider ?? "elevenlabs";
    const model = job.model ?? "elevenlabs";
    let route: string;
    let body: Record<string, unknown>;

    // Decide la ruta y construye el cuerpo según el modelo.
    if (model === "music_v2_5") {
      route = "model/TextToMusic";
      body = {
        config: { provider: "elevenlabs", model: "music_v2_5" },
        // La música es SIEMPRE asíncrona en Vulcano: sin esto no devolvía async_job_struct (21-12-2026).
        asynchronous_method: true,
        // El plan de composición no se combina con prompt ni duración (la duración es la suma de sus secciones).
        ...(typeof job.composition_plan === "string"
          ? { composition_plan: job.composition_plan }
          : { prompt: job.prompt, ...(typeof job.duration_seconds === "number" ? { duration_seconds: job.duration_seconds } : {}) }),
        ...(typeof job.reference_id === "string" ? { reference_id: job.reference_id } : {}),
      };
    } else if (model === "sound_effects") {
      route = "model/TextToAudio";
      body = {
        config: { provider: "elevenlabs", model: "sound_effects" },
        prompt: job.prompt,
        ...(typeof job.duration_seconds === "number" ? { duration_seconds: job.duration_seconds } : {}),
        ...(typeof job.prompt_influence === "number" ? { prompt_influence: job.prompt_influence } : {}),
        ...(typeof job.loop === "boolean" ? { loop: job.loop } : {}),
      };
    } else if (model === VOICE_CLONE_TTS_MODEL) {
      // Narración con la voz CONFIRMADA del personaje: ElevenLabs Voice Clone v4 (Wiro) clona la voz de la
      // muestra en cada llamada, sin crear ni guardar voces. Va por la ruta TextToVideo A PROPÓSITO: la de
      // TextToSpeech de Wiro decodifica como base64 la URL del audio y guarda basura (probado el
      // 22-12-2026); la de vídeo copia bien la URL (un MP3) a su CDN. Asíncrona, como el vídeo.
      const ref = job.reference_audio_urls?.[0];
      if (!ref) throw new Error("Narración con voz clonada sin muestra de referencia (reference_audio_urls)");
      route = "model/TextToVideo";
      body = {
        config: { provider: "wiroai", model: "wiroai_dynamic" },
        asynchronous_method: true,
        router_model: VOICE_CLONE_TTS_ROUTER_MODEL,
        model: VOICE_CLONE_TTS_ROUTER_MODEL,
        prompt: job.prompt,
        // `reference_audios` (Vulcano lo pasa a `inputAudio` de Wiro). NO `audio`: por HTTP no se traduce,
        // el modelo se queda sin muestra y Wiro falla con pexit=1 (el MCP sí lo traduce; probado el 22-12-2026).
        reference_audios: [ref],
        // `model` aquí es el parámetro PROPIO de Wiro (motor de ElevenLabs), no el router (probado el 01-01-2027).
        extra_params: { model: "eleven_v4", outputFormat: "mp3_44100_128" },
      };
    } else if (model === "grok_tts" || provider === "grok") {
      // TTS de Grok (xAI): config.provider="grok", config.model="grok_tts"
      route = "model/TextToSpeech";
      body = {
        config: { provider: "grok", model: "grok_tts" },
        prompt: job.prompt,
        ...(job.voiceId ? { id: job.voiceId } : {}),
        ...(job.language_code ? { language_code: job.language_code } : {}),
      };
    } else {
      // TTS de ElevenLabs
      route = "model/TextToSpeech";
      body = buildTtsBody(job);
    }

    const result = await callVulcano(route, body);

    // Música y voz clonada son ASÍNCRONAS; el resto de TTS y los efectos, SÍNCRONOS.
    if (model === "music_v2_5" || model === VOICE_CLONE_TTS_MODEL) {
      const asyncId = result.async_job_struct?.id;
      if (asyncId) return { extId: String(asyncId), cost: result.usage?.total_cost };
      // Por si Vulcano devolviera el audio directamente: se trata como síncrono.
      const direct = resultUrlFromContent(result.content);
      if (direct) {
        const c = typeof result.usage?.total_cost === "number" ? result.usage.total_cost : undefined;
        return { extId: `sync:${c ?? ""}:${direct}`, cost: c };
      }
      throw new Error(`Vulcano no devolvió async_job_struct.id ni audio para ${model === "music_v2_5" ? "la música" : "la narración"} (claves:${Object.keys(result ?? {}).join(", ")})`);
    }

    // TTS y efectos: síncronos.
    const url = result.content;
    if (typeof url !== "string" || !url.startsWith("http")) {
      throw new Error("Vulcano no devolvió la URL del audio");
    }
    const cost = typeof result.usage?.total_cost === "number" ? result.usage.total_cost : undefined;
    // El coste real (si llegó) viaja codificado en el extId: `poll()` nunca vuelve a llamar a Vulcano
    // para un job síncrono, así que es la única forma de que `cost_real_usd` se guarde con el valor real.
    return { extId: `sync:${cost ?? ""}:${url}`, cost };
  }

  async poll(extId: string): Promise<PollResult> {
    if (extId.startsWith("sync:")) {
      const rest = extId.slice("sync:".length);
      const sep = rest.indexOf(":");
      const costStr = sep >= 0 ? rest.slice(0, sep) : "";
      const url = sep >= 0 ? rest.slice(sep + 1) : rest;
      const cost = costStr !== "" && Number.isFinite(Number(costStr)) ? Number(costStr) : undefined;
      return { status: "done", url, cost };
    }
    const result = await callVulcano("tool/get_async_response", {
      result: { async_job_struct: { id: vulcanoAsyncId(extId) } },
    });
    // Mismo intérprete que vídeo/imagen: reconoce también `content.audios[{media}]` de Eleven Music
    // (antes solo una URL en texto y la música se quedaba en «running» para siempre, 21-12-2026).
    return pollResultFromVulcano(result);
  }
}

/**
 * Cuerpo HTTP de `model/VoiceDesign` (ElevenLabs Voice Design vía Vulcano, ver `design_character_voice`
 * en `director/tool-groups/voice.ts`): crea la voz DESDE la descripción (`prompt`, en inglés) y
 * devuelve 3 previews a partir de `text` (la muestra en personaje) — nunca se guarda en ElevenLabs
 * (la cuenta de empresa tiene slots limitados), así que NUNCA lleva `name` ni `generated_voice_id`
 * (eso sería la segunda llamada que fija la voz, que aquí no se hace jamás). Pura (sin red) para
 * `scripts/r2v-tests/voice.test.ts`.
 */
export function buildVoiceDesignBody(opts: { prompt: string; text: string }): Record<string, unknown> {
  return {
    config: { provider: "elevenlabs", model: "elevenlabs" },
    prompt: opts.prompt,
    text: opts.text,
  };
}

export interface VoiceDesignResponse {
  content?: {
    text?: string;
    previews?: { generated_voice_id?: string; audio_url?: string; duration_secs?: number }[];
  };
  usage?: { total_cost?: number };
  execution_id?: string;
}

/**
 * Llama a `model/VoiceDesign`: SÍNCRONA (confirmado en real, ~6s), devuelve 3 previews con URL
 * temporal (firmada, caduca) y duración. Vulcano reporta coste 0 para esta llamada.
 */
export async function designVoice(opts: { prompt: string; text: string }): Promise<VoiceDesignResponse> {
  const body = buildVoiceDesignBody(opts);
  const result = await callVulcano("model/VoiceDesign", body);
  return result as unknown as VoiceDesignResponse;
}

/**
 * Respuesta cruda de Vulcano `model/getVoices`: un objeto con claves numéricas en string ("0", "1", …),
 * cada una con la ficha de una voz.
 */
export interface VulcanoVoiceEntry {
  id: string;
  name: string;
  language: string;
  gender: string;
  engines: string[];
  type: string;
}

export interface VulcanoVoiceNormalized {
  id: string;
  name: string;
  language: string;
  gender: string;
}

/**
 * Lista las voces de un proveedor (hoy solo `"grok"`, TTS de xAI) desde Vulcano, normalizada: array de
 * `{id, name, language, gender}`. Gratis, sin generación real. `gender` vuelve VACÍO en la respuesta de
 * Vulcano (confirmado el 15-12-2026): el merge con nuestro análisis estático (`voices-xai.ts`) se hace
 * en `voices-xai-live.ts`, NO aquí. Timeout corto (5 s): si falla, el merge cae al catálogo estático.
 */
export async function listVulcanoVoices(provider: "grok"): Promise<VulcanoVoiceNormalized[]> {
  const body = { config: { provider, model: "grok_tts" } };
  const result = await callVulcano("model/getVoices", body);

  // La respuesta es un objeto con claves numéricas ("0", "1", …), no un array directo.
  const entries = result as unknown as Record<string, VulcanoVoiceEntry>;
  const voices: VulcanoVoiceNormalized[] = [];
  for (const key of Object.keys(entries)) {
    const v = entries[key];
    if (v && typeof v === "object" && v.id) {
      voices.push({ id: v.id, name: v.name, language: v.language || "multilingual", gender: v.gender || "" });
    }
  }
  return voices;
}
