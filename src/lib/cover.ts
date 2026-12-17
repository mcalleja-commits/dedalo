/**
 * Portada (key art) de una serie.
 *
 * Dos flujos, deliberadamente separados:
 *
 * 1. **`generate_cover` del Director** (paso 8, ver `skills/micro-series/references/08-portada.md` y
 *    su prompt maestro `08-portada-prompt-maestro.md`): el Director hace de director creativo, analiza
 *    guion + fichas, decide concepto, título y referencias, y manda TODO eso (prompt final, negative
 *    prompt, título exacto) a `buildCoverJob` de este módulo. Vertical 9:16, 4K, Nano Banana 3 (Wiro),
 *    con el título integrado como tipografía en la propia imagen. Funciones puras (sin tocar el Repo
 *    ni el motor de jobs) para que `tool-groups/production.ts` arme el job y
 *    `scripts/r2v-tests/*.test.ts` las pueda probar sin importar `jobs/engine.ts`.
 *
 * 2. **`enqueueCover`/`buildCoverPrompt` (legacy)**: fallback de UNA frase sin dirección creativa,
 *    pensado solo para `POST /api/assets/maintenance` (acción "regenerate", admin, explícita) cuando
 *    hay que rescatar una portada con el asset del protagonista ya muerto. Ya NO se dispara en
 *    automático al generar la imagen base de un personaje (lo hacía antes desde `jobs/targets.ts`):
 *    chocaba con el flujo nuevo, que es un paso explícito y con coste que el usuario aprueba.
 */
import type { Repo } from "@/lib/repo";
import type { Character, Prop, Series, SeriesLocation } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import { seriesVisualStyleText } from "@/lib/production";
import {
  NANO_BANANA_3_4K_CATALOG_COST_USD,
  NANO_BANANA_3_4K_ESTIMATED_COST_USD,
  NANO_BANANA_3_MAX_REFERENCE_IMAGES,
} from "@/lib/pricing/vulcano-prices";

const isHttps = (u?: string | null): u is string => !!u && u.startsWith("https://");

// ─────────────────────────────────────────────────────────────────────────────
// 1) Portada del Director (`generate_cover`): modelo, referencias y payload final.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Modelo de imagen de la portada: Nano Banana 3 vía Wiro, 4K, vertical 9:16 (póster de microdrama,
 * pensado para móvil — ver §6 del prompt maestro). Mismo patrón que `ELEMENT_IMAGE_MODEL`/
 * `FRAME_IMAGE_MODEL` (tool-groups/shared.ts, production.ts), con su propia resolución y coste.
 */
export const COVER_IMAGE_MODEL = {
  vulcano_provider: "wiroai",
  model: "wiroai_dynamic",
  router_model: "google/nano-banana-3",
  resolution: "4K",
  catalog_cost: NANO_BANANA_3_4K_CATALOG_COST_USD,
} as const;

/** Coste mostrado al usuario y usado para el cap de presupuesto: ver nota de ESTIMADO en pricing/vulcano-prices.ts. */
export const COVER_COST_USD = NANO_BANANA_3_4K_ESTIMATED_COST_USD;

/** Máximo real de imágenes de referencia que admite el modelo (ver pricing/vulcano-prices.ts). */
export const COVER_MAX_REFERENCES = NANO_BANANA_3_MAX_REFERENCE_IMAGES;

export interface CoverCharacterRefInput {
  character_id: string;
  wardrobe_variant_name?: string | null;
}

export interface CoverReference {
  url: string;
  label: string;
  note: string;
}

export interface CoverReferenceResult {
  references: CoverReference[];
  warnings: string[];
}

/**
 * Resuelve, en orden (personajes → localizaciones → objetos), la lista de imágenes de referencia
 * https para la portada. Personaje: hoja del vestuario elegido si se indica, si no la hoja por
 * defecto, si no el retrato. Localización/objeto: hoja, si no la imagen maestra. Solo https. Si un
 * elemento elegido no tiene ninguna imagen utilizable, se omite y se avisa (no se inventa). Si se
 * supera `COVER_MAX_REFERENCES`, se recorta por el final y también se avisa.
 */
export function resolveCoverReferences(opts: {
  characterRefs: CoverCharacterRefInput[];
  locationIds: string[];
  propIds: string[];
  characters: Character[];
  locations: SeriesLocation[];
  props: Prop[];
}): CoverReferenceResult {
  const references: CoverReference[] = [];
  const warnings: string[] = [];

  for (const ref of opts.characterRefs) {
    const c = opts.characters.find((x) => x.id === ref.character_id);
    if (!c) {
      warnings.push(`Personaje ${ref.character_id} no existe en esta serie: se omite.`);
      continue;
    }
    let url: string | null | undefined;
    let wardrobeLabel: string | null = null;
    if (ref.wardrobe_variant_name) {
      const n = ref.wardrobe_variant_name.trim().toLowerCase();
      const variant = (c.wardrobe_variants ?? []).find((v) => v.name.trim().toLowerCase() === n);
      if (variant && isHttps(variant.sheet_url)) {
        url = variant.sheet_url;
        wardrobeLabel = variant.name;
      }
    }
    if (!isHttps(url)) url = c.sheet_url;
    if (!isHttps(url)) url = c.portrait_url;
    if (!isHttps(url)) {
      warnings.push(`${c.name}: sin hoja ni retrato con URL pública (https); se omite como referencia.`);
      continue;
    }
    const wardrobeNote = wardrobeLabel ?? c.wardrobe ?? null;
    references.push({
      url,
      label: `character sheet of ${c.name}${wardrobeNote ? ` (${wardrobeNote})` : ""}`,
      note: "keep facial identity, body proportions and wardrobe exact",
    });
  }

  for (const id of opts.locationIds) {
    const l = opts.locations.find((x) => x.id === id);
    if (!l) {
      warnings.push(`Localización ${id} no existe en esta serie: se omite.`);
      continue;
    }
    const url = isHttps(l.sheet_url) ? l.sheet_url : isHttps(l.image_url) ? l.image_url : null;
    if (!url) {
      warnings.push(`${l.name}: sin hoja ni imagen con URL pública (https); se omite como referencia.`);
      continue;
    }
    references.push({ url, label: `location sheet of ${l.name}`, note: "keep architecture, atmosphere and layout exact" });
  }

  for (const id of opts.propIds) {
    const p = opts.props.find((x) => x.id === id);
    if (!p) {
      warnings.push(`Objeto ${id} no existe en esta serie: se omite.`);
      continue;
    }
    const url = isHttps(p.sheet_url) ? p.sheet_url : isHttps(p.image_url) ? p.image_url : null;
    if (!url) {
      warnings.push(`${p.name}: sin hoja ni imagen con URL pública (https); se omite como referencia.`);
      continue;
    }
    references.push({ url, label: `object sheet of ${p.name}`, note: "keep shape, materials and design exact" });
  }

  if (references.length > COVER_MAX_REFERENCES) {
    const dropped = references.splice(COVER_MAX_REFERENCES);
    warnings.push(
      `Se han descartado ${dropped.length} referencia(s) por superar el máximo de ${COVER_MAX_REFERENCES} ` +
        `imágenes de este modelo: ${dropped.map((r) => r.label).join(", ")}.`,
    );
  }

  return { references, warnings };
}

/**
 * Prompt final que se manda al modelo: el PROMPT FINAL del Director + un mapa de referencias (mismo
 * orden que las URLs, para que sepa qué imagen es cada una) + la instrucción exacta del título (citado
 * tal cual, mayúsculas/acentos/signos incluidos) + el NEGATIVE PROMPT como bloque "Avoid:" — Vulcano
 * ImageToImage no tiene un campo `negative_prompt` propio (ver `providers/vulcano.ts`,
 * `applyImageProviderParams`), así que va dentro del prompt.
 */
export function buildCoverFinalPrompt(opts: {
  prompt: string;
  titleText: string;
  negativePrompt?: string | null;
  references: CoverReference[];
  /** Estilo visual guardado de la serie (`seriesVisualStyleText`); se añade si el prompt no lo lleva. */
  seriesStyle?: string | null;
}): string {
  const refMap = opts.references.length
    ? `\n\nReference images, in order:\n${opts.references
        .map((r, i) => `Reference image ${i + 1}: ${r.label} — ${r.note}.`)
        .join("\n")}`
    : "";
  const titleBlock =
    `\n\nTitle typography: integrate the exact title text "${opts.titleText}" into the cover as designed, ` +
    "custom cinematic typography (not a generic caption). Reproduce it letter for letter as written, " +
    "preserving uppercase/lowercase, accents and punctuation exactly — do not translate, abbreviate or alter it.";
  const negBlock = opts.negativePrompt ? `\n\nAvoid: ${opts.negativePrompt}` : "";
  const style = opts.seriesStyle?.trim();
  const styleBlock = style && !opts.prompt.includes(style)
    ? `\n\nVisual style of the whole series, mandatory (the cover must look like the episodes): ${style}`
    : "";
  return `${opts.prompt}${styleBlock}${refMap}${titleBlock}${negBlock}`;
}

export interface BuildCoverJobInput {
  seriesTitle: string;
  titleText: string;
  conceptName: string;
  prompt: string;
  negativePrompt?: string | null;
  seriesStyle?: string | null;
  characterRefs: CoverCharacterRefInput[];
  locationIds: string[];
  propIds: string[];
  characters: Character[];
  locations: SeriesLocation[];
  props: Prop[];
}

export interface BuildCoverJobResult {
  payload: Record<string, unknown>;
  cost_usd: number;
  warnings: string[];
  label: string;
  references: CoverReference[];
}

/**
 * Arma el payload REAL del job de portada (función pura, sin Repo ni motor): la usa
 * `generate_cover` (tool-groups/production.ts) para crear el job, y la prueba de
 * `scripts/r2v-tests/` para comprobar orden de referencias, tope, 9:16/4K y los bloques añadidos al
 * prompt sin tener que importar `jobs/engine.ts`.
 */
export function buildCoverJob(input: BuildCoverJobInput): BuildCoverJobResult {
  const { references, warnings } = resolveCoverReferences(input);
  const finalPrompt = buildCoverFinalPrompt({
    prompt: input.prompt,
    titleText: input.titleText,
    negativePrompt: input.negativePrompt,
    references,
    seriesStyle: input.seriesStyle,
  });
  const refUrls = references.map((r) => r.url);

  const payload: Record<string, unknown> = {
    prompt: finalPrompt,
    generation_mode: refUrls.length ? "i2v" : "t2v",
    aspect_ratio: "9:16",
    resolution: COVER_IMAGE_MODEL.resolution,
    model: COVER_IMAGE_MODEL.model,
    vulcano_provider: COVER_IMAGE_MODEL.vulcano_provider,
    router_model: COVER_IMAGE_MODEL.router_model,
    catalog_cost: COVER_IMAGE_MODEL.catalog_cost,
    // Solo para visibilidad en request_debug (el Director/usuario puede inspeccionarlos); el
    // gateway de Vulcano los ignora si no los reconoce (no rompe el envío).
    title_text: input.titleText,
    concept_name: input.conceptName,
    negative_prompt: input.negativePrompt ?? null,
    ...(refUrls.length ? { reference_image_urls: refUrls } : {}),
  };

  return {
    payload,
    cost_usd: COVER_COST_USD,
    warnings,
    label: `Portada de "${input.seriesTitle}" — ${input.conceptName}`,
    references,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2) Fallback legacy (solo `POST /api/assets/maintenance`, acción "regenerate", admin explícito).
// ─────────────────────────────────────────────────────────────────────────────

/** Coste de catálogo de este fallback (Grok, sin router): distinto del de `generate_cover`. */
export const LEGACY_COVER_FALLBACK_COST_USD = 0.075;

const isLead = (c: Character) => /protagon|lead/i.test(c.role ?? "");

/** Primer fragmento de la biblia física, para describir al personaje en una línea. */
function oneLine(desc?: string | null): string {
  return (desc ?? "").replace(/,/g, ".").split(".")[0]?.trim() ?? "";
}

/** Prompt de una frase, sin dirección creativa: solo para el rescate de emergencia (ver cabecera). */
export function buildCoverPrompt(
  series: Pick<Series, "title" | "logline" | "genre" | "tone"> & Partial<Pick<Series, "visual_style" | "visual_style_spec">>,
  characters: Character[],
  hasRef: boolean,
): string {
  const ordered = [...characters].sort((a, b) => (isLead(b) ? 1 : 0) - (isLead(a) ? 1 : 0));
  const leads = ordered.filter(isLead);
  const featured = (leads.length ? leads : ordered).slice(0, 3);
  const names = featured.map((c) => [c.name, c.role ?? undefined, oneLine(c.description) || undefined].filter(Boolean).join(", "));
  const cast = names.length ? ` Protagonists front and center: ${names.join("; ")}.` : "";
  const genre = series.genre ? `, a ${series.genre}` : "";
  const tone = series.tone ? ` (${series.tone})` : "";
  const hook = series.logline ? ` ${series.logline}` : "";
  const style = seriesVisualStyleText({ visual_style: series.visual_style ?? null, visual_style_spec: series.visual_style_spec ?? null });
  const refNote = hasRef
    ? " Keep the exact face, features and wardrobe of the reference person as the protagonist; do not invent a different face."
    : "";
  return (
    `Vertical 9:16 cinematic key art poster for "${series.title}"${genre}${tone}.${hook}${cast}${refNote} ` +
    (style
      ? `Dramatic composition, strong focal subject, no text, no title, no watermark. Visual style of the whole series, mandatory: ${style}`
      : `Dramatic composition, bold cinematic lighting, rich color grading, photorealistic film still, ` +
        `strong focal subject, moody atmosphere, no text, no title, no watermark, 35mm`)
  );
}

/**
 * Encola la portada de la serie si procede (rescate de emergencia, acción admin explícita). Devuelve
 * true si encoló una. No se dispara en automático: ver cabecera del módulo.
 */
export async function enqueueCover(repo: Repo, seriesId: string, opts?: { force?: boolean }): Promise<boolean> {
  const series = await repo.getSeries(seriesId);
  if (!series) return false;
  if (!opts?.force && series.cover_url) return false;

  const jobs = await repo.listJobs(seriesId);
  const hasActive = jobs.some(
    (j) => isActiveJobStatus(j.status) &&
      ((j.payload as { cover_series_id?: string })?.cover_series_id === seriesId || j.target?.entity === "cover"),
  );
  if (hasActive) return false;

  const characters = await repo.listCharacters(seriesId);
  const ordered = [...characters].sort((a, b) => (isLead(b) ? 1 : 0) - (isLead(a) ? 1 : 0));

  // Assets https priorizando protagonistas (los locales /assets/* no valen para i2v de Vulcano).
  const assetUrls = ordered.map((c) => c.base_image_url).filter(isHttps);
  const hasRef = assetUrls.length > 0;

  const leadsDefined = ordered.some(isLead);
  const leadHasAsset = ordered.some((c) => isLead(c) && isHttps(c.base_image_url));
  if (!opts?.force && leadsDefined && !leadHasAsset && hasRef) return false;

  const payload: Record<string, unknown> = {
    prompt: buildCoverPrompt(series, characters, hasRef),
    generation_mode: hasRef ? "i2v" : "t2v",
    aspect_ratio: "9:16",
    cover_series_id: seriesId,
  };
  if (hasRef) {
    payload.frame_image_url = assetUrls[0];
    payload.reference_image_urls = assetUrls.slice(0, 4);
  }

  await repo.createJob({
    series_id: seriesId,
    kind: "image",
    model: null,
    payload,
    cost_usd: LEGACY_COVER_FALLBACK_COST_USD,
    label: `Portada de "${series.title}" (rescate)`,
    target: { entity: "cover" },
  });
  // Import perezoso: evita que CUALQUIER importador de este módulo (p. ej. los tests puros de
  // `scripts/r2v-tests/`) arrastre `jobs/engine.ts` solo por `enqueueCover`/`buildCoverPrompt`
  // (legacy, ver cabecera) — el resto del módulo es funciones puras sin dependencias de motor.
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();
  return true;
}
