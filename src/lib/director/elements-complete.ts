/**
 * Lógica de "Completar con IA" de personajes/localizaciones/objetos, usada por
 * `POST /api/series/[id]/elements/complete`. Separada del route handler para poder probarla con un
 * `Repo` y un `LlmProvider` simulados (sin tocar `.data/db.json` ni llamar a Claude de verdad).
 */
import type { Repo } from "@/lib/repo/types";
import type { LlmProvider } from "./llm";
import { TOOLS_BY_NAME } from "./tools";
import { readSkillReference, skillIdForSeries } from "@/lib/skills/loader";
import type { Character, Series, SeriesLocation, Prop, VisualStyleSpec } from "@/lib/types";

export type CompleteEntity = "character" | "location" | "prop";

export interface CompleteBody {
  entity: CompleteEntity;
  description: string;
  element_id?: string;
}

/** Error legible con el código HTTP que debe devolver la ruta. */
export class CompleteElementError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "CompleteElementError";
  }
}

const ENTITY_CONFIG: Record<CompleteEntity, { tool: string; reference: string; label: string }> = {
  character: { tool: "create_character", reference: "references/03-personajes.md", label: "personaje" },
  location: { tool: "create_location", reference: "references/04-localizaciones.md", label: "localización" },
  prop: { tool: "create_prop", reference: "references/05-objetos.md", label: "objeto" },
};

function visualStyleText(spec: VisualStyleSpec | null | undefined): string {
  if (!spec) return "(sin definir todavía)";
  const parts = [
    `medium: ${spec.medium}`, `paleta: ${spec.palette}`, `luz: ${spec.light}`, `textura: ${spec.texture}`,
    `referencias: ${spec.references}`, `identidad: ${spec.identity}`,
  ];
  if (spec.era_world) parts.push(`época/mundo: ${spec.era_world}`);
  if (spec.avoid) parts.push(`evitar: ${spec.avoid}`);
  return parts.join("; ");
}

/** Contexto de la serie para no duplicar nombres ni romper coherencia (título, guion, estilo, otros elementos). */
async function buildSeriesContext(repo: Repo, series: Series, skipEntity: CompleteEntity, skipId?: string): Promise<string> {
  const [chars, locs, props] = await Promise.all([repo.listCharacters(series.id), repo.listLocations(series.id), repo.listProps(series.id)]);
  const lines = [
    `Título: ${series.title}`,
    series.logline ? `Logline: ${series.logline}` : null,
    series.synopsis ? `Sinopsis: ${series.synopsis}` : null,
    series.era ? `Época/ambientación: ${series.era}` : null,
    series.genre ? `Género: ${series.genre}` : null,
    series.tone ? `Tono: ${series.tone}` : null,
    `Estilo visual: ${visualStyleText(series.visual_style_spec)}`,
  ].filter((x): x is string => !!x);
  const otherChars = chars.filter((c) => !(skipEntity === "character" && c.id === skipId));
  const otherLocs = locs.filter((l) => !(skipEntity === "location" && l.id === skipId));
  const otherProps = props.filter((p) => !(skipEntity === "prop" && p.id === skipId));
  if (otherChars.length) lines.push(`Personajes ya creados: ${otherChars.map((c) => `${c.name}${c.role ? ` (${c.role})` : ""}`).join(", ")}.`);
  if (otherLocs.length) lines.push(`Localizaciones ya creadas: ${otherLocs.map((l) => l.name).join(", ")}.`);
  if (otherProps.length) lines.push(`Objetos ya creados: ${otherProps.map((p) => p.name).join(", ")}.`);
  lines.push("No repitas estos nombres para el elemento nuevo; sí puedes mencionarlos si la historia los relaciona.");
  return lines.join("\n");
}

/** Campos "de ficha" del elemento actual (sin ids ni urls de imagen): lo que el LLM debe mejorar. */
function currentFicha(el: Character | SeriesLocation | Prop): string {
  const rest = { ...(el as unknown as Record<string, unknown>) };
  for (const k of ["id", "series_id", "created_at", "created_by", "updated_by", "portrait_url", "sheet_url", "image_url", "base_image_url", "image_prompt", "avatar_clip_url", "ref_image_urls"]) {
    delete rest[k];
  }
  return JSON.stringify(rest, null, 2);
}

/**
 * Propone (sin guardar) la ficha completa de un personaje/localización/objeto: llama al LLM del
 * Director forzando la respuesta al JSON Schema de la tool `create_*` correspondiente. Lanza
 * `CompleteElementError` con un mensaje legible y el status HTTP adecuado si algo falla.
 */
export async function completeElement(repo: Repo, llm: LlmProvider, seriesId: string, body: CompleteBody): Promise<{ proposal: Record<string, unknown> }> {
  if (!body.entity || !ENTITY_CONFIG[body.entity]) {
    throw new CompleteElementError(400, "entity debe ser character, location o prop.");
  }
  if (!body.description || !body.description.trim()) {
    throw new CompleteElementError(400, "Falta description (la descripción libre del elemento).");
  }

  const series = await repo.getSeries(seriesId);
  if (!series) throw new CompleteElementError(404, "Serie no encontrada.");

  const cfg = ENTITY_CONFIG[body.entity];
  const tool = TOOLS_BY_NAME[cfg.tool];
  if (!tool) throw new CompleteElementError(500, `Tool ${cfg.tool} no existe.`);

  let existing: Character | SeriesLocation | Prop | null = null;
  if (body.element_id) {
    if (body.entity === "character") existing = (await repo.listCharacters(seriesId)).find((c) => c.id === body.element_id) ?? null;
    else if (body.entity === "location") existing = (await repo.listLocations(seriesId)).find((l) => l.id === body.element_id) ?? null;
    else existing = (await repo.listProps(seriesId)).find((p) => p.id === body.element_id) ?? null;
    if (!existing) throw new CompleteElementError(404, `No existe el ${cfg.label} ${body.element_id}.`);
  }

  const skillId = skillIdForSeries(series);
  let elementosMd: string;
  let referenceMd: string;
  try {
    [elementosMd, referenceMd] = await Promise.all([
      readSkillReference(skillId, "references/elementos.md"),
      readSkillReference(skillId, cfg.reference),
    ]);
  } catch (e) {
    throw new CompleteElementError(500, `No se pudo leer la referencia de la skill: ${(e as Error).message}`);
  }

  const seriesContext = await buildSeriesContext(repo, series, body.entity, body.element_id);

  const system = [
    `Eres el Director de Dedalo completando la ficha de un ${cfg.label} para una micro-serie. Sigue AL PIE DE LA LETRA el método de estas referencias:`,
    "## elementos.md (método común)", elementosMd,
    `## ${cfg.reference}`, referenceMd,
    "## Contexto de la serie", seriesContext,
    existing
      ? `## Ficha ACTUAL del ${cfg.label} a MEJORAR\n${currentFicha(existing)}\n\nPropón una versión mejorada y completa, conservando lo que ya esté bien descrito y precisando lo vago o incompleto.`
      : `## Tarea\nEstás creando un ${cfg.label} NUEVO a partir de la descripción libre del usuario.`,
    `Llama SIEMPRE a la tool \`${cfg.tool}\` con la ficha completa: rellena todos los campos que puedas inferir razonablemente de forma concreta (nunca genérica o vacía). ` +
      (body.entity === "character"
        ? "Describe TODOS los vestuarios que la historia necesite (el por defecto en `wardrobe`, el resto en `wardrobe_variants`), prenda por prenda con tejidos y colores. "
        : "") +
      "El campo `locked_prompt` va EN INGLÉS, un único párrafo sin viñetas, según el método. El resto de campos, en español. No esperes confirmación: responde directamente llamando a la tool.",
  ].join("\n\n");

  const userMessage = `Descripción del usuario para el ${cfg.label}:\n\n${body.description.trim()}`;

  let result;
  try {
    result = await llm.streamTurn({ system, messages: [{ role: "user", content: userMessage }], tools: [tool] });
  } catch (e) {
    throw new CompleteElementError(502, `Fallo al llamar al LLM: ${(e as Error).message}`);
  }

  const call = result.toolCalls.find((c) => c.name === cfg.tool);
  if (!call) {
    throw new CompleteElementError(502, `El LLM no propuso una ficha de ${cfg.label} en el formato esperado. Respuesta: ${result.text || "(vacía)"}`);
  }
  return { proposal: call.input };
}
