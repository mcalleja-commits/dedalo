/**
 * Adapter directo a la API de xAI (Grok Imagine Video 1.5), transporte `xai_direct` del registro
 * R2V (`src/lib/r2v/registry.ts`, entrada `grok_imagine_video_15_xai_direct`). El payload que llega
 * a `submit`/`poll` ya viene COMPILADO por `compileShot` (prompt, `reference_images`,
 * `reference_audios`, `model`, `resolution`, `aspect_ratio`, `duration_seconds`): este adapter solo
 * lo traduce a la petición HTTP real, nunca decide referencias ni construye el prompt.
 *
 * `buildXaiRequest` es una función PURA (sin `fetch`, sin red) para poder testearla sin tocar xAI de
 * verdad (ver `scripts/r2v-tests/adapters.test.ts`); `submit`/`poll` hacen la llamada real con
 * `XAI_API_KEY`. Endpoint y convenio de campos verificados en `registry.ts` (fuentes públicas de
 * xAI); el endpoint de SONDEO (`poll`) no está documentado ahí — se asume por convención REST
 * (`GET {endpoint}/{id}`), sin confirmar contra la API real (prohibido probarlo en esta tarea).
 */
import type { JobPayload, PollResult, ProviderCapabilities, SubmitResult, VideoProvider } from "./types";

/** Ver `registry.ts`, `GROK_IMAGINE_15_XAI.endpoint`. */
const XAI_VIDEO_ENDPOINT = "https://api.x.ai/v1/videos/generations";

export interface XaiHttpRequest {
  url: string;
  method: "POST";
  /** Solo los NOMBRES de cabecera, nunca valores (no hay claves aquí). */
  headerNames: string[];
  body: Record<string, unknown>;
}

/** Construye la petición de creación del vídeo a partir del payload ya compilado. Sin red. */
export function buildXaiRequest(payload: JobPayload): XaiHttpRequest {
  const body: Record<string, unknown> = {
    model: payload.model ?? "grok-imagine-video-1.5",
    prompt: payload.prompt,
  };
  if (payload.reference_images) body.reference_images = payload.reference_images;
  if (payload.reference_audios) body.reference_audios = payload.reference_audios;
  if (payload.resolution) body.resolution = payload.resolution;
  if (payload.aspect_ratio) body.aspect_ratio = payload.aspect_ratio;
  const rawDuration = payload["duration"];
  const duration = payload.duration_seconds ?? (typeof rawDuration === "number" ? rawDuration : undefined);
  if (duration != null) body.duration_seconds = duration;
  return { url: XAI_VIDEO_ENDPOINT, method: "POST", headerNames: ["Authorization", "Content-Type"], body };
}

/** Forma de respuesta ASUMIDA (no confirmada contra la API real; ver cabecera del fichero). */
interface XaiCreateResponse {
  id?: string;
}
interface XaiStatusResponse {
  status?: string;
  url?: string;
  video_url?: string;
  error?: { message?: string } | string;
}

export class XaiDirectVideoProvider implements VideoProvider {
  name = "xai_direct";

  /**
   * Capacidades orientativas únicamente para cumplir la interfaz `VideoProvider`: la fuente de
   * verdad real de resoluciones/duraciones/precio es `R2V_REGISTRY` (registry.ts), que ya gobierna
   * la selección de modelo antes de llegar aquí.
   */
  capabilities(): ProviderCapabilities {
    return {
      provider: "xai_direct",
      display_name: "xAI Grok (directo)",
      models: [
        {
          model: "grok-imagine-video-1.5",
          display_name: "Grok Imagine Video 1.5 (R2V directo)",
          resolutions: [],
          ratios: [],
          durations: { min: 1, max: 15 },
          generation_modes: ["r2v"],
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    if (!process.env.XAI_API_KEY) throw new Error("XAI_API_KEY no configurada");
    const { url, method, body } = buildXaiRequest(job);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`xAI (${res.status}) al crear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as XaiCreateResponse;
    if (!data.id) throw new Error("xAI no devolvió id de vídeo");
    return { extId: data.id };
  }

  async poll(extId: string): Promise<PollResult> {
    if (!process.env.XAI_API_KEY) throw new Error("XAI_API_KEY no configurada");
    // Sondeo NO confirmado contra la API real (ver cabecera del fichero): se asume GET por id.
    const res = await fetch(`${XAI_VIDEO_ENDPOINT}/${extId}`, {
      headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}` },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`xAI (${res.status}) al sondear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as XaiStatusResponse;
    if (data.error) {
      const msg = typeof data.error === "string" ? data.error : data.error.message;
      return { status: "failed", error: msg ?? "Error desconocido (xAI)" };
    }
    const resultUrl = data.url ?? data.video_url;
    if (data.status === "completed" && resultUrl) return { status: "done", url: resultUrl };
    if (data.status === "failed") return { status: "failed", error: "Error desconocido (xAI)" };
    return { status: "running" };
  }
}
