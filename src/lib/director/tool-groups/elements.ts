/**
 * Pasos 3-5 · Personajes, localizaciones y objetos (método común: `references/elementos.md`).
 * Fichas, prompts bloqueados y generación de imagen maestra + hoja de referencia con Nano Banana.
 */
import { z } from "zod";
import type { Character, SeriesLocation, Prop, VisualStyleSpec } from "@/lib/types";
import {
  def, needSeries, budgetCap, createElementImageJob, ELEMENT_IMAGE_COST, outcomeToText,
  type ToolDef, type ToolContext, type ToolOutcome,
} from "./shared";
import { isPhotorealStyle } from "@/lib/production";
import { appendJobsMarker } from "../jobs-marker";
import { collectAliases, uniqueAlias, validateAlias, type AliasedElement } from "@/lib/elements/alias";

/** Índice de alias de toda la serie (los tres tipos de elemento), para autogenerar/validar un alias nuevo. */
async function loadAliasIndex(ctx: ToolContext, sid: string): Promise<AliasedElement[]> {
  const [characters, locations, props] = await Promise.all([
    ctx.repo.listCharacters(sid),
    ctx.repo.listLocations(sid),
    ctx.repo.listProps(sid),
  ]);
  return collectAliases({ characters, locations, props });
}

/**
 * Resuelve el alias de un elemento nuevo o editado: si se da uno, lo valida (formato + colisión,
 * excluyendo el propio elemento en una edición); si se omite, lo autogenera a partir del nombre.
 * Devuelve el error a mostrar (sin crear/actualizar nada) cuando el dado no es válido.
 */
function resolveAlias(
  given: string | undefined,
  name: string,
  existing: AliasedElement[],
  excludeId?: string,
): { alias: string } | { error: string } {
  if (given === undefined) return { alias: uniqueAlias(name, existing.map((e) => e.alias)) };
  const result = validateAlias(given, existing, excludeId);
  return result.ok ? { alias: result.alias } : { error: result.error };
}

function mediumOf(spec: VisualStyleSpec | null | undefined): string {
  return spec?.medium ?? "photorealistic, ultra-detailed skin and hair texture";
}

/** Serie con estilo guardado NO fotorrealista: los prompts no llevan jerga de cámara ni de foto. */
function isDrawn(spec: VisualStyleSpec | null | undefined): boolean {
  return !!spec && !isPhotorealStyle({ visual_style_spec: spec, visual_style: null });
}

/** Campos comunes de confirmación de las tools de generación de imagen de elementos (coste fijo). */
const ELEMENT_IMAGE_CONFIRM_SCHEMA = {
  dry_run: z
    .boolean()
    .optional()
    .describe("true para comprobar sin gastar ni encolar nada: devuelve el coste y la opción de generar (lo usa la UI antes de pedir confirmación)."),
  user_confirmed_cost: z.boolean().optional().describe("true cuando el usuario ya vio el coste y pidió generar"),
};

/**
 * Comprueba el coste/bloqueos de una generación de imagen de elemento (coste fijo
 * `ELEMENT_IMAGE_COST`) y devuelve el `ToolOutcome` a devolver si hay que parar (confirmación o
 * bloqueo por cap de presupuesto); `null` si toca generar ya. `dry_run:true` SIEMPRE para la
 * generación, lo pida quien lo pida (antes solo se respetaba para la UI; el Director podía pasarlo y
 * el job se encolaba y cobraba igual). Sin `dry_run`: el Director (actor "director") ya pide
 * aprobación por chat antes de llamar a la tool, así que genera directo salvo que el cap lo impida; la
 * UI (actor "user") pasa siempre por `dry_run` primero (ver `ToolConfirmDialog`) y, si no, exige
 * `user_confirmed_cost:true`.
 */
function elementImageGate(
  ctx: ToolContext,
  input: { dry_run?: boolean; user_confirmed_cost?: boolean },
  confirmLabel: string,
  warnings?: string[],
): ToolOutcome | null {
  if (ELEMENT_IMAGE_COST > budgetCap()) {
    return { status: "blocked", code: "budget_cap", message: `Coste ($${ELEMENT_IMAGE_COST.toFixed(3)}) supera el cap de presupuesto ($${budgetCap()}).` };
  }
  if (input.dry_run || (ctx.actor === "user" && input.user_confirmed_cost !== true)) {
    return {
      status: "needs_confirmation",
      code: "ready",
      message: `Coste estimado: $${ELEMENT_IMAGE_COST.toFixed(3)}.`,
      cost_usd: ELEMENT_IMAGE_COST,
      warnings,
      options: [{ id: "confirm", label: confirmLabel, input_patch: { dry_run: false, user_confirmed_cost: true } }],
    };
  }
  return null;
}

// ─────────────────────────────── Personajes ───────────────────────────────

function composeCharacterPrompt(c: Partial<Character>, medium: string, drawn = false): string {
  const who = `Portrait of ${c.name}${c.role ? `, a ${c.role}` : ""}${c.age ? `, age ${c.age}` : ""}.`;
  const parts = [who];
  if (c.face) parts.push(c.face.endsWith(".") ? c.face : `${c.face}.`);
  if (c.distinctive_trait) parts.push(`${c.distinctive_trait}.`);
  if (c.hair) parts.push(c.hair.endsWith(".") ? c.hair : `${c.hair}.`);
  if (c.build) parts.push(c.build.endsWith(".") ? c.build : `${c.build}.`);
  if (c.wardrobe) parts.push(`Wearing ${c.wardrobe}.`);
  parts.push(drawn ? "Front-facing bust portrait, character design." : "Shot on a 50mm lens, shallow depth of field, front-facing portrait.");
  parts.push(`${medium}.`);
  parts.push(drawn ? "Plain neutral background, even lighting." : "Neutral dark studio background, soft even lighting.");
  return parts.join(" ");
}

/**
 * Prompt de `references/03-personajes.md` para la hoja de referencia. En una serie dibujada (anime,
 * cartoon, 3D…) se cambian los detalles de piel/poros y la cola de cámara por "mismo estilo de dibujo
 * que la referencia": con la jerga fotográfica, la hoja de un personaje anime sale en foto.
 *
 * Con DEDALO_SHEET_NEUTRAL=1 (por defecto): pose neutra, manos vacías y sin accesorios de estado
 * (coronas, armas, objetos de trama o yelmos que se quitan). Esos objetos van como Prop o como
 * continuity_states, nunca en la hoja neutra. La capa o el manto SÍ se conservan: son vestuario, no un
 * accesorio de estado (si un plano la quita, eso va en continuity_states o en un vestuario alternativo).
 * Con DEDALO_SHEET_NEUTRAL=0 se omite esa restricción.
 */
export function characterSheetPrompt(drawn: boolean, outfit?: { wardrobe: string; trait?: string | null } | null): string {
  const neutral = process.env.DEDALO_SHEET_NEUTRAL !== "0";
  const details = drawn
    ? "facial structure, face shape, eye shape and color, hair color and hairstyle, line weight and the " +
      "exact same drawing and coloring style as the reference image. "
    : "facial structure, skin tone, natural imperfections, pore texture, hair color, texture and hairstyle, " +
      "eye color with realistic iris detail, natural moisture and reflections in the eyes. ";
  const tail = drawn
    ? "Same art style as the reference image, character design sheet, turnaround sheet, model sheet, orthographic reference."
    : "Shot on a Hasselblad X2D 100C, photorealistic, ultra-sharp micro-detail, RAW " +
      "photography quality, character design sheet, turnaround sheet, model sheet, orthographic reference.";
  // Vestuario alternativo: la ropa NO es la del retrato. Va en la cláusula y también al principio (el
  // modelo tiende a copiar la ropa de la imagen de referencia). Antes se sustituía una frase del prompt
  // base que ya no existía con la hoja neutra, y las hojas de vestuario salían con la ropa del retrato
  // (Jack Callahan, 22-12-2026).
  const wardrobe = outfit?.wardrobe.trim().replace(/\.$/, "") ?? "";
  const trait = outfit?.trait ? ` and distinctive trait (${outfit.trait.replace(/\.$/, "")})` : "";
  const outfitClause = wardrobe
    ? `The SAME person as in the reference image, with the identical face, skin, hair${trait}, but wearing a ` +
      `different outfit, NOT the clothes of the reference image: ${wardrobe}. Ignore the clothing in the ` +
      "reference image completely; that new outfit, complete and identical in every view. "
    : neutral
      ? "Keep the complete base outfit exactly as in the reference image, including any cape, cloak or hood " +
        "worn over the clothes, identical in every view. "
      : "The exact same outfit and wardrobe, consistent in every single view. ";
  const poseClause = neutral
    ? "Neutral standing pose, arms relaxed at sides, hands empty and visible, no props, no weapons, no headgear " +
      "(crowns, helmets), no held objects. " + outfitClause
    : outfitClause;
  return (
    "A professional character reference sheet of the same character shown in the reference image" +
    (wardrobe ? `, now wearing: ${wardrobe},` : ",") +
    " on a plain white background. Two rows: the top row contains four equally sized head close-ups side by " +
    "side — front view, left profile, right profile and back of the head. The bottom row contains three " +
    "equally sized full-body shots side by side: full-body front view, full-body three-quarter view and " +
    "full-body back view. Reproduce every detail exactly across all panels: " + details + poseClause +
    "Soft, neutral studio lighting, flat and even across all panels, no shadows, no " +
    "color casts and no background elements. Every panel must be perfectly consistent in character, scale " +
    "and lighting. " + tail
  );
}

const CHARACTER_FIELDS = z.object({
  name: z.string(),
  alias: z.string().optional().describe("slug único en minúsculas sin acentos para @menciones; si lo omites, se genera solo del nombre"),
  kind: z
    .enum(["character", "narrator"])
    .optional()
    .describe('"narrator" = voz en off de la serie, SIN retrato ni hoja; úsalo para crear el narrador si la serie lo necesita'),
  gender: z
    .enum(["male", "female"])
    .optional()
    .describe(
      "Sexo del personaje (también del narrador): fíjalo SIEMPRE al crearlo, es la autoridad para elegir su voz de " +
        "catálogo (p. ej. Grok/xai, ver list_provider_voices). Sin esto, se infiere de la ficha y puede fallar o quedar ambiguo.",
    ),
  voice: z
    .object({
      description: z.string().optional().describe("checklist completa en references/03-personajes.md: sexo, edad, tono, timbre, ritmo, energía, idioma+acento regional (siempre), muletillas, emoción base y bajo presión"),
      sample_url: z.string().optional().describe("la fija choose_character_voice; no la escribas a mano salvo corrección puntual"),
      voice_ids: z.record(z.string(), z.string()).optional(),
      sample_text: z.string().optional().describe("texto exacto de la muestra elegida; lo fija choose_character_voice"),
      engine: z.string().optional().describe('motor usado (hoy siempre "voice_design"); lo fija choose_character_voice'),
      generated_at: z.string().optional().describe("fecha ISO de elección de sample_url; lo fija choose_character_voice"),
      design: z
        .object({
          prompt: z.string(),
          text: z.string(),
          previews: z.array(z.object({ generated_voice_id: z.string(), url: z.string(), duration_secs: z.number().nullable() })),
          created_at: z.string(),
          chosen_index: z.number().nullable().optional(),
        })
        .nullable()
        .optional()
        .describe("3 previews temporales de la última design_character_voice; no lo escribas a mano, lo fijan design_character_voice/choose_character_voice"),
    })
    .optional()
    .describe("voz del personaje: descripción libre (canónica) + muestra/IDs reales, que normalmente fijan design_character_voice/choose_character_voice"),
  age: z.number().optional(),
  role: z.string().optional().describe("protagonista, antagonista, secundario… y su función en la trama"),
  personality: z.string().optional().describe("personalidad y deseo, en una frase"),
  face: z.string().optional().describe("forma y tono de piel, ojos, expresión habitual, rasgo distintivo"),
  hair: z.string().optional().describe("color, largo, textura y peinado; barba/bigote si los hay"),
  build: z.string().optional().describe("altura aproximada, constitución"),
  wardrobe: z.string().optional().describe("prenda por prenda, con tejidos y colores: vestuario por defecto"),
  distinctive_trait: z.string().optional().describe("rasgo que ancla la identidad visual (cicatriz, lunar, pecas…)"),
  wardrobe_variants: z
    .array(
      z.object({
        name: z.string().describe("nombre corto y único del vestuario: 'Traje', 'Armadura', 'Gala'… (no 'default')"),
        wardrobe: z.string().describe("prenda por prenda, con tejidos y colores, como el vestuario por defecto"),
      }),
    )
    .optional()
    .describe(
      "Vestuarios ALTERNATIVOS del personaje (el por defecto va en `wardrobe`). Un mismo personaje, nunca " +
        "duplicados tipo max_armadura. Cada uno tendrá su propia hoja (generate_character_sheet con " +
        "wardrobe_variant_name). En update_character se añaden o actualizan por nombre; no borran los demás.",
    ),
  voice_description: z.string().optional().describe("cómo habla: grave, rápida, susurrante, acento…"),
  locked_prompt: z
    .string()
    .optional()
    .describe("Prompt bloqueado EN INGLÉS, un párrafo, según references/03-personajes.md. Si se omite, se compone uno a partir de la ficha."),
  description: z.string().optional().describe("biblia libre adicional (opcional; los campos de arriba son preferibles)"),
});

type WardrobeVariant = NonNullable<Character["wardrobe_variants"]>[number];

/** Nombres reservados para el vestuario por defecto (ver `DEFAULT_LOOK` en production.ts). */
const RESERVED_LOOKS = new Set(["default", "por defecto", ""]);

/** Accesorios de estado que no deben ir en la hoja neutra: objetos de trama, armamento, vestuario que se quita. */
const STATE_ACCESSORIES = [
  "corona", "crown", "tiara", "diadema",
  "espada", "sword", "arco", "bow", "escudo", "shield", "arma", "weapon",
  "yelmo", "casco", "helmet",
  "báculo", "bastón", "staff", "cetro", "scepter",
];

/**
 * Detecta si la ficha de un personaje menciona algún accesorio de estado (coronas, armas, capas…).
 * Devuelve null si no encuentra nada o una nota de aviso si detecta alguno.
 */
function detectStateAccessories(character: Partial<Character>): string | null {
  const fields = [
    character.wardrobe ?? "",
    character.distinctive_trait ?? "",
    character.description ?? "",
  ].join(" ").toLowerCase();
  const found = STATE_ACCESSORIES.filter((word) => fields.includes(word.toLowerCase()));
  if (found.length === 0) return null;
  return `⚠️ La ficha menciona ${found.join(", ")}: si es un accesorio de estado (corona, arma, cetro…), no lo incluyas en la hoja neutra. Va como Prop o como continuity_states en el plano. Con DEDALO_SHEET_NEUTRAL=0 se mantiene el comportamiento anterior.`;
}

/**
 * Añade o actualiza vestuarios alternativos por nombre, conservando la hoja ya generada. Devuelve la
 * lista resultante y avisos (nombres reservados, hojas hechas con una descripción anterior).
 */
function mergeWardrobeVariants(
  existing: WardrobeVariant[],
  incoming: { name: string; wardrobe: string }[],
  remove: string[] = [],
): { variants: WardrobeVariant[]; notes: string[] } {
  const norm = (x: string) => x.trim().toLowerCase();
  const removeSet = new Set(remove.map(norm));
  const variants = existing.filter((v) => !removeSet.has(norm(v.name)));
  const notes: string[] = [];
  for (const v of incoming) {
    const name = v.name.trim();
    if (RESERVED_LOOKS.has(norm(name))) {
      notes.push(`"${v.name}" es un nombre reservado: el vestuario por defecto va en el campo wardrobe.`);
      continue;
    }
    const idx = variants.findIndex((x) => norm(x.name) === norm(name));
    if (idx >= 0) {
      const prev = variants[idx];
      if (prev.sheet_url && prev.wardrobe.trim() !== v.wardrobe.trim()) {
        notes.push(`La hoja de "${prev.name}" se hizo con la descripción anterior: regenérala si el cambio es visible.`);
      }
      variants[idx] = { ...prev, wardrobe: v.wardrobe };
    } else {
      variants.push({ name, wardrobe: v.wardrobe, sheet_url: null });
    }
  }
  return { variants, notes };
}

export const CHARACTER_TOOLS: ToolDef[] = [
  def({
    name: "create_character",
    description:
      "Crea un personaje con su ficha (rol, edad, personalidad, rostro, pelo, complexión, vestuario, " +
      "rasgo distintivo, voz) y su prompt bloqueado. Lee `references/03-personajes.md` antes del primer " +
      "personaje. Tras crearlo, ofrece generar su retrato con generate_character_portrait (tiene coste).",
    schema: CHARACTER_FIELDS,
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      const kind = i.kind ?? "character";
      // El narrador no tiene identidad visual: sin locked_prompt a menos que se dé explícitamente.
      const locked_prompt = i.locked_prompt ?? (kind === "narrator" ? null : composeCharacterPrompt(i, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec)));
      const existingAliases = await loadAliasIndex(ctx, sid);
      const aliasResult = resolveAlias(i.alias, i.name, existingAliases);
      if ("error" in aliasResult) return `⚠️ ${aliasResult.error} No he creado el personaje: omite alias para que se genere solo, o elige otro.`;
      const { wardrobe_variants, ...fields } = i;
      const merged = mergeWardrobeVariants([], wardrobe_variants ?? []);
      const c = await ctx.repo.createCharacter({
        series_id: sid, ...fields, kind, voice: i.voice ?? null, alias: aliasResult.alias, locked_prompt,
        wardrobe_variants: merged.variants.length ? merged.variants : null,
      });
      ctx.emit({ type: "patch", seriesId: sid });
      const looks = merged.variants.length ? ` Vestuarios alternativos: ${merged.variants.map((v) => v.name).join(", ")} (cada uno necesitará su hoja).` : "";
      const notes = merged.notes.length ? `\n⚠️ ${merged.notes.join("\n⚠️ ")}` : "";
      if (kind === "narrator") {
        return `Personaje creado: ${c.name} (id ${c.id}, alias @${c.alias}). Es narrador: sin retrato ni hoja, por diseño.${looks}${notes}`;
      }
      return `Personaje creado: ${c.name} (id ${c.id}, alias @${c.alias}). Prompt bloqueado guardado.${looks} Ofrece generar su retrato con generate_character_portrait (tiene coste, pide aprobación).${notes}`;
    },
  }),

  def({
    name: "update_character",
    description:
      "Actualiza la ficha de un personaje (nombre, edad, rol, personalidad, rostro, pelo, complexión, " +
      "vestuario por defecto, vestuarios alternativos, rasgo distintivo, voz, prompt bloqueado).",
    schema: CHARACTER_FIELDS.partial().extend({
      character_id: z.string(),
      remove_wardrobe_variants: z.array(z.string()).optional().describe("nombres de vestuarios alternativos a eliminar (con su hoja)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { character_id, wardrobe_variants, remove_wardrobe_variants, ...patch } = i;
      let notes: string[] = [];
      const fullPatch: Partial<Character> = { ...patch };
      if (patch.alias !== undefined) {
        const existingAliases = await loadAliasIndex(ctx, sid);
        const validated = validateAlias(patch.alias, existingAliases, character_id);
        if (!validated.ok) return `⚠️ ${validated.error} No he tocado el alias actual.`;
        fullPatch.alias = validated.alias;
      }
      if (wardrobe_variants !== undefined || remove_wardrobe_variants?.length) {
        const current = (await ctx.repo.listCharacters(sid)).find((x) => x.id === character_id);
        if (!current) return `No existe el personaje ${character_id}.`;
        const merged = mergeWardrobeVariants(current.wardrobe_variants ?? [], wardrobe_variants ?? [], remove_wardrobe_variants ?? []);
        fullPatch.wardrobe_variants = merged.variants.length ? merged.variants : null;
        notes = merged.notes;
      }
      const c = await ctx.repo.updateCharacter(character_id, fullPatch);
      ctx.emit({ type: "patch", seriesId: sid });
      const looks = c.wardrobe_variants?.length
        ? ` Vestuarios alternativos: ${c.wardrobe_variants.map((v) => `${v.name}${v.sheet_url ? "" : " (sin hoja)"}`).join(", ")}.`
        : "";
      const aliasNote = patch.alias !== undefined ? ` (alias: @${c.alias})` : "";
      return `Personaje actualizado: ${c.name}${aliasNote}.${looks}${notes.length ? `\n⚠️ ${notes.join("\n⚠️ ")}` : ""}`;
    },
  }),

  def({
    name: "delete_character",
    description: "Elimina un personaje de la serie activa.",
    schema: z.object({ character_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      await ctx.repo.deleteCharacter(i.character_id);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Personaje eliminado.";
    },
  }),

  def({
    name: "generate_character_portrait",
    description:
      "💰 Genera el RETRATO (imagen maestra) de un personaje con su prompt bloqueado. Nano Banana, 2K, " +
      "TextToImage. Cuesta dinero real y queda auditado: pide aprobación al usuario antes de llamarla. " +
      "Muestra el resultado y ajusta el prompt hasta que lo apruebe, antes de generar la hoja.",
    schema: z.object({ character_id: z.string(), ...ELEMENT_IMAGE_CONFIRM_SCHEMA }),
    async run(i, ctx) {
      return outcomeToText(await runGenerateCharacterPortrait(i, ctx), "generate_character_portrait");
    },
    async runStructured(i, ctx) {
      return runGenerateCharacterPortrait(i, ctx);
    },
  }),

  def({
    name: "generate_character_sheet",
    description:
      "💰 Genera la HOJA DE REFERENCIA de un personaje (varios ángulos en un panel) usando su RETRATO " +
      "como imagen de entrada (ImageToImage, Nano Banana, 2K). Rehúsa si el personaje aún no tiene retrato: " +
      "genéralo antes con generate_character_portrait. Sin wardrobe_variant_name genera la hoja del " +
      "vestuario por defecto; con él, la hoja de ESE vestuario alternativo (misma cara, desde el retrato), " +
      "que se guarda aparte y no sustituye a la por defecto. Una llamada por vestuario. Cuesta dinero real: pide aprobación.",
    schema: z.object({
      character_id: z.string(),
      wardrobe_variant_name: z.string().optional().describe("nombre del vestuario alternativo de la ficha, p. ej. 'Armadura' (si se omite, genera la hoja por defecto)"),
      wardrobe_variant_description: z.string().optional().describe("vestuario de la variante, solo si aún no está en la ficha (mejor añádelo antes con update_character)"),
      ...ELEMENT_IMAGE_CONFIRM_SCHEMA,
    }),
    async run(i, ctx) {
      return outcomeToText(await runGenerateCharacterSheet(i, ctx), "generate_character_sheet");
    },
    async runStructured(i, ctx) {
      return runGenerateCharacterSheet(i, ctx);
    },
  }),
];

async function runGenerateCharacterPortrait(
  i: { character_id: string; dry_run?: boolean; user_confirmed_cost?: boolean },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };
  let lockedPrompt = c.locked_prompt;
  if (!lockedPrompt) {
    const series = await ctx.repo.getSeries(sid);
    lockedPrompt = composeCharacterPrompt(c, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec));
    await ctx.repo.updateCharacter(c.id, { locked_prompt: lockedPrompt });
  }
  const gate = elementImageGate(ctx, i, "Generar retrato");
  if (gate) return gate;
  const job = await createElementImageJob(ctx, sid, { entity: "character", id: c.id, field: "portrait_url", prompt: lockedPrompt, aspectRatio: "3:4", label: `Retrato de ${c.name}` });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Retrato de ${c.name} encolado (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguelo con wait_for_jobs antes de enseñarlo.`,
    cost_usd: ELEMENT_IMAGE_COST,
    data: { job_ids: [job.id] },
  };
}

async function runGenerateCharacterSheet(
  i: {
    character_id: string;
    wardrobe_variant_name?: string;
    wardrobe_variant_description?: string;
    dry_run?: boolean;
    user_confirmed_cost?: boolean;
  },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };
  if (!c.portrait_url) {
    return {
      status: "blocked",
      code: "no_portrait",
      message: `${c.name} todavía no tiene retrato. Genera primero el retrato con generate_character_portrait y, cuando esté aprobado, vuelve a llamar a esta tool.`,
    };
  }

  const series = await ctx.repo.getSeries(sid);
  const drawnStyle = isDrawn(series?.visual_style_spec);
  let prompt = characterSheetPrompt(drawnStyle);
  let variantName: string | null = null;
  let variantsPatch: WardrobeVariant[] | null = null;
  if (i.wardrobe_variant_name) {
    if (RESERVED_LOOKS.has(i.wardrobe_variant_name.trim().toLowerCase())) {
      return { status: "error", message: `"${i.wardrobe_variant_name}" es el vestuario por defecto: llama sin wardrobe_variant_name.` };
    }
    const incoming = i.wardrobe_variant_description
      ? [{ name: i.wardrobe_variant_name, wardrobe: i.wardrobe_variant_description }]
      : [];
    const merged = mergeWardrobeVariants(c.wardrobe_variants ?? [], incoming);
    const variant = merged.variants.find((v) => v.name.trim().toLowerCase() === i.wardrobe_variant_name!.trim().toLowerCase());
    if (!variant || !variant.wardrobe.trim()) {
      return {
        status: "blocked",
        code: "wardrobe_not_described",
        message: `${c.name} no tiene el vestuario "${i.wardrobe_variant_name}" descrito en su ficha. Añádelo con update_character (wardrobe_variants) y vuelve a llamar.`,
      };
    }
    if (incoming.length) variantsPatch = merged.variants;
    variantName = variant.name;
    prompt = characterSheetPrompt(drawnStyle, { wardrobe: variant.wardrobe, trait: c.distinctive_trait });
  }

  // Detecta accesorios de estado en la ficha y avisa si los encuentra (solo con DEDALO_SHEET_NEUTRAL=1).
  const warnings: string[] = [];
  const accessoryNote = process.env.DEDALO_SHEET_NEUTRAL !== "0" ? detectStateAccessories(c) : null;
  if (accessoryNote) warnings.push(accessoryNote);

  const gate = elementImageGate(ctx, i, variantName ? `Generar hoja «${variantName}»` : "Generar hoja", warnings);
  if (gate) return gate;

  if (variantsPatch) await ctx.repo.updateCharacter(c.id, { wardrobe_variants: variantsPatch });
  const job = await createElementImageJob(ctx, sid, {
    entity: "character", id: c.id, field: "sheet_url", prompt, masterImageUrl: c.portrait_url, aspectRatio: "16:9",
    wardrobeVariant: variantName,
    label: variantName ? `Hoja de ${c.name} (${variantName})` : `Hoja de ${c.name}`,
  });
  ctx.emit({ type: "patch", seriesId: sid });
  const baseMessage = variantName
    ? `Hoja del vestuario "${variantName}" de ${c.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Se guarda aparte: la hoja por defecto no cambia.`
    : `Hoja de referencia de ${c.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Al guardarse, se copia también a base_image_url.`;
  const message = accessoryNote ? `${baseMessage}\n${accessoryNote}` : baseMessage;
  return { status: "ok", message, cost_usd: ELEMENT_IMAGE_COST, data: { job_ids: [job.id] } };
}

// ──────────────────────────────── Localización ────────────────────────────

function composeLocationPrompt(l: Partial<SeriesLocation>, medium: string, drawn = false): string {
  const parts = [drawn ? "Wide establishing background shot of" : "Cinematic wide establishing shot of"];
  parts.push(`${l.name ?? "the location"}${l.description ? `: ${l.description}` : ""}.`);
  if (l.fixed_elements) parts.push(`${l.fixed_elements}.`);
  if (l.default_light) parts.push(`${l.default_light}.`);
  if (l.atmosphere) parts.push(`${l.atmosphere}.`);
  if (l.era_state) parts.push(`${l.era_state}.`);
  parts.push("Empty room with no people.");
  parts.push(drawn ? `${medium}.` : `${medium}, 35mm.`);
  return parts.join(" ");
}

/** Prompt de `references/04-localizaciones.md` para la hoja de referencia (cola según el estilo). */
function locationSheetPrompt(drawn: boolean): string {
  return drawn
    ? LOCATION_SHEET_PROMPT.replace("cinematic film still quality.", "in the exact same art style as the reference image.")
    : LOCATION_SHEET_PROMPT;
}

const LOCATION_SHEET_PROMPT =
  "A professional location reference sheet of the exact same place shown in the reference image. A grid " +
  "of six equally sized panels of the same empty location, with no people: wide establishing view, " +
  "reverse angle looking back from the opposite side, left side view, right side view, a medium shot of " +
  "its key feature, and a close detail of its main materials and textures. Reproduce every element " +
  "exactly across all panels: architecture, layout, furniture, props, materials, colors and lighting. " +
  "Same time of day and the same light sources in every panel. Every panel must be perfectly consistent " +
  "in place, scale and lighting. Location scouting sheet, environment design sheet, cinematic film " +
  "still quality.";

const LOCATION_FIELDS = z.object({
  name: z.string(),
  alias: z.string().optional().describe("slug único en minúsculas sin acentos para @menciones; si lo omites, se genera solo del nombre"),
  description: z.string().optional().describe("arquitectura, materiales, mobiliario y atrezo fijo, tamaño del espacio"),
  kind: z.enum(["interior", "exterior"]).optional(),
  era_state: z.string().optional().describe("época y estado: nuevo, decadente, abandonado…"),
  default_light: z.string().optional().describe("hora del día, fuentes de luz, temperatura"),
  atmosphere: z.string().optional().describe("niebla, polvo, humedad, sonido ambiente característico"),
  fixed_elements: z.string().optional().describe("lo que debe estar siempre en su sitio"),
  layout: z
    .string()
    .optional()
    .describe(
      "Disposición fija, UNA frase de ≤ 30 palabras sacada de su hoja (mírala): dónde está cada cosa respecto a " +
        "las demás («puerta metálica en la pared opuesta a la ventana redonda; mesa de cobre delante de la ventana; " +
        "estanterías a la izquierda»). Se pega a la referencia del lugar en cada clip: los planos y el eje no la contradicen.",
    ),
  locked_prompt: z
    .string()
    .optional()
    .describe("Prompt bloqueado EN INGLÉS, un párrafo, según references/04-localizaciones.md. Si se omite, se compone uno a partir de la ficha."),
});

export const LOCATION_TOOLS: ToolDef[] = [
  def({
    name: "create_location",
    description:
      "Crea una localización (tipo, descripción, época y estado, luz, atmósfera, elementos fijos) y su " +
      "prompt bloqueado. Un edificio no es una localización: salón, cocina, sótano… son localizaciones " +
      "distintas. Lee `references/04-localizaciones.md`.",
    schema: LOCATION_FIELDS,
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      const locked_prompt = i.locked_prompt ?? composeLocationPrompt(i, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec));
      const existingAliases = await loadAliasIndex(ctx, sid);
      const aliasResult = resolveAlias(i.alias, i.name, existingAliases);
      if ("error" in aliasResult) return `⚠️ ${aliasResult.error} No he creado la localización: omite alias para que se genere solo, o elige otro.`;
      const l = await ctx.repo.createLocation({ series_id: sid, ...i, alias: aliasResult.alias, locked_prompt });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Localización creada: ${l.name} (id ${l.id}, alias @${l.alias}). Prompt bloqueado guardado. Ofrece generar su imagen con generate_location_image (tiene coste, pide aprobación).`;
    },
  }),

  def({
    name: "update_location",
    description: "Actualiza la ficha de una localización (nombre, tipo, descripción, época/estado, luz, atmósfera, elementos fijos, prompt bloqueado).",
    schema: LOCATION_FIELDS.partial().extend({ location_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { location_id, ...patch } = i;
      if (patch.alias !== undefined) {
        const existingAliases = await loadAliasIndex(ctx, sid);
        const validated = validateAlias(patch.alias, existingAliases, location_id);
        if (!validated.ok) return `⚠️ ${validated.error} No he tocado el alias actual.`;
        patch.alias = validated.alias;
      }
      const l = await ctx.repo.updateLocation(location_id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      const aliasNote = patch.alias !== undefined ? ` (alias: @${l.alias})` : "";
      return `Localización actualizada: ${l.name}${aliasNote}.`;
    },
  }),

  def({
    name: "delete_location",
    description: "Elimina una localización de la serie activa.",
    schema: z.object({ location_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      await ctx.repo.deleteLocation(i.location_id);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Localización eliminada.";
    },
  }),

  def({
    name: "generate_location_image",
    description:
      "💰 Genera la IMAGEN MAESTRA de una localización con su prompt bloqueado. Nano Banana, 2K, " +
      "TextToImage. Sin personajes: debe quedar vacía para servir de fondo. Cuesta dinero real: pide aprobación.",
    schema: z.object({ location_id: z.string(), ...ELEMENT_IMAGE_CONFIRM_SCHEMA }),
    async run(i, ctx) {
      return outcomeToText(await runGenerateLocationImage(i, ctx), "generate_location_image");
    },
    async runStructured(i, ctx) {
      return runGenerateLocationImage(i, ctx);
    },
  }),

  def({
    name: "generate_location_sheet",
    description:
      "💰 Genera la HOJA DE REFERENCIA de una localización (seis ángulos) usando la imagen maestra como " +
      "entrada. Rehúsa si la localización aún no tiene imagen maestra: genérala antes con " +
      "generate_location_image. Cuesta dinero real: pide aprobación.",
    schema: z.object({ location_id: z.string(), ...ELEMENT_IMAGE_CONFIRM_SCHEMA }),
    async run(i, ctx) {
      return outcomeToText(await runGenerateLocationSheet(i, ctx), "generate_location_sheet");
    },
    async runStructured(i, ctx) {
      return runGenerateLocationSheet(i, ctx);
    },
  }),
];

async function runGenerateLocationImage(
  i: { location_id: string; dry_run?: boolean; user_confirmed_cost?: boolean },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const locs = await ctx.repo.listLocations(sid);
  const l = locs.find((x) => x.id === i.location_id);
  if (!l) return { status: "error", message: `No existe la localización ${i.location_id}.` };
  let lockedPrompt = l.locked_prompt;
  if (!lockedPrompt) {
    const series = await ctx.repo.getSeries(sid);
    lockedPrompt = composeLocationPrompt(l, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec));
    await ctx.repo.updateLocation(l.id, { locked_prompt: lockedPrompt });
  }
  const gate = elementImageGate(ctx, i, "Generar imagen");
  if (gate) return gate;
  const job = await createElementImageJob(ctx, sid, { entity: "location", id: l.id, field: "image_url", prompt: lockedPrompt, aspectRatio: "16:9", label: `Imagen de ${l.name}` });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Imagen maestra de ${l.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguela con wait_for_jobs antes de enseñarla.`,
    cost_usd: ELEMENT_IMAGE_COST,
    data: { job_ids: [job.id] },
  };
}

async function runGenerateLocationSheet(
  i: { location_id: string; dry_run?: boolean; user_confirmed_cost?: boolean },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const locs = await ctx.repo.listLocations(sid);
  const l = locs.find((x) => x.id === i.location_id);
  if (!l) return { status: "error", message: `No existe la localización ${i.location_id}.` };
  if (!l.image_url) {
    return {
      status: "blocked",
      code: "no_master_image",
      message: `${l.name} todavía no tiene imagen maestra. Genérala primero con generate_location_image y, cuando esté aprobada, vuelve a llamar a esta tool.`,
    };
  }
  const gate = elementImageGate(ctx, i, "Generar hoja");
  if (gate) return gate;
  const series = await ctx.repo.getSeries(sid);
  const job = await createElementImageJob(ctx, sid, { entity: "location", id: l.id, field: "sheet_url", prompt: locationSheetPrompt(isDrawn(series?.visual_style_spec)), masterImageUrl: l.image_url, aspectRatio: "16:9", label: `Hoja de ${l.name}` });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Hoja de referencia de ${l.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguela con wait_for_jobs antes de enseñarla.`,
    cost_usd: ELEMENT_IMAGE_COST,
    data: { job_ids: [job.id] },
  };
}

// ──────────────────────────────────── Objetos ──────────────────────────────

function composePropPrompt(p: Partial<Prop>, medium: string, drawn = false): string {
  const parts = [`${drawn ? "Object design of" : "Product photo of"} ${p.name ?? "the object"}${p.shape_size ? `, ${p.shape_size}` : ""}.`];
  if (p.materials) parts.push(`${p.materials}.`);
  if (p.distinctive_trait) parts.push(`${p.distinctive_trait}.`);
  if (p.state) parts.push(`${p.state}.`);
  parts.push("On a neutral grey studio background, soft even studio lighting.");
  parts.push(drawn ? `${medium}.` : `${medium}, ultra-detailed texture, 100mm macro lens.`);
  return parts.join(" ");
}

/** Prompt EXACTO de `references/05-objetos.md` para la hoja de referencia. */
const PROP_SHEET_PROMPT =
  "A professional object reference sheet of the exact same object shown in the reference image, on a " +
  "plain white background. Six equally sized panels: front view, back view, left side view, top view, " +
  "a close-up of its most distinctive detail, and the object held in a human hand to show its real " +
  "scale. Reproduce every detail exactly across all panels: shape, proportions, materials, colors, " +
  "surface wear, labels and markings. Soft, neutral studio lighting, flat and even across all panels, " +
  "no shadows and no background elements. Every panel must be perfectly consistent in object, scale " +
  "and lighting. Product design sheet, orthographic reference, ultra-sharp detail.";

function propSheetPrompt(drawn: boolean): string {
  return drawn ? `${PROP_SHEET_PROMPT} Same art style as the reference image.` : PROP_SHEET_PROMPT;
}

const PROP_FIELDS = z.object({
  name: z.string(),
  alias: z.string().optional().describe("slug único en minúsculas sin acentos para @menciones; si lo omites, se genera solo del nombre"),
  plot_role: z.string().optional().describe("por qué importa (es la pista 2, es el arma, es el regalo)"),
  shape_size: z.string().optional().describe("dimensiones aproximadas y escala respecto a una mano o persona"),
  materials: z.string().optional().describe("materiales y colores, con acabado"),
  distinctive_trait: z.string().optional().describe("lo que lo hace único"),
  state: z.string().optional().describe("nuevo, gastado, roto… y si cambia durante la historia"),
  locked_prompt: z
    .string()
    .optional()
    .describe("Prompt bloqueado EN INGLÉS, un párrafo, según references/05-objetos.md. Si se omite, se compone uno a partir de la ficha."),
});

export const PROP_TOOLS: ToolDef[] = [
  def({
    name: "create_prop",
    description:
      "Crea un objeto clave de la trama (función en la trama, forma y tamaño, materiales, rasgo " +
      "distintivo, estado) y su prompt bloqueado. Es un paso opcional: solo objetos que son pista, " +
      "aparecen en varios episodios o salen en primer plano. Lee `references/05-objetos.md`.",
    schema: PROP_FIELDS,
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      const locked_prompt = i.locked_prompt ?? composePropPrompt(i, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec));
      const existingAliases = await loadAliasIndex(ctx, sid);
      const aliasResult = resolveAlias(i.alias, i.name, existingAliases);
      if ("error" in aliasResult) return `⚠️ ${aliasResult.error} No he creado el objeto: omite alias para que se genere solo, o elige otro.`;
      const p = await ctx.repo.createProp({ series_id: sid, ...i, alias: aliasResult.alias, locked_prompt });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Objeto creado: ${p.name} (id ${p.id}, alias @${p.alias}). Prompt bloqueado guardado. Ofrece generar su imagen con generate_prop_image (tiene coste, pide aprobación).`;
    },
  }),

  def({
    name: "update_prop",
    description: "Actualiza la ficha de un objeto (nombre, función en la trama, forma/tamaño, materiales, rasgo distintivo, estado, prompt bloqueado).",
    schema: PROP_FIELDS.partial().extend({ prop_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { prop_id, ...patch } = i;
      if (patch.alias !== undefined) {
        const existingAliases = await loadAliasIndex(ctx, sid);
        const validated = validateAlias(patch.alias, existingAliases, prop_id);
        if (!validated.ok) return `⚠️ ${validated.error} No he tocado el alias actual.`;
        patch.alias = validated.alias;
      }
      const p = await ctx.repo.updateProp(prop_id, patch);
      ctx.emit({ type: "patch", seriesId: sid });
      const aliasNote = patch.alias !== undefined ? ` (alias: @${p.alias})` : "";
      return `Objeto actualizado: ${p.name}${aliasNote}.`;
    },
  }),

  def({
    name: "delete_prop",
    description: "Elimina un objeto de la serie activa.",
    schema: z.object({ prop_id: z.string() }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      await ctx.repo.deleteProp(i.prop_id);
      ctx.emit({ type: "patch", seriesId: sid });
      return "Objeto eliminado.";
    },
  }),

  def({
    name: "generate_prop_image",
    description:
      "💰 Genera la IMAGEN MAESTRA (foto de producto) de un objeto con su prompt bloqueado. Nano Banana, " +
      "2K, TextToImage. Cuesta dinero real: pide aprobación.",
    schema: z.object({ prop_id: z.string(), ...ELEMENT_IMAGE_CONFIRM_SCHEMA }),
    async run(i, ctx) {
      return outcomeToText(await runGeneratePropImage(i, ctx), "generate_prop_image");
    },
    async runStructured(i, ctx) {
      return runGeneratePropImage(i, ctx);
    },
  }),

  def({
    name: "generate_prop_sheet",
    description:
      "💰 Genera la HOJA DE REFERENCIA de un objeto (seis vistas) usando la imagen maestra como entrada. " +
      "Rehúsa si el objeto aún no tiene imagen maestra: genérala antes con generate_prop_image. Cuesta " +
      "dinero real: pide aprobación.",
    schema: z.object({ prop_id: z.string(), ...ELEMENT_IMAGE_CONFIRM_SCHEMA }),
    async run(i, ctx) {
      return outcomeToText(await runGeneratePropSheet(i, ctx), "generate_prop_sheet");
    },
    async runStructured(i, ctx) {
      return runGeneratePropSheet(i, ctx);
    },
  }),
];

async function runGeneratePropImage(
  i: { prop_id: string; dry_run?: boolean; user_confirmed_cost?: boolean },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const props = await ctx.repo.listProps(sid);
  const p = props.find((x) => x.id === i.prop_id);
  if (!p) return { status: "error", message: `No existe el objeto ${i.prop_id}.` };
  let lockedPrompt = p.locked_prompt;
  if (!lockedPrompt) {
    const series = await ctx.repo.getSeries(sid);
    lockedPrompt = composePropPrompt(p, mediumOf(series?.visual_style_spec), isDrawn(series?.visual_style_spec));
    await ctx.repo.updateProp(p.id, { locked_prompt: lockedPrompt });
  }
  const gate = elementImageGate(ctx, i, "Generar imagen");
  if (gate) return gate;
  const job = await createElementImageJob(ctx, sid, { entity: "prop", id: p.id, field: "image_url", prompt: lockedPrompt, aspectRatio: "1:1", label: `Imagen de ${p.name}` });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Imagen maestra de ${p.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguela con wait_for_jobs antes de enseñarla.`,
    cost_usd: ELEMENT_IMAGE_COST,
    data: { job_ids: [job.id] },
  };
}

async function runGeneratePropSheet(
  i: { prop_id: string; dry_run?: boolean; user_confirmed_cost?: boolean },
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const props = await ctx.repo.listProps(sid);
  const p = props.find((x) => x.id === i.prop_id);
  if (!p) return { status: "error", message: `No existe el objeto ${i.prop_id}.` };
  if (!p.image_url) {
    return {
      status: "blocked",
      code: "no_master_image",
      message: `${p.name} todavía no tiene imagen maestra. Genérala primero con generate_prop_image y, cuando esté aprobada, vuelve a llamar a esta tool.`,
    };
  }
  const gate = elementImageGate(ctx, i, "Generar hoja");
  if (gate) return gate;
  const series = await ctx.repo.getSeries(sid);
  const job = await createElementImageJob(ctx, sid, { entity: "prop", id: p.id, field: "sheet_url", prompt: propSheetPrompt(isDrawn(series?.visual_style_spec)), masterImageUrl: p.image_url, aspectRatio: "4:3", label: `Hoja de ${p.name}` });
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Hoja de referencia de ${p.name} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguela con wait_for_jobs antes de enseñarla.`,
    cost_usd: ELEMENT_IMAGE_COST,
    data: { job_ids: [job.id] },
  };
}

// ──────────────────────────────── Reiluminar ────────────────────────────────

export const RELIGHT_TOOLS: ToolDef[] = [
  def({
    name: "relight_image",
    description:
      "💰 Reilumina una imagen ya generada de un personaje, localización u objeto SIN cambiar su " +
      "composición (IC-Light v2), cuando solo falla la luz. Opcional: verifica primero que el modelo esté " +
      "disponible en el catálogo de Vulcano. Cuesta dinero real: pide aprobación.",
    schema: z.object({
      entity: z.enum(["character", "location", "prop"]),
      id: z.string(),
      field: z.enum(["portrait_url", "sheet_url", "image_url"]),
      light_prompt: z.string().describe("descripción de la nueva luz deseada, p.ej. 'warm late-afternoon light from camera left'"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      let currentUrl: string | null | undefined;
      if (i.entity === "character") currentUrl = (await ctx.repo.listCharacters(sid)).find((c) => c.id === i.id)?.[i.field as "portrait_url" | "sheet_url"];
      if (i.entity === "location") currentUrl = (await ctx.repo.listLocations(sid)).find((l) => l.id === i.id)?.[i.field as "image_url" | "sheet_url"];
      if (i.entity === "prop") currentUrl = (await ctx.repo.listProps(sid)).find((p) => p.id === i.id)?.[i.field as "image_url" | "sheet_url"];
      if (!currentUrl) return `No hay ninguna imagen en ${i.entity}.${i.field} todavía: genérala primero.`;
      if (ELEMENT_IMAGE_COST > budgetCap()) return `⚠️ Coste ($${ELEMENT_IMAGE_COST.toFixed(3)}) supera el cap ($${budgetCap()}).`;
      // IC-Light v2 no está confirmado en el catálogo de Vulcano accesible por Dédalo hoy: se encola
      // igualmente con el modelo de elementos (Nano Banana i2i) pidiendo SOLO el cambio de luz, mismo
      // encuadre. Si el proveedor real resulta no soportarlo, el job fallará con un error claro del tick.
      const job = await createElementImageJob(ctx, sid, {
        entity: i.entity,
        id: i.id,
        field: i.field,
        prompt: `Relight this exact image, keeping the same composition, framing, subject pose and background unchanged. New lighting: ${i.light_prompt}.`,
        masterImageUrl: currentUrl,
        label: `Reiluminación de ${i.entity}.${i.field}`,
      });
      ctx.emit({ type: "patch", seriesId: sid });
      return appendJobsMarker(`✅ Reiluminación de ${i.entity}.${i.field} encolada (job ${job.id}, coste ~$${ELEMENT_IMAGE_COST.toFixed(3)}). Síguela con wait_for_jobs; si el modelo de reiluminado no está disponible en el proveedor, el job fallará con un error.`, { job_ids: [job.id] });
    },
  }),
];
