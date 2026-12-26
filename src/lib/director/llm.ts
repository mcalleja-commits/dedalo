/**
 * Abstracción del LLM del Director (LlmProvider).
 * Backends: bedrock (por defecto, como Trazzo), anthropic (clave directa), demo (sin credenciales).
 * Expone un turno con streaming y tool-calling, agnóstico del proveedor.
 *
 * Streaming "a lo Claude": además del texto, informa de cuándo el modelo razona (thinking), cuándo
 * empieza a escribir y cuándo abre/cierra una tool (para que el runner pueda emitir
 * status/step_start/step_update sin esperar a que la tool termine). Ver los eventos del SDK
 * verificados en `node_modules/@anthropic-ai/sdk/lib/MessageStream.d.ts` y
 * `node_modules/@anthropic-ai/sdk/resources/messages/messages.d.ts`.
 */
import type { ToolDef } from "./tools";

export interface LlmToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface LlmTurnResult {
  /** Bloques de contenido crudos del asistente (incluye thinking: se preservan en el historial). */
  content: unknown[];
  text: string;
  toolCalls: LlmToolCall[];
  stopReason: string | null;
  costUsd: number;
}

export type LlmStatus = "thinking" | "writing";

export interface LlmTurnOptions {
  system: string;
  messages: unknown[];
  tools: ToolDef[];
  /** Cambios de estado del turno (para pintar "Pensando…" / "Escribiendo…" en el chat). */
  onStatus?: (status: LlmStatus) => void;
  onText?: (chunk: string) => void;
  /** El modelo abrió el bloque de una tool: todavía no se conocen sus argumentos (step_start). */
  onToolStart?: (call: { id: string; name: string }) => void;
  /** Los argumentos de la tool ya se conocen completos (step_update). */
  onToolReady?: (call: LlmToolCall) => void;
  signal?: AbortSignal;
}

export interface LlmProvider {
  readonly kind: string;
  readonly model?: string;
  streamTurn(opts: LlmTurnOptions): Promise<LlmTurnResult>;
}

// Precios aproximados (USD por millón de tokens) para estimar coste de sesión. Solo display.
const PRICE: Record<string, { in: number; out: number }> = {
  "us.anthropic.claude-opus-5-5": { in: 5, out: 25 },
  "us.anthropic.claude-haiku-5-5": { in: 1, out: 5 },
  "us.anthropic.claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  default: { in: 5, out: 25 },
};

function costOf(model: string, usage: { input_tokens?: number; output_tokens?: number } | undefined): number {
  if (!usage) return 0;
  const p = PRICE[model] ?? PRICE.default;
  return ((usage.input_tokens ?? 0) * p.in + (usage.output_tokens ?? 0) * p.out) / 1_000_000;
}

const EPHEMERAL_CACHE = { type: "ephemeral" as const };

/**
 * Convierte las tools al formato de la API, con un `cache_control` en la ÚLTIMA (cachea el bloque
 * completo de definiciones mientras no cambien). Campo verificado en `Tool.cache_control` de
 * `resources/messages/messages.d.ts`.
 */
function toAnthropicTools(tools: ToolDef[]) {
  return tools.map((t, idx) => ({
    name: t.name,
    description: t.description,
    input_schema: t.jsonSchema,
    ...(idx === tools.length - 1 ? { cache_control: EPHEMERAL_CACHE } : {}),
  }));
}

/** System como bloque de texto con cache_control (campo `system?: string | Array<TextBlockParam>`). */
function toAnthropicSystem(system: string) {
  return [{ type: "text" as const, text: system, cache_control: EPHEMERAL_CACHE }];
}

type RawMsg = { role: "user" | "assistant"; content: unknown };

/** Añade un cache_control al último bloque de contenido de un mensaje (sin mutar el original). */
function withCacheControlOnMessage(m: RawMsg): RawMsg {
  if (typeof m.content === "string") {
    return { ...m, content: [{ type: "text", text: m.content, cache_control: EPHEMERAL_CACHE }] };
  }
  if (Array.isArray(m.content) && m.content.length > 0) {
    // La API no admite `cache_control` en bloques de razonamiento: se pone en el último que no lo sea.
    let last = m.content.length - 1;
    while (last >= 0) {
      const t = (m.content[last] as Record<string, unknown> | null)?.type;
      if (t !== "thinking" && t !== "redacted_thinking") break;
      last--;
    }
    if (last < 0) return m;
    const content = m.content.slice();
    content[last] = { ...(content[last] as Record<string, unknown>), cache_control: EPHEMERAL_CACHE };
    return { ...m, content };
  }
  return m;
}

/**
 * Marca un punto de caché en el PENÚLTIMO mensaje: todo lo anterior (incluido ese mensaje) queda
 * disponible para reutilizarse en la siguiente llamada del mismo turno (hasta 8) y en turnos
 * siguientes, mientras el único mensaje "nuevo" de cada llamada sea el último. Nunca muta
 * `messages` ni los objetos que contiene (son los que persisten en el Repo).
 */
function withConversationCacheBreakpoint(messages: unknown[]): unknown[] {
  if (messages.length < 2) return messages;
  const idx = messages.length - 2;
  const out = messages.slice();
  out[idx] = withCacheControlOnMessage(out[idx] as RawMsg);
  return out;
}

/** Núcleo compartido por bedrock y anthropic (ambos exponen client.messages.stream). */
async function runWithClient(
  client: { messages: { stream: (p: unknown, o?: { signal?: AbortSignal }) => AnthropicStream } },
  model: string,
  effort: string,
  opts: LlmTurnOptions,
): Promise<LlmTurnResult> {
  const params = {
    model,
    // Holgado: con thinking adaptativo, planificar varios episodios llegó a gastar 8000 solo pensando
    // (respuesta vacía). Solo se paga lo que se genera; el stream evita timeouts.
    max_tokens: 32000,
    thinking: { type: "adaptive" },
    output_config: { effort },
    system: toAnthropicSystem(opts.system),
    messages: withConversationCacheBreakpoint(opts.messages),
    tools: toAnthropicTools(opts.tools),
    tool_choice: { type: "auto" }, // Opus 5.5 rechaza el forzado
  };

  opts.onStatus?.("thinking");

  const stream = client.messages.stream(params as unknown as never, { signal: opts.signal });

  let wroteFirstText = false;

  stream.on("streamEvent", (ev: RawStreamEvent) => {
    if (ev.type !== "content_block_start") return;
    const block = ev.content_block;
    if (!block) return;
    if (block.type === "thinking") {
      opts.onStatus?.("thinking");
    } else if (block.type === "tool_use" && block.id && block.name) {
      opts.onToolStart?.({ id: block.id, name: block.name });
    }
  });
  stream.on("text", (t: string) => {
    if (!wroteFirstText) {
      wroteFirstText = true;
      opts.onStatus?.("writing");
    }
    opts.onText?.(t);
  });
  stream.on("contentBlock", (block: RawContentBlock) => {
    if (block.type === "tool_use" && block.id && block.name) {
      opts.onToolReady?.({ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
    }
  });

  const msg = await stream.finalMessage();

  const content = (msg.content ?? []) as Array<Record<string, unknown>>;
  const text = content.filter((b) => b.type === "text").map((b) => b.text as string).join("");
  const toolCalls: LlmToolCall[] = content
    .filter((b) => b.type === "tool_use")
    .map((b) => ({ id: b.id as string, name: b.name as string, input: (b.input ?? {}) as Record<string, unknown> }));

  const usage = msg.usage as
    | { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
    | undefined;
  if (usage) {
    console.log(
      `[director] usage modelo=${model} in=${usage.input_tokens ?? 0} out=${usage.output_tokens ?? 0} ` +
        `cache_read=${usage.cache_read_input_tokens ?? 0} cache_creation=${usage.cache_creation_input_tokens ?? 0}`,
    );
  }

  return {
    content,
    text,
    toolCalls,
    stopReason: (msg.stop_reason as string) ?? null,
    costUsd: costOf(model, usage),
  };
}

interface RawContentBlock {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  [k: string]: unknown;
}
interface RawStreamEvent {
  type: string;
  index?: number;
  content_block?: RawContentBlock & { id: string; name: string };
  [k: string]: unknown;
}
interface AnthropicStream {
  on(event: "text", cb: (t: string) => void): void;
  on(event: "streamEvent", cb: (ev: RawStreamEvent) => void): void;
  on(event: "contentBlock", cb: (block: RawContentBlock) => void): void;
  finalMessage(): Promise<{ content: unknown[]; stop_reason: string | null; usage?: Record<string, unknown> }>;
}

class BedrockProvider implements LlmProvider {
  readonly kind = "bedrock";
  readonly model = process.env.DEDALO_LLM_MODEL || "us.anthropic.claude-opus-5-5";
  // Esfuerzo de razonamiento del modelo (bajo = más rápido/barato, alto = más lento/caro pero más
  // cuidadoso). Configurable sin tocar código; por defecto se mantiene "medium" como hasta ahora.
  private effort = process.env.DEDALO_LLM_EFFORT || "medium";
  private clientPromise: Promise<{ messages: { stream: (p: unknown, o?: { signal?: AbortSignal }) => AnthropicStream } }> | null = null;

  private async client() {
    if (!this.clientPromise) {
      // Las credenciales AWS se resuelven de la cadena estándar (env / rol IAM),
      // igual que en Trazzo. Solo fijamos la región.
      this.clientPromise = import("@anthropic-ai/bedrock-sdk").then(
        (m) =>
          new m.AnthropicBedrock({
            awsRegion: process.env.AWS_REGION || "us-east-1",
          }) as unknown as { messages: { stream: (p: unknown, o?: { signal?: AbortSignal }) => AnthropicStream } },
      );
    }
    return this.clientPromise;
  }

  async streamTurn(opts: LlmTurnOptions) {
    return runWithClient(await this.client(), this.model, this.effort, opts);
  }
}

class AnthropicProvider implements LlmProvider {
  readonly kind = "anthropic";
  readonly model = process.env.DEDALO_LLM_MODEL || "claude-opus-5-5";
  private effort = process.env.DEDALO_LLM_EFFORT || "medium";
  private clientPromise: Promise<{ messages: { stream: (p: unknown, o?: { signal?: AbortSignal }) => AnthropicStream } }> | null = null;

  private async client() {
    if (!this.clientPromise) {
      this.clientPromise = import("@anthropic-ai/sdk").then(
        (m) =>
          new m.default({ apiKey: process.env.ANTHROPIC_API_KEY }) as unknown as {
            messages: { stream: (p: unknown, o?: { signal?: AbortSignal }) => AnthropicStream };
          },
      );
    }
    return this.clientPromise;
  }

  async streamTurn(opts: LlmTurnOptions) {
    return runWithClient(await this.client(), this.model, this.effort, opts);
  }
}

/** Proveedor demo: sin credenciales. No razona; guía al usuario a configurar Bedrock. */
class DemoProvider implements LlmProvider {
  readonly kind = "demo";
  readonly model = "";
  async streamTurn(opts: LlmTurnOptions): Promise<LlmTurnResult> {
    const msg =
      "🎬 Estoy en **modo demo** (sin credenciales de LLM). Para que yo (el Director) cree la " +
      "serie de verdad, pon `DEDALO_LLM=bedrock` y tus credenciales AWS en `.env.local`. " +
      "Mientras tanto puedes explorar la UI y el grafo de ejemplo.";
    opts.onStatus?.("writing");
    if (opts.onText) for (const w of msg.split(" ")) opts.onText(w + " ");
    return { content: [{ type: "text", text: msg }], text: msg, toolCalls: [], stopReason: "end_turn", costUsd: 0 };
  }
}

let singleton: LlmProvider | null = null;
export function getLlm(): LlmProvider {
  if (singleton) return singleton;
  const kind = (process.env.DEDALO_LLM || "demo").toLowerCase();
  singleton = kind === "bedrock" ? new BedrockProvider() : kind === "anthropic" ? new AnthropicProvider() : new DemoProvider();
  return singleton;
}

/** Bloque de contenido de una llamada suelta: texto o imagen en base64 (vale en Bedrock y en Anthropic). */
export type OneShotBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string } };

/**
 * Llamada SUELTA (sin herramientas ni historial) con el mismo backend del Director: la usa la
 * comprobación de continuidad (fotograma + guion → JSON). `null` en modo demo (no hay LLM). El
 * modelo es `DEDALO_VISION_MODEL` o, si no, el del Director; esfuerzo bajo, sin streaming (respuesta corta).
 */
export async function runOneShot(opts: {
  system: string;
  content: OneShotBlock[];
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Modelo concreto para esta llamada (por defecto, DEDALO_VISION_MODEL / DEDALO_LLM_MODEL / Opus). */
  model?: string;
}): Promise<{ text: string; model: string; costUsd: number; stopReason: string | null } | null> {
  const kind = (process.env.DEDALO_LLM || "demo").toLowerCase();
  if (kind !== "bedrock" && kind !== "anthropic") return null;
  const model =
    opts.model ||
    process.env.DEDALO_VISION_MODEL || process.env.DEDALO_LLM_MODEL || (kind === "bedrock" ? "us.anthropic.claude-opus-5-5" : "claude-opus-5-5");
  type CreateClient = { messages: { create: (p: unknown) => Promise<{ content: unknown[]; stop_reason: string | null; usage?: Record<string, unknown> }> } };
  const client: CreateClient =
    kind === "bedrock"
      ? (new (await import("@anthropic-ai/bedrock-sdk")).AnthropicBedrock({ awsRegion: process.env.AWS_REGION || "us-east-1" }) as unknown as CreateClient)
      : (new (await import("@anthropic-ai/sdk")).default({ apiKey: process.env.ANTHROPIC_API_KEY }) as unknown as CreateClient);
  const msg = await client.messages.create({
    model,
    max_tokens: opts.maxTokens ?? 8000,
    output_config: { effort: opts.effort ?? "low" },
    system: opts.system,
    messages: [{ role: "user", content: opts.content }],
  });
  const content = (msg.content ?? []) as Array<Record<string, unknown>>;
  const text = content.filter((b) => b.type === "text").map((b) => b.text as string).join("");
  return { text, model, costUsd: costOf(model, msg.usage as { input_tokens?: number; output_tokens?: number } | undefined), stopReason: msg.stop_reason ?? null };
}

/** Etiqueta legible a partir del id de modelo (us.anthropic.claude-opus-5-5 → "Claude · Opus 5.5"). */
export function modelLabel(model: string | undefined): string {
  if (!model) return "Modo demo";
  const m = model.toLowerCase();
  const fam = m.includes("opus") ? "Opus" : m.includes("sonnet") ? "Sonnet" : m.includes("haiku") ? "Haiku" : m.includes("fable") ? "Fable" : null;
  const ver = m.match(/(\d+)-(\d+)/); // 5-5 → 5.5
  if (fam) return `Claude · ${fam}${ver ? ` ${ver[1]}.${ver[2]}` : ""}`;
  return model; // id desconocido: muéstralo tal cual
}

/** Info del LLM activo del Director para mostrar en la UI (nunca inventada). */
export function getLlmInfo(): { kind: string; model: string; label: string } {
  const llm = getLlm();
  const model = llm.model ?? "";
  return { kind: llm.kind, model, label: modelLabel(model) };
}
