/**
 * Adapter directo a la API de Wiro (api.wiro.ai), transporte `wiro_direct` del registro R2V
 * (`src/lib/r2v/registry.ts`, entrada `seedance_25_wiro_direct`) — Dédalo con clave PROPIA de Wiro,
 * en vez de pasar por el router `wiroai_dynamic` de Vulcano (eso es el otro transporte,
 * `vulcano_wiro`, que sigue usando `VulcanoVideoProvider`).
 *
 * VERIFICADO (ver cabecera de `registry.ts`, entrada `SEEDANCE_25_WIRO_DIRECT`) contra
 * `POST /Tool/Detail` real (llamada de solo lectura, gratuita, hecha con `WIROAI_API_KEY` el
 * 13-12-2026) + wiro.ai/docs: campos `inputImage`/`inputAudio` (tipo `combinefileinput`, URL directa
 * en el mismo campo repetido, SIN envoltorio `extra_params` — eso es solo la abstracción de Vulcano),
 * `resolution`/`ratio`/`duration`/`generateAudio` como campos de TEXTO top-level, multipart/form-data
 * (el modelo tiene parámetros de archivo), respuesta `{result,errors,taskid,socketaccesstoken}`, y
 * sondeo con `POST /Task/Detail {taskid}` → `tasklist[0].{status,pexit,outputs[0].url,totalcost}`.
 * TODO (solo con una llamada de pago real): coste efectivo frente a la estimación por fórmula.
 */
import type { JobPayload, PollResult, ProviderCapabilities, SubmitResult, VideoProvider } from "./types";

/** Ver registry.ts, `SEEDANCE_25_WIRO_DIRECT.endpoint`. */
const WIRO_RUN_ENDPOINT = "https://api.wiro.ai/v1/Run/bytedance/seedance-2-5-reference";
const WIRO_TASK_DETAIL_ENDPOINT = "https://api.wiro.ai/v1/Task/Detail";

export interface WiroHttpRequest {
  url: string;
  method: "POST";
  /** Solo NOMBRES de cabecera, nunca valores (incluye la opcional `x-signature`, sin implementar aquí). */
  headerNames: string[];
  /**
   * Campos multipart/form-data. Un array significa el mismo nombre de campo REPETIDO una vez por
   * valor (convenio `combinefileinput` de Wiro: "cada URL directamente en `{id}`", sin sufijo `Url`).
   */
  fields: Record<string, string | string[]>;
}

/** URLs de un valor del payload compilado (array genérico del compilador, o un único string). */
function refUrls(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return [];
}

/**
 * Construye la petición `Run` a partir del payload ya compilado. Sin red. `image`/`audio` llegan
 * como array (regla genérica del compilador) y se traducen a `inputImage`/`inputAudio` (nombres
 * reales de Wiro, confirmados en `/Tool/Detail`); `duration`/`ratio`/`generateAudio` quedan TOP-LEVEL
 * (Wiro real no los envuelve en `extra_params`, eso es solo la abstracción de Vulcano).
 */
export function buildWiroRequest(payload: JobPayload): WiroHttpRequest {
  const fields: Record<string, string | string[]> = {};
  if (payload.prompt) fields.prompt = String(payload.prompt);

  // La entrada `seedance_25_wiro_direct` del registro ya compila con los nombres reales
  // (`inputImage`/`inputAudio`); la de Vulcano usa `image`/`audio`. Se aceptan ambos.
  const images = refUrls(payload["inputImage"] ?? payload["image"]);
  if (images.length > 0) fields.inputImage = images.length === 1 ? images[0] : images;
  const audios = refUrls(payload["inputAudio"] ?? payload["audio"]);
  if (audios.length > 0) fields.inputAudio = audios.length === 1 ? audios[0] : audios;

  // `extra_params` (abstracción de Vulcano, puesta ahí por `compileShot` vía `model.defaults`) tiene
  // prioridad sobre las claves comunes, igual que en el router de Vulcano.
  const existingExtra = (payload["extra_params"] as Record<string, unknown> | undefined) ?? {};
  const generateAudio = existingExtra["generateAudio"] ?? payload["generateAudio"];
  if (generateAudio != null) fields.generateAudio = String(!!generateAudio);
  const ratio = existingExtra["ratio"] ?? payload.aspect_ratio;
  if (ratio) fields.ratio = String(ratio);
  const duration = existingExtra["duration"] ?? payload.duration_seconds;
  if (duration != null) fields.duration = String(duration);
  if (payload.resolution) fields.resolution = String(payload.resolution);

  return { url: WIRO_RUN_ENDPOINT, method: "POST", headerNames: ["x-api-key"], fields };
}

/** Forma de respuesta CONFIRMADA en wiro.ai/docs (Run a Model). */
interface WiroRunResponse {
  taskid?: string;
}
/** Forma de respuesta CONFIRMADA en wiro.ai/docs (Tasks → POST /Task/Detail). */
interface WiroTaskDetailResponse {
  tasklist?: {
    status?: string;
    pexit?: string;
    totalcost?: string;
    debugerror?: string;
    outputs?: { url?: string }[];
  }[];
}

export class WiroDirectVideoProvider implements VideoProvider {
  name = "wiro_direct";

  /** Orientativas: la fuente de verdad real es `R2V_REGISTRY` (registry.ts), no esto. */
  capabilities(): ProviderCapabilities {
    return {
      provider: "wiro_direct",
      display_name: "Wiro (directo)",
      models: [
        {
          model: "bytedance/seedance-2-5-reference",
          display_name: "Seedance 2.5 Reference-to-Video (Wiro directo)",
          resolutions: ["720p", "480p", "1080p"],
          ratios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
          durations: { min: 4, max: 30 },
          generation_modes: ["r2v"],
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    if (!process.env.WIROAI_API_KEY) throw new Error("WIROAI_API_KEY no configurada");
    const { url, fields } = buildWiroRequest(job);
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (Array.isArray(value)) for (const v of value) form.append(key, v);
      else form.append(key, value);
    }
    const res = await fetch(url, { method: "POST", headers: { "x-api-key": process.env.WIROAI_API_KEY }, body: form });
    const text = await res.text();
    if (!res.ok) throw new Error(`Wiro (${res.status}) al crear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as WiroRunResponse;
    if (!data.taskid) throw new Error("Wiro no devolvió taskid");
    return { extId: data.taskid };
  }

  async poll(extId: string): Promise<PollResult> {
    if (!process.env.WIROAI_API_KEY) throw new Error("WIROAI_API_KEY no configurada");
    const res = await fetch(WIRO_TASK_DETAIL_ENDPOINT, {
      method: "POST",
      headers: { "x-api-key": process.env.WIROAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ taskid: extId }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Wiro (${res.status}) al sondear la tarea: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as WiroTaskDetailResponse;
    const task = data.tasklist?.[0];
    if (!task) return { status: "failed", error: "Wiro no devolvió la tarea" };
    if (task.status !== "task_postprocess_end") return { status: "running" };
    const cost = task.totalcost != null ? Number(task.totalcost) : undefined;
    if (task.pexit === "0") {
      const url = task.outputs?.[0]?.url;
      if (url) return { status: "done", url, cost };
      return { status: "failed", error: "Wiro: tarea completada sin outputs", cost };
    }
    return { status: "failed", error: task.debugerror || "Error desconocido (Wiro)", cost };
  }
}
