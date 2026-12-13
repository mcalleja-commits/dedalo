/**
 * Adapter directo a ImageRouter (vía el router `imagerouter_dynamic` de Vulcano en el resto de
 * Dédalo, pero aquí con clave PROPIA de ImageRouter — ver memoria "Proveedores dinámicos Dédalo"),
 * transporte `imagerouter` del registro R2V (`src/lib/r2v/registry.ts`). UNA sola clase sirve a
 * las DOS entradas que usan este transporte (`minimax_h3_imagerouter`, `seedance_25_imagerouter`):
 * el modelo real va en `payload.model` (ya puesto ahí por `compileShot` desde `R2VModelEntry.defaults`),
 * nunca hardcodeado aquí.
 *
 * VERIFICADO (ver cabecera de `registry.ts`, `IMAGEROUTER_NOTES`) contra la spec OpenAPI pública, el
 * catálogo real `GET /v1/models` y `https://docs.imagerouter.io/api-reference/video-generation/
 * index.md` (markdown real, no la SPA): endpoint, auth `Authorization: Bearer`, campos
 * (`model`,`prompt`,`size`,`seconds`,`image`/`image[]`), y que la respuesta es SÍNCRONA —
 * `{created, data:[{url}], latency, cost}`, sin id de job ni endpoint de sondeo (no existe ninguno
 * de los dos). `cost` es el coste REAL en USD de esa llamada. NO confirmado: convenio para asociar
 * cada imagen de `image[]` a una mención del prompt (no hay un `@alias`/`[Image n]` documentado).
 */
import type { JobPayload, PollResult, ProviderCapabilities, SubmitResult, VideoProvider } from "./types";

/** Ver registry.ts: `MINIMAX_H3_IMAGEROUTER.endpoint` / `SEEDANCE_25_IMAGEROUTER.endpoint` (idéntico). */
const IMAGEROUTER_VIDEO_ENDPOINT = "https://api.imagerouter.io/v1/openai/videos/generations";

export interface ImageRouterHttpRequest {
  url: string;
  method: "POST";
  /** Solo NOMBRES de cabecera, nunca valores. */
  headerNames: string[];
  /** JSON cuando hay como mucho 1 imagen (o ninguna); multipart cuando hay 2+ (ver `imageRefs`). */
  contentType: "json" | "multipart";
  body: { model: string; prompt?: string; response_format?: string; size?: string; seconds?: number | "auto"; image?: string };
  /**
   * Solo cuando `contentType === "multipart"`: cada URL va en un campo `image[]` repetido, como
   * TEXTO — la doc real admite una URL directamente en el campo del formulario, no hace falta
   * descargar el archivo.
   */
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
  // "response_format" no tiene valor por defecto si se omite: se fija "url" explícitamente.
  body.response_format = "url";
  const rawDuration = payload["duration"];
  const seconds = payload.duration_seconds ?? (typeof rawDuration === "number" ? rawDuration : undefined);
  body.seconds = seconds ?? "auto";
  // `size` real es "ANCHOxALTO" (confirmado); si no viene en ese formato se deja que el modelo elija.
  if (typeof payload.resolution === "string" && /^\d+x\d+$/i.test(payload.resolution)) {
    body.size = payload.resolution.toLowerCase();
  }

  const refs = imageRefsFrom(payload);
  if (refs.length <= 1) {
    // 0 o 1 referencia: cabe en el cuerpo JSON (`image` admite una URL directamente, confirmado).
    if (refs.length === 1) body.image = refs[0];
    return { url: IMAGEROUTER_VIDEO_ENDPOINT, method: "POST", headerNames: ["Authorization"], contentType: "json", body, imageRefs: [] };
  }
  // 2+ referencias: solo multipart con `image[]` repetido admite varias (hasta 16).
  return { url: IMAGEROUTER_VIDEO_ENDPOINT, method: "POST", headerNames: ["Authorization"], contentType: "multipart", body, imageRefs: refs };
}

/** Forma de respuesta CONFIRMADA en docs.imagerouter.io/api-reference/video-generation: SÍNCRONA. */
interface ImageRouterVideoResponse {
  created?: number;
  data?: { url?: string; b64_json?: string }[];
  latency?: number;
  cost?: number;
}

export class ImageRouterVideoProvider implements VideoProvider {
  name = "imagerouter";

  /** Orientativas: la fuente de verdad real es `R2V_REGISTRY` (registry.ts), no esto. */
  capabilities(): ProviderCapabilities {
    return {
      provider: "imagerouter",
      display_name: "ImageRouter (directo)",
      models: [
        { model: "minimax/h3", display_name: "MiniMax H3 (R2V directo)", resolutions: [], ratios: [], durations: { min: 5, max: 15 }, generation_modes: ["r2v"] },
        { model: "bytedance/seedance-2.5", display_name: "Seedance 2.5 (R2V directo vía ImageRouter)", resolutions: [], ratios: [], durations: { min: 4, max: 30 }, generation_modes: ["r2v"] },
      ],
    };
  }

  /**
   * ImageRouter no tiene cola asíncrona para vídeo: esta llamada YA hace la generación completa y
   * puede tardar lo que tarde el modelo (no hay un paso de sondeo separado). El resultado final
   * (url + coste real) se codifica en `extId` para encajar en el contrato submit→poll del motor de
   * jobs; `poll()` solo lo decodifica, sin red.
   */
  async submit(job: JobPayload): Promise<SubmitResult> {
    if (!process.env.IMAGEROUTER_API_KEY) throw new Error("IMAGEROUTER_API_KEY no configurada");
    const { url, contentType, body, imageRefs } = buildImageRouterRequest(job);
    let res: Response;
    if (contentType === "multipart") {
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) if (value != null) form.append(key, String(value));
      for (const ref of imageRefs) form.append("image[]", ref);
      res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${process.env.IMAGEROUTER_API_KEY}` }, body: form });
    } else {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.IMAGEROUTER_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`ImageRouter (${res.status}) al crear el vídeo: ${text.slice(0, 300)}`);
    const data = JSON.parse(text) as ImageRouterVideoResponse;
    const resultUrl = data.data?.[0]?.url;
    if (!resultUrl) throw new Error("ImageRouter no devolvió una URL de vídeo");
    const extId = JSON.stringify({ url: resultUrl, cost: data.cost });
    return { extId, cost: data.cost };
  }

  /** Sin red: ImageRouter no tiene endpoint de sondeo, `submit()` ya trae el resultado final. */
  async poll(extId: string): Promise<PollResult> {
    try {
      const decoded = JSON.parse(extId) as { url?: string; cost?: number };
      if (decoded.url) return { status: "done", url: decoded.url, cost: decoded.cost };
      return { status: "failed", error: "ImageRouter: resultado sin URL" };
    } catch {
      return { status: "failed", error: "ImageRouter: extId no reconocible (no viene de este adapter)" };
    }
  }
}
