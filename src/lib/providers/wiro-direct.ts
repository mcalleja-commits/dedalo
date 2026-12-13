/**
 * Adapter directo a la API de Wiro (api.wiro.ai), transporte `wiro_direct` del registro R2V
 * (`src/lib/r2v/registry.ts`, entrada `seedance_25_wiro_direct`) — Dédalo con clave PROPIA de Wiro,
 * en vez de pasar por el router `wiroai_dynamic` de Vulcano (eso es el otro transporte,
 * `vulcano_wiro`, que sigue usando `VulcanoVideoProvider`).
 *
 * IMPORTANTE (ver registry.ts): esta entrada queda `verified:false`. Confirmado en wiro.ai/docs:
 * base URL, cabecera `x-api-key`, patrón `POST /Run/{owner}/{model}`. NO confirmado (esquema real en
 * `/Tool/Detail`, que exige clave real — prohibido consultarlo en esta tarea): si `image`/`audio`
 * admiten array o solo un valor; `max:1` de la regla del registro es una inferencia de cómo lo usa
 * Dédalo HOY vía Vulcano (un personaje+voz por clip), no de la documentación pública de Wiro. La
 * ubicación de `duration`/`ratio` dentro de `extra_params` tampoco es pública: sale de la guía
 * interna de Vulcano citada en `registry.ts`.
 */
import type { JobPayload, PollResult, ProviderCapabilities, SubmitResult, VideoProvider } from "./types";

/** Ver registry.ts, `SEEDANCE_25_WIRO_DIRECT.endpoint`. */
const WIRO_RUN_ENDPOINT = "https://api.wiro.ai/v1/Run/bytedance/seedance-2-5-reference";

export interface WiroHttpRequest {
  url: string;
  method: "POST";
  /** Solo NOMBRES de cabecera, nunca valores (incluye la opcional `x-signature`, sin implementar aquí). */
  headerNames: string[];
  body: Record<string, unknown>;
}

/** Primer elemento de un array de referencias del payload compilado (o `undefined` si no hay). */
function firstRef(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

/**
 * Construye la petición `Run` a partir del payload ya compilado. Sin red. `image`/`audio` del
 * payload compilado llegan como array (regla genérica del compilador); aquí se aplana al primer
 * elemento porque la API real de Wiro (según el uso documentado en Vulcano) espera un único valor.
 */
export function buildWiroRequest(payload: JobPayload): WiroHttpRequest {
  const existingExtra = (payload["extra_params"] as Record<string, unknown> | undefined) ?? {};
  const body: Record<string, unknown> = {
    prompt: payload.prompt,
    extra_params: {
      ...existingExtra,
      duration: payload.duration_seconds,
      ratio: payload.aspect_ratio,
    },
  };
  const image = firstRef(payload["image"]);
  if (image) body.image = image;
  const audio = firstRef(payload["audio"]);
  if (audio) body.audio = audio;
  return { url: WIRO_RUN_ENDPOINT, method: "POST", headerNames: ["x-api-key", "Content-Type"], body };
}

/** Forma de respuesta ASUMIDA (no confirmada contra la API real; ver cabecera del fichero). */
interface WiroRunResponse {
  taskId?: string;
  id?: string;
}
interface WiroStatusResponse {
  status?: string;
  result?: { url?: string } | string;
  error?: string;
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
          resolutions: ["720p"],
          ratios: [],
          durations: { min: 1, max: 30 },
          generation_modes: ["r2v"],
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    if (!process.env.WIROAI_API_KEY) throw new Error("WIROAI_API_KEY no configurada");
    const { url, method, body } = buildWiroRequest(job);
    const res = await fetch(url, {
      method,
      headers: { "x-api-key": process.env.WIROAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Wiro (${res.status}) al crear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as WiroRunResponse;
    const extId = data.taskId ?? data.id;
    if (!extId) throw new Error("Wiro no devolvió id de tarea");
    return { extId };
  }

  async poll(extId: string): Promise<PollResult> {
    if (!process.env.WIROAI_API_KEY) throw new Error("WIROAI_API_KEY no configurada");
    // Sondeo NO confirmado contra la API real (ver cabecera del fichero): se asume un endpoint de
    // detalle de tarea por id, patrón habitual de Wiro para sus ejecuciones asíncronas.
    const res = await fetch(`https://api.wiro.ai/v1/Task/Detail/${extId}`, {
      headers: { "x-api-key": process.env.WIROAI_API_KEY },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Wiro (${res.status}) al sondear la tarea: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as WiroStatusResponse;
    if (data.error) return { status: "failed", error: data.error };
    const resultUrl = typeof data.result === "string" ? data.result : data.result?.url;
    if (data.status === "completed" && resultUrl) return { status: "done", url: resultUrl };
    if (data.status === "failed") return { status: "failed", error: "Error desconocido (Wiro)" };
    return { status: "running" };
  }
}
