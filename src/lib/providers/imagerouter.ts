/**
 * Adapter directo a ImageRouter (vía el router `imagerouter_dynamic` de Vulcano en el resto de
 * Dédalo, pero aquí con clave PROPIA de ImageRouter — ver memoria "Proveedores dinámicos Dédalo"),
 * transporte `imagerouter` del registro R2V (`src/lib/r2v/registry.ts`). UNA sola clase sirve a
 * las DOS entradas que usan este transporte (`minimax_h3_imagerouter`, `seedance_25_imagerouter`):
 * el modelo real va en `payload.model` (ya puesto ahí por `compileShot` desde `R2VModelEntry.defaults`),
 * nunca hardcodeado aquí.
 *
 * IMPORTANTE (ver registry.ts, `IMAGEROUTER_NOTES`): las DOS entradas de este transporte quedan
 * `verified:false`. Confirmado contra la spec OpenAPI pública: endpoint, y que el cuerpo JSON admite
 * `{prompt, model, response_format, quality, size, seconds}`. NO confirmado: las imágenes de
 * referencia van por `multipart/form-data` (`image`/`image[]`), NO en el cuerpo JSON — por eso
 * `buildImageRouterRequest` las devuelve APARTE, en `imageRefs`, en vez de meterlas en `body`; sin
 * convenio de etiquetas documentado para asociarlas a menciones del prompt, sin formato confirmado
 * de `size`, y sin esquema de auth confirmado (se asume `Authorization: Bearer`, sin probar). NO usar
 * en producción sin verificarlo contra la API real primero.
 */
import type { JobPayload, PollResult, ProviderCapabilities, SubmitResult, VideoProvider } from "./types";

/** Ver registry.ts: `MINIMAX_H3_IMAGEROUTER.endpoint` / `SEEDANCE_25_IMAGEROUTER.endpoint` (idéntico). */
const IMAGEROUTER_VIDEO_ENDPOINT = "https://api.imagerouter.io/v1/openai/videos/generations";

export interface ImageRouterHttpRequest {
  url: string;
  method: "POST";
  /** Solo NOMBRES de cabecera, nunca valores. */
  headerNames: string[];
  /** Campos confirmados por la spec OpenAPI pública. */
  body: { model: string; prompt?: string; response_format?: string; quality?: string; size?: string; seconds?: number | "auto" };
  /** Referencias de imagen: van aparte porque la API real las espera por multipart, no en `body`. */
  imageRefs: string[];
}

/** Lee `payload["image[]"]` (así lo deja `compileShot` para este transporte, ver registry.ts). */
function imageRefsFrom(payload: JobPayload): string[] {
  const raw = payload["image[]"];
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

/** Construye la petición de creación del vídeo a partir del payload ya compilado. Sin red. */
export function buildImageRouterRequest(payload: JobPayload): ImageRouterHttpRequest {
  const model = typeof payload.model === "string" ? payload.model : "";
  const body: ImageRouterHttpRequest["body"] = { model };
  if (payload.prompt) body.prompt = payload.prompt;
  // "response_format" no tiene valor por defecto documentado: se asume "url" (convención habitual
  // de APIs tipo OpenAI), sin confirmar.
  body.response_format = "url";
  const rawDuration = payload["duration"];
  const seconds = payload.duration_seconds ?? (typeof rawDuration === "number" ? rawDuration : undefined);
  body.seconds = seconds ?? "auto";
  // `size` es texto libre sin formato documentado (ver registry.ts); solo se manda si ya viene en
  // forma ANCHOxALTO, si no se deja que el modelo elija ("auto" vía `seconds`/sin `size`).
  if (typeof payload.resolution === "string" && /^\d+x\d+$/i.test(payload.resolution)) {
    body.size = payload.resolution.toLowerCase();
  }
  return {
    url: IMAGEROUTER_VIDEO_ENDPOINT,
    method: "POST",
    headerNames: ["Authorization"],
    body,
    imageRefs: imageRefsFrom(payload),
  };
}

/** Forma de respuesta ASUMIDA (no confirmada contra la API real; ver cabecera del fichero). */
interface ImageRouterCreateResponse {
  id?: string;
}
interface ImageRouterStatusResponse {
  status?: string;
  url?: string;
  video_url?: string;
  error?: { message?: string } | string;
}

export class ImageRouterVideoProvider implements VideoProvider {
  name = "imagerouter";

  /** Orientativas: la fuente de verdad real es `R2V_REGISTRY` (registry.ts), no esto. */
  capabilities(): ProviderCapabilities {
    return {
      provider: "imagerouter",
      display_name: "ImageRouter (directo)",
      models: [
        { model: "minimax/h3", display_name: "MiniMax H3 (R2V directo)", resolutions: [], ratios: [], durations: { min: 1, max: 60 }, generation_modes: ["r2v"] },
        { model: "bytedance/seedance-2.5", display_name: "Seedance 2.5 (R2V directo vía ImageRouter)", resolutions: [], ratios: [], durations: { min: 1, max: 60 }, generation_modes: ["r2v"] },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    if (!process.env.IMAGEROUTER_API_KEY) throw new Error("IMAGEROUTER_API_KEY no configurada");
    const { url, method, body, imageRefs } = buildImageRouterRequest(job);
    // NO confirmado (ver cabecera del fichero): las referencias de imagen deberían ir por
    // multipart/form-data (`image`/`image[]`), no en el JSON. Aquí se arma el FormData descargando
    // cada URL de referencia; sin verificar contra la API real.
    let res: Response;
    if (imageRefs.length > 0) {
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) if (value != null) form.append(key, String(value));
      for (const ref of imageRefs) {
        const refRes = await fetch(ref);
        form.append(imageRefs.length === 1 ? "image" : "image[]", await refRes.blob());
      }
      res = await fetch(url, { method, headers: { Authorization: `Bearer ${process.env.IMAGEROUTER_API_KEY}` }, body: form });
    } else {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${process.env.IMAGEROUTER_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`ImageRouter (${res.status}) al crear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as ImageRouterCreateResponse;
    if (!data.id) throw new Error("ImageRouter no devolvió id de vídeo");
    return { extId: data.id };
  }

  async poll(extId: string): Promise<PollResult> {
    if (!process.env.IMAGEROUTER_API_KEY) throw new Error("IMAGEROUTER_API_KEY no configurada");
    // Sondeo NO confirmado contra la API real: se asume GET por id (convención OpenAI-like, dado
    // que el endpoint de creación imita `/v1/openai/videos/generations`).
    const res = await fetch(`${IMAGEROUTER_VIDEO_ENDPOINT}/${extId}`, {
      headers: { Authorization: `Bearer ${process.env.IMAGEROUTER_API_KEY}` },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`ImageRouter (${res.status}) al sondear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as ImageRouterStatusResponse;
    if (data.error) {
      const msg = typeof data.error === "string" ? data.error : data.error.message;
      return { status: "failed", error: msg ?? "Error desconocido (ImageRouter)" };
    }
    const resultUrl = data.url ?? data.video_url;
    if (data.status === "completed" && resultUrl) return { status: "done", url: resultUrl };
    if (data.status === "failed") return { status: "failed", error: "Error desconocido (ImageRouter)" };
    return { status: "running" };
  }
}
