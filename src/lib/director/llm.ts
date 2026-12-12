/**
 * Abstracción del LLM del Director (LlmProvider).
 * Backends: bedrock (por defecto, como Trazzo), anthropic (clave directa), demo (sin credenciales).
 * Expone un turno con streaming y tool-calling, agnóstico del proveedor.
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

export interface LlmTurnOptions {
  system: string;
  messages: unknown[];
  tools: ToolDef[];
  onText?: (chunk: string) => void;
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
  default: { in: 5, out: 25 },
};

function costOf(model: string, usage: { input_tokens?: number; output_tokens?: number } | undefined): number {
  if (!usage) return 0;
  const p = PRICE[model] ?? PRICE.default;
  return ((usage.input_tokens ?? 0) * p.in + (usage.output_tokens ?? 0) * p.out) / 1_000_000;
}

function toAnthropicTools(tools: ToolDef[]) {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.jsonSchema,
  }));
}

/** Núcleo compartido por bedrock y anthropic (ambos exponen client.messages.stream). */
async function runWithClient(
  client: { messages: { stream: (p: unknown) => AnthropicStream } },
  model: string,
  effort: string,
  opts: LlmTurnOptions,
): Promise<LlmTurnResult> {
  const params = {
    model,
    max_tokens: 8000,
    thinking: { type: "adaptive" },
    output_config: { effort },
    system: opts.system,
    messages: opts.messages,
    tools: toAnthropicTools(opts.tools),
    tool_choice: { type: "auto" }, // Opus 5.5 rechaza el forzado
  };

  const stream = client.messages.stream(params as unknown as never);
  if (opts.onText) stream.on("text", (t: string) => opts.onText!(t));
  const msg = await stream.finalMessage();

  const content = (msg.content ?? []) as Array<Record<string, unknown>>;
  const text = content.filter((b) => b.type === "text").map((b) => b.text as string).join("");
  const toolCalls: LlmToolCall[] = content
    .filter((b) => b.type === "tool_use")
    .map((b) => ({ id: b.id as string, name: b.name as string, input: (b.input ?? {}) as Record<string, unknown> }));

  return {
    content,
    text,
    toolCalls,
    stopReason: (msg.stop_reason as string) ?? null,
    costUsd: costOf(model, msg.usage as { input_tokens?: number; output_tokens?: number }),
  };
}

interface AnthropicStream {
  on(event: "text", cb: (t: string) => void): void;
  finalMessage(): Promise<{ content: unknown[]; stop_reason: string | null; usage?: { input_tokens?: number; output_tokens?: number } }>;
}

class BedrockProvider implements LlmProvider {
  readonly kind = "bedrock";
  readonly model = process.env.DEDALO_LLM_MODEL || "us.anthropic.claude-opus-5-5";
  private effort = process.env.DEDALO_LLM_EFFORT || "medium";
  private clientPromise: Promise<{ messages: { stream: (p: unknown) => AnthropicStream } }> | null = null;

  private async client() {
    if (!this.clientPromise) {
      // Las credenciales AWS se resuelven de la cadena estándar (env / rol IAM),
      // igual que en Trazzo. Solo fijamos la región.
      this.clientPromise = import("@anthropic-ai/bedrock-sdk").then(
        (m) =>
          new m.AnthropicBedrock({
            awsRegion: process.env.AWS_REGION || "us-east-1",
          }) as unknown as { messages: { stream: (p: unknown) => AnthropicStream } },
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
  private clientPromise: Promise<{ messages: { stream: (p: unknown) => AnthropicStream } }> | null = null;

  private async client() {
    if (!this.clientPromise) {
      this.clientPromise = import("@anthropic-ai/sdk").then(
        (m) => new m.default({ apiKey: process.env.ANTHROPIC_API_KEY }) as unknown as { messages: { stream: (p: unknown) => AnthropicStream } },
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
