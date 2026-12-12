/**
 * BuzzyProvider: mapea submit→generate_*, poll→get_task.
 * Integración vía cliente MCP oficial con OAuth real (@modelcontextprotocol/sdk).
 */

import { Client } from "@modelcontextprotocol/sdk/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp";
import { BuzzyOAuthProvider } from "./buzzy-oauth";
import { getRepo } from "@/lib/repo";
import type { VideoProvider, ImageProvider, AudioProvider, SubmitResult, PollResult, JobPayload, ProviderCapabilities, ModelCapabilities } from "./types";

const BUZZY_MCP_URL = process.env.BUZZY_MCP_URL ?? "https://mcp.buzzy.now/mcp";

// Singleton: cliente MCP reutilizable a nivel de módulo
let cachedClient: Client | null = null;
let cachedProjectId: string | null = null;
let cachedCapabilities: ProviderCapabilities | null = null;

/** Verifica si Buzzy está conectado (OAuth completo). */
export async function isBuzzyConnected(): Promise<boolean> {
  const repo = getRepo();
  const auth = await repo.getProviderAuth("buzzy");
  return Boolean(auth?.tokens);
}

/** Obtiene (o crea) el cliente MCP conectado a Buzzy con OAuth. */
async function getBuzzyClient(): Promise<Client> {
  const connected = await isBuzzyConnected();
  if (!connected) {
    throw new Error("BuzzyProvider: no conectado. Autoriza la conexión en /api/providers/buzzy/auth");
  }

  if (cachedClient) {
    return cachedClient;
  }

  // Crea el cliente MCP con transporte HTTP + OAuth
  const authProvider = new BuzzyOAuthProvider();
  const transport = new StreamableHTTPClientTransport(new URL(BUZZY_MCP_URL), {
    authProvider, // Auto-refresh de tokens
  });

  const client = new Client(
    { name: "dedalo-buzzy-client", version: "1.0.0" },
    { capabilities: {} }
  );

  await client.connect(transport);
  cachedClient = client;

  return client;
}

/** Llama a un tool de Buzzy por nombre. */
async function callBuzzyTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  const client = await getBuzzyClient();
  const result = await client.callTool({ name: toolName, arguments: args });

  // El resultado viene en result.content, que es un array de items (texto, etc.)
  // Buzzy devuelve un objeto JSON en el primer item text
  if (result.content && Array.isArray(result.content) && result.content.length > 0) {
    const firstItem = result.content[0];
    if (firstItem && typeof firstItem === "object" && "text" in firstItem && typeof firstItem.text === "string") {
      return JSON.parse(firstItem.text);
    }
  }

  throw new Error(`BuzzyProvider: respuesta inesperada de ${toolName}`);
}

/** Obtiene el project_id de Buzzy (perezosamente, cacheado). */
async function ensureProjectId(): Promise<string> {
  if (cachedProjectId) return cachedProjectId;

  // TODO: proyecto Buzzy por serie de Dedalo (hoy un proyecto global basta para el MVP)
  const projectIdFromEnv = process.env.BUZZY_PROJECT_ID;
  if (projectIdFromEnv) {
    cachedProjectId = projectIdFromEnv;
    return projectIdFromEnv;
  }

  // Si no hay en env, crea un proyecto por defecto
  const result = (await callBuzzyTool("create_project", {
    name: "Dedalo Default Project",
  })) as { project_id: string };

  cachedProjectId = result.project_id;
  return cachedProjectId;
}

/**
 * Obtiene las capacidades de Buzzy llamando a list_model y normalizando a ProviderCapabilities.
 * Se cachea en memoria a nivel de módulo.
 */
async function getCapabilities(): Promise<ProviderCapabilities> {
  if (cachedCapabilities) return cachedCapabilities;

  // Forma REAL de list_model de Buzzy: id/name + restricciones. No trae generation_modes ni precio.
  const result = (await callBuzzyTool("list_model", {})) as {
    models: Array<{
      id?: string;
      name?: string;
      resolutions?: string[];
      aspect_ratios?: string[];
      durations?: number[];
      min_duration?: number;
      max_duration?: number;
      first_last_frame?: boolean;
      max_images?: number;
      max_audios?: number;
      output_modalities?: string[];
    }>;
  };

  // Deriva los modos soportados a partir de las capacidades declaradas por Buzzy.
  const deriveModes = (m: { max_images?: number; first_last_frame?: boolean }): ("t2v" | "i2v" | "r2v" | "first_last")[] => {
    const modes: ("t2v" | "i2v" | "r2v" | "first_last")[] = ["t2v"]; // texto siempre
    const maxImgs = m.max_images ?? 0;
    if (maxImgs >= 1) modes.push("i2v");
    if (maxImgs >= 2) modes.push("r2v"); // Omni Reference
    if (m.first_last_frame) modes.push("first_last");
    return modes;
  };

  const models: ModelCapabilities[] = (result.models ?? [])
    // El proveedor de vídeo solo lista modelos que producen vídeo.
    .filter((m) => (m.output_modalities ?? []).includes("video"))
    .map((m) => ({
      model: m.id ?? m.name ?? "unknown",
      display_name: m.name ?? m.id ?? "modelo",
      resolutions: m.resolutions ?? [],
      ratios: m.aspect_ratios ?? [],
      durations: {
        min: m.min_duration ?? m.durations?.[0] ?? 2,
        max: m.max_duration ?? (m.durations?.length ? m.durations[m.durations.length - 1] : 30),
      },
      generation_modes: deriveModes(m),
      cost_per_second: undefined, // Buzzy factura por créditos; no expone precio por API
      supports_audio: (m.max_audios ?? 0) > 0,
      max_reference_images: m.max_images ?? 0,
    }));

  cachedCapabilities = {
    provider: "buzzy",
    display_name: "Buzzy",
    models,
  };

  return cachedCapabilities;
}

/**
 * Obtiene (sincrónicamente) un snapshot de las capacidades.
 * Si aún no se ha cargado, devuelve un placeholder razonable y dispara la carga en segundo plano.
 */
function getCapabilitiesSync(): ProviderCapabilities {
  if (cachedCapabilities) return cachedCapabilities;

  // Dispara la carga en segundo plano
  void getCapabilities();

  // Devuelve un placeholder por defecto hasta que se cargue
  return {
    provider: "buzzy",
    display_name: "Buzzy",
    models: [
      {
        model: "wan3.0-video",
        display_name: "Wan 3.0",
        resolutions: ["480p", "720p", "1080p"],
        ratios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
        durations: { min: 2, max: 30 },
        generation_modes: ["t2v", "i2v", "r2v", "first_last"],
        cost_per_second: undefined,
        supports_audio: true,
        max_reference_images: 10,
      },
    ],
  };
}

export class BuzzyVideoProvider implements VideoProvider {
  name = "buzzy";

  capabilities(): ProviderCapabilities {
    return getCapabilitiesSync();
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const projectId = await ensureProjectId();
    const caps = await getCapabilities();

    // Busca el modelo en las capacidades para copiar resolution/aspect_ratio/duration si no vienen en job
    const modelCaps = caps.models.find((m) => m.model === (job.model ?? caps.models[0]?.model));
    if (!modelCaps) {
      throw new Error(`BuzzyVideoProvider: modelo ${job.model} no encontrado en capacidades`);
    }

    // resolution, aspect_ratio y duration son OBLIGATORIAS según instrucciones de Buzzy
    const resolution = job.resolution ?? modelCaps.resolutions[0];
    const aspectRatio = job.aspect_ratio ?? modelCaps.ratios[0];
    const duration = job.duration_seconds ?? modelCaps.durations.min;

    const params: Record<string, unknown> = {
      project_id: projectId,
      prompt: job.prompt,
      model: job.model ?? modelCaps.model,
      resolution,
      aspect_ratio: aspectRatio,
      duration,
    };

    // Mapeo de generation_mode
    if (job.generation_mode === "i2v" && job.frame_image_url) {
      params.frame_image_url = job.frame_image_url;
    } else if (job.generation_mode === "r2v") {
      if (job.reference_image_urls) params.reference_image_urls = job.reference_image_urls;
      if (job.reference_audio_urls) params.reference_audio_urls = job.reference_audio_urls;
    } else if (job.generation_mode === "first_last") {
      if (job.frame_image_url) params.frame_image_url = job.frame_image_url;
      if (job.last_frame_url) params.last_frame_url = job.last_frame_url;
    }
    // t2v: solo prompt, ya está en params

    const result = (await callBuzzyTool("generate_video", params)) as { task_id: string };
    return { extId: result.task_id };
  }

  async poll(extId: string): Promise<PollResult> {
    const task = (await callBuzzyTool("get_task", { task_id: extId })) as {
      state: string;
      result?: { url?: string };
      error?: string;
    };

    if (task.state === "TASK_STATE_SUCCEEDED") {
      // La URL del vídeo está en result.url (media_type video)
      return { status: "done", url: task.result?.url, cost: 0 };
    } else if (task.state === "TASK_STATE_FAILED") {
      return { status: "failed", error: task.error ?? "Error desconocido (Buzzy)" };
    }

    return { status: "running" };
  }
}

export class BuzzyImageProvider implements ImageProvider {
  name = "buzzy";

  capabilities(): ProviderCapabilities {
    return getCapabilitiesSync();
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const projectId = await ensureProjectId();
    const caps = await getCapabilities();

    const modelCaps = caps.models.find((m) => m.model === (job.model ?? caps.models[0]?.model));
    if (!modelCaps) {
      throw new Error(`BuzzyImageProvider: modelo ${job.model} no encontrado en capacidades`);
    }

    // resolution, aspect_ratio y duration son OBLIGATORIAS según instrucciones de Buzzy
    const resolution = job.resolution ?? modelCaps.resolutions[0];
    const aspectRatio = job.aspect_ratio ?? modelCaps.ratios[0];
    const duration = job.duration_seconds ?? 0;

    const params: Record<string, unknown> = {
      project_id: projectId,
      prompt: job.prompt,
      model: job.model ?? modelCaps.model,
      resolution,
      aspect_ratio: aspectRatio,
      duration,
    };

    const result = (await callBuzzyTool("generate_image", params)) as { task_id: string };
    return { extId: result.task_id };
  }

  async poll(extId: string): Promise<PollResult> {
    const task = (await callBuzzyTool("get_task", { task_id: extId })) as {
      state: string;
      result?: { url?: string };
      error?: string;
    };

    if (task.state === "TASK_STATE_SUCCEEDED") {
      return { status: "done", url: task.result?.url, cost: 0.075 };
    } else if (task.state === "TASK_STATE_FAILED") {
      return { status: "failed", error: task.error ?? "Error desconocido (Buzzy)" };
    }

    return { status: "running" };
  }
}

export class BuzzyAudioProvider implements AudioProvider {
  name = "buzzy";

  capabilities(): ProviderCapabilities {
    return getCapabilitiesSync();
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const projectId = await ensureProjectId();
    const caps = await getCapabilities();

    const modelCaps = caps.models.find((m) => m.model === (job.model ?? caps.models[0]?.model));
    if (!modelCaps) {
      throw new Error(`BuzzyAudioProvider: modelo ${job.model} no encontrado en capacidades`);
    }

    // mode, duration y provider son obligatorios según instrucciones de Buzzy
    const mode = "text_to_speech";
    const duration = job.duration_seconds ?? modelCaps.durations.min;
    const provider = "buzzy"; // o el provider del modelo

    const params: Record<string, unknown> = {
      project_id: projectId,
      prompt: job.prompt,
      mode,
      duration,
      provider,
    };

    // Si hay voiceId, se incluye (requiere list_voices previo)
    if (job.voiceId) {
      params.voiceId = job.voiceId;
    }

    const result = (await callBuzzyTool("generate_audio", params)) as { task_id: string };
    return { extId: result.task_id };
  }

  async poll(extId: string): Promise<PollResult> {
    const task = (await callBuzzyTool("get_task", { task_id: extId })) as {
      state: string;
      result?: { url?: string };
      error?: string;
    };

    if (task.state === "TASK_STATE_SUCCEEDED") {
      // La URL del audio está en result.url (media_type audio)
      return { status: "done", url: task.result?.url, cost: 0.05 };
    } else if (task.state === "TASK_STATE_FAILED") {
      return { status: "failed", error: task.error ?? "Error desconocido (Buzzy)" };
    }

    return { status: "running" };
  }
}
