/**
 * Infraestructura compartida por los grupos de tools del Director (`./*.ts`).
 * `src/lib/director/tools.ts` reexporta `ToolContext`/`ToolDef` desde aquí para no romper a quien
 * importe esos tipos desde el punto de entrada histórico.
 */
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { Repo } from "@/lib/repo";
import type { DirectorEvent } from "../events";
import { FRAME_IMAGE_COST_USD } from "@/lib/pricing/vulcano-prices";
import { appendJobsMarker } from "../jobs-marker";
import { withSeriesStyle } from "@/lib/production";

/** Quién llama a la tool: el Director (modelo, por su cuenta) o el usuario (botón de la UI, vía
 * `POST /api/series/[id]/tools/[name]`). Mismo `run`, mismos validadores, mismo coste — solo cambia
 * cómo se gestionan los bloqueos de aprobación (ver `ToolOutcome` y `runGenerate` en `shots.ts`). */
export type ToolActor = "director" | "user";

export interface ToolContext {
  repo: Repo;
  state: { seriesId: string | null };
  emit: (ev: DirectorEvent) => void;
  actor: ToolActor;
  /** Señal de cancelación del turno (solo Director): `wait_for_jobs` la respeta para no quedarse
   * esperando si el usuario pulsa "detener". Ausente en las llamadas desde la UI (actor "user"). */
  signal?: AbortSignal;
  /**
   * Texto literal del ÚLTIMO mensaje del usuario de este turno (solo Director; ausente en las
   * llamadas desde la UI, actor "user"). Lo usan las tools de generación con coste para comprobar que
   * `user_confirmed_cost:true` corresponde a una confirmación de verdad y no a una aprobación de hace
   * varios turnos que el modelo sigue arrastrando (ver `isConfirmationMessage` en `shots.ts`).
   */
  lastUserText?: string | null;
}

/**
 * Resultado estructurado de una tool "de dos pasos" (comprobar con `dry_run:true` / ejecutar). Lo
 * exponen las tools que lo necesitan (de momento `generate_shot`/`generate_episode`) vía
 * `runStructured`; su `run` de texto lo formatea para el Director con `outcomeToText`. La ruta
 * `POST /api/series/[id]/tools/[name]` lo devuelve tal cual en JSON para que la UI muestre el
 * diálogo de confirmación (helper cliente `src/lib/tools-client.ts`).
 */
export interface ToolOutcome {
  status: "ok" | "needs_confirmation" | "blocked" | "error";
  code?: string;
  message: string;
  cost_usd?: number;
  warnings?: string[];
  options?: { id: string; label: string; description?: string; input_patch: Record<string, unknown> }[];
  data?: unknown;
}

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
  /** Variante estructurada (ver `ToolOutcome`), para las tools que la UI puede llamar en dos pasos. */
  runStructured?: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>;
}

/** Formatea un `ToolOutcome` como el texto que recibe el Director (mismos avisos, más claros). Si
 * `outcome.data` trae `job_ids` (tools de generación: encolaron jobs), anexa la marca oculta que
 * convierte el paso en una tarjeta de seguimiento en vivo (ver `../jobs-marker.ts`). */
export function outcomeToText(outcome: ToolOutcome, toolName: string): string {
  const warnBlock = outcome.warnings?.length ? `\n\n⚠️ Avisos:\n- ${outcome.warnings.join("\n- ")}` : "";
  const cost = typeof outcome.cost_usd === "number" ? ` (coste ~$${outcome.cost_usd.toFixed(3)})` : "";
  const withJobsMarker = (text: string): string => {
    const data = outcome.data as Record<string, unknown> | undefined;
    const jobIds = Array.isArray(data?.job_ids) ? (data!.job_ids as string[]) : [];
    const batchId = typeof data?.batch_id === "string" ? (data!.batch_id as string) : null;
    return appendJobsMarker(text, { job_ids: jobIds, batch_id: batchId });
  };
  if (outcome.status === "ok") return withJobsMarker(`✅ ${outcome.message}${warnBlock}`);
  if (outcome.status === "blocked") return `⚠️ ${outcome.message}${warnBlock}`;
  if (outcome.status === "error") return `Error: ${outcome.message}`;
  // needs_confirmation: lista las opciones como cómo volver a llamar a la tool.
  const opts = (outcome.options ?? [])
    .map((o) => `- ${o.label}: vuelve a llamar a ${toolName} con estos campos añadidos: ${JSON.stringify(o.input_patch)}.`)
    .join("\n");
  return `⚠️ ${outcome.message}${cost}${warnBlock}${opts ? `\n\nOpciones:\n${opts}` : ""}`;
}

/**
 * La API de Claude exige JSON Schema 2020-12, pero el target "openApi3" escribe los límites exclusivos al
 * estilo antiguo (`exclusiveMinimum: true` + `minimum: 0`, p. ej. de `z.number().positive()`), y eso
 * tumba la llamada entera («tools.N.custom.input_schema: JSON schema is invalid»). Aquí se pasan al
 * formato numérico (`exclusiveMinimum: 0`). Recorre todo el árbol.
 */
export function toDraft2020(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toDraft2020);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = toDraft2020(v);
  for (const [flag, bound] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]] as const) {
    if (typeof out[flag] === "boolean") {
      if (out[flag] === true && typeof out[bound] === "number") {
        out[flag] = out[bound];
        delete out[bound];
      } else {
        delete out[flag];
      }
    }
  }
  return out;
}

/** Define una tool: schema Zod (validación en runtime) + JSON Schema (API) + run (contra el Repo). */
export function def<S extends z.ZodTypeAny>(t: {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<string>;
  runStructured?: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolOutcome>;
}): ToolDef {
  const validate = (input: Record<string, unknown>) => t.schema.safeParse(input);
  return {
    name: t.name,
    description: t.description,
    schema: t.schema,
    jsonSchema: toDraft2020(zodToJsonSchema(t.schema, { target: "openApi3", $refStrategy: "none" })) as Record<string, unknown>,
    run: (input, ctx) => {
      // Validación tolerante: en vez de lanzar el JSON crudo de Zod (feo e inútil para el modelo),
      // devolvemos un error legible y accionable para que el Director vuelva a llamar bien.
      const parsed = validate(input);
      if (!parsed.success) {
        const detail = parsed.error.issues
          .map((is) => `${is.path.join(".") || "(raíz)"}: ${is.message}`)
          .join("; ");
        return Promise.resolve(`⚠️ Parámetros inválidos en ${t.name} → ${detail}. Revisa el esquema y vuelve a llamar con los campos requeridos.`);
      }
      return t.run(parsed.data, ctx);
    },
    ...(t.runStructured
      ? {
          runStructured: async (input, ctx): Promise<ToolOutcome> => {
            const parsed = validate(input);
            if (!parsed.success) {
              const detail = parsed.error.issues.map((is) => `${is.path.join(".") || "(raíz)"}: ${is.message}`).join("; ");
              return { status: "error", code: "invalid_input", message: `Parámetros inválidos en ${t.name} → ${detail}.` };
            }
            return t.runStructured!(parsed.data, ctx);
          },
        }
      : {}),
  };
}

/** Exige que haya una serie activa; si no, lanza un error legible para el Director. */
export function needSeries(ctx: ToolContext): string {
  if (!ctx.state.seriesId) throw new Error("No hay una serie activa. Crea una primero con create_series.");
  return ctx.state.seriesId;
}

/**
 * Cap de presupuesto por llamada de generación. Sin tope por defecto: solo se aplica si se define
 * DEDALO_BUDGET_CAP_USD (en USD). La confirmación con el coste antes de generar se mantiene siempre.
 */
export function budgetCap(): number {
  const raw = process.env.DEDALO_BUDGET_CAP_USD?.trim();
  const cap = raw ? Number(raw) : NaN;
  return Number.isFinite(cap) && cap > 0 ? cap : Infinity;
}

/** Ruta que arranca el OAuth de Buzzy (el Director se la ofrece al usuario para conectar). */
export const BUZZY_AUTH_LINK = "/api/providers/buzzy/auth";

/**
 * Modelo de imagen de los elementos de la biblia (personaje/localización/objeto): Nano Banana vía
 * Wiro, 2K. Mismos valores que `FRAME_IMAGE_MODEL` de `src/lib/production.ts` (no exportado desde
 * allí) — ver spec §5 "Jobs de imagen de elementos".
 */
export const ELEMENT_IMAGE_MODEL = {
  vulcano_provider: "wiroai",
  model: "wiroai_dynamic", // alias del router (va en config.model / Job.model)
  router_model: "google/nano-banana-3", // modelo real que Wiro espera en `model` del payload
  resolution: "2K",
  catalog_cost: FRAME_IMAGE_COST_USD,
} as const;

export type ElementEntity = "character" | "location" | "prop";
export type ElementField = "portrait_url" | "sheet_url" | "image_url";

/**
 * Encola un job de imagen de un elemento (maestra o hoja), con el contrato
 * `payload.target = { entity, id, field }` (spec §5). Maestra = TextToImage (sin `frame_image_url`).
 * Hoja = ImageToImage con la imagen maestra como `frame_image_url`.
 */
export async function createElementImageJob(
  ctx: ToolContext,
  seriesId: string,
  opts: {
    entity: ElementEntity;
    id: string;
    field: ElementField;
    prompt: string;
    masterImageUrl?: string | null;
    aspectRatio?: string;
    /** Hoja de un vestuario alternativo: el tick la guarda en `wardrobe_variants[].sheet_url`. */
    wardrobeVariant?: string | null;
    /** Etiqueta legible para el panel de producción y el chat (p. ej. "Retrato de Max"). */
    label?: string;
  },
) {
  const isSheet = !!opts.masterImageUrl;
  // El estilo de la serie va SIEMPRE en el prompt: sin él, una hoja copia el look de la maestra (o
  // el modelo cae en foto por defecto) y la serie pierde su estilo de un elemento a otro.
  const prompt = withSeriesStyle(opts.prompt, await ctx.repo.getSeries(seriesId));
  const job = await ctx.repo.createJob({
    series_id: seriesId,
    kind: "image",
    provider: ELEMENT_IMAGE_MODEL.vulcano_provider,
    model: ELEMENT_IMAGE_MODEL.model,
    label: opts.label ?? `${opts.entity} · ${opts.field}`,
    cost_usd: ELEMENT_IMAGE_MODEL.catalog_cost,
    // Acción directa (sin lote): generate_character_portrait/sheet y equivalentes de
    // localización/objeto se procesan de inmediato (decisión 6 de la spec del motor de jobs).
    target: { entity: opts.entity, id: opts.id, field: opts.field, ...(opts.wardrobeVariant ? { wardrobe_variant: opts.wardrobeVariant } : {}) },
    payload: {
      prompt,
      generation_mode: isSheet ? "i2v" : "t2v",
      aspect_ratio: opts.aspectRatio ?? "1:1",
      resolution: ELEMENT_IMAGE_MODEL.resolution,
      model: ELEMENT_IMAGE_MODEL.model,
      vulcano_provider: ELEMENT_IMAGE_MODEL.vulcano_provider,
      router_model: ELEMENT_IMAGE_MODEL.router_model,
      catalog_cost: ELEMENT_IMAGE_MODEL.catalog_cost,
      ...(isSheet ? { frame_image_url: opts.masterImageUrl } : {}),
    },
  });
  // Importación perezosa: evita que CUALQUIER tool que cree un job de elemento tenga que importar
  // el motor a mano, y evita ciclos estáticos entre `tool-groups/*` y `jobs/engine.ts`.
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();
  return job;
}

/** Coste estimado (USD) de una imagen de elemento (maestra u hoja) con Nano Banana 2K. */
export const ELEMENT_IMAGE_COST = ELEMENT_IMAGE_MODEL.catalog_cost;

/**
 * Palabras afirmativas que, al principio del último mensaje del usuario, cuentan como confirmación
 * explícita de un gasto ya enseñado (ver `isConfirmationMessage`).
 */
const AFFIRMATIVE_WORDS = [
  "si", "sí", "vale", "ok", "okay", "dale", "adelante", "confirmo", "confirmado", "procede",
  "hazlo", "genera", "lanza", "lánzalo", "lanzalo", "venga", "perfecto", "correcto", "de acuerdo",
  "claro", "afirmativo", "produce", "sigue",
];

function normalizeForConfirm(s: string): string {
  // Quita diacríticos (forma NFD + rango Unicode de marcas combinantes) para que "Sí," case con "si":
  // sin esto, "Sí, adelante" no se reconocería como afirmación.
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * ¿El ÚLTIMO mensaje del usuario es de verdad una confirmación de ESTE coste, y no otra cosa (una
 * pregunta, un cambio de tema…) que el modelo arrastra como si lo fuera? Incidente real: el Director
 * llamó a `generate_episodes` con `user_confirmed_cost:true` heredado de varios turnos atrás, mientras
 * el mensaje más reciente del usuario era solo una pregunta ("¿qué duración tiene la serie?"). Pasa si
 * el mensaje empieza por una palabra afirmativa, o si contiene el importe que se le mostró (como al
 * elegir una opción de `present_options`, p. ej. "Toda la serie (~$107.79)"). Lo usan `generate_shot`/
 * `generate_episode`/`generate_episodes` (`shots.ts`) solo para el Director (`ctx.actor ===
 * "director"`): la UI (botones) no arrastra historial, cada clic es una llamada fresca.
 */
export function isConfirmationMessage(lastUserText: string | null | undefined, estimatedCostUsd: number | undefined): boolean {
  const text = normalizeForConfirm(lastUserText ?? "");
  if (!text) return false;
  // La palabra afirmativa va seguida de cualquier cosa que no sea letra o número («Sí: valido…», «vale,»,
  // «ok!»): antes solo valían espacio, coma, punto y exclamación, y «Sí: valido el storyboard y genera E1»
  // se rechazaba (20-12-2026).
  const startsAffirmative = AFFIRMATIVE_WORDS.some((w) => text === w || (text.startsWith(w) && /^[^\p{L}\p{N}]/u.test(text.slice(w.length))));
  if (startsAffirmative) return true;
  if (typeof estimatedCostUsd === "number") {
    // Importe con coma o punto decimal («31,74 $» y «$31.74»).
    const withDot = text.replace(/(\d),(\d)/g, "$1.$2");
    const amounts = [estimatedCostUsd.toFixed(2), estimatedCostUsd.toFixed(3), String(Math.round(estimatedCostUsd))];
    if (amounts.some((a) => withDot.includes(a))) return true;
  }
  return false;
}
