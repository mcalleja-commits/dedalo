/**
 * Paso 2 · Estilo visual. Ver `skills/micro-series/references/02-estilo-visual.md`.
 */
import { z } from "zod";
import { readFile } from "fs/promises";
import path from "path";
import type { VisualStyleSpec } from "@/lib/types";
import { def, needSeries, type ToolDef } from "./shared";

/** Ficha ya analizada de un estilo del catálogo (mismos campos que VisualStyleSpec, en inglés). */
export interface CatalogStyleAnalysis {
  medium: string;
  palette: string;
  light: string;
  texture: string;
  references: string;
  identity: string;
  era_world?: string;
  avoid?: string;
  analyzed_at?: string;
}

/**
 * Entrada del catálogo. Lo genera `scripts/visual-styles/build-catalog.mjs` (fotograma de muestra +
 * miniatura + análisis con el mismo prompt que `analyze_visual_style`).
 */
export interface VisualStyleCatalogEntry {
  id: string;
  name: string;
  medium: string;
  description: string;
  image_url: string | null;
  thumb_url?: string | null;
  analyze?: CatalogStyleAnalysis | null;
}

const CATALOG_PATH = path.join(process.cwd(), "skills", "micro-series", "assets", "visual-styles.json");

export async function loadCatalog(): Promise<VisualStyleCatalogEntry[]> {
  const raw = await readFile(CATALOG_PATH, "utf8");
  return JSON.parse(raw) as VisualStyleCatalogEntry[];
}

/** Busca un estilo por id, por nombre (sin distinguir mayúsculas) o por su imagen. */
function findStyle(catalog: VisualStyleCatalogEntry[], key?: string | null): VisualStyleCatalogEntry | undefined {
  if (!key) return undefined;
  const k = key.trim().toLowerCase();
  return catalog.find(
    (e) => e.id === k || e.name.toLowerCase() === k || e.image_url === key || e.thumb_url === key,
  );
}

/**
 * Opciones de la cuadrícula de estilos (evento `options` con variant "styles"). Se usa al mostrarla
 * en vivo y al reconstruir el historial, para que ambos coincidan. Los recomendados van primero.
 */
export async function buildStylePickerOptions(input: { question?: string; recommended_ids?: string[] }) {
  const catalog = (await loadCatalog()).filter((e) => e.thumb_url || e.image_url);
  const rec = (input.recommended_ids ?? []).map((id) => id.trim().toLowerCase());
  const ordered = [
    ...rec.map((id) => catalog.find((e) => e.id === id)).filter((e): e is VisualStyleCatalogEntry => !!e),
    ...catalog.filter((e) => !rec.includes(e.id)),
  ];
  return {
    question: input.question?.trim() || "Elige el estilo visual de la serie",
    options: ordered.map((e) => ({
      label: e.name,
      description: rec.includes(e.id) ? `Recomendado · ${e.description}` : e.description,
      image_url: e.thumb_url ?? e.image_url ?? undefined,
    })),
    variant: "styles" as const,
  };
}

/** Prompt EXACTO de `references/02-estilo-visual.md` §3, con el tono de la serie inyectado. */
export function buildStyleAnalysisPrompt(tone: string): string {
  return (
    "Define el estilo visual de esta imagen. Indica la paleta de colores (de 3-4 colores), la calidad " +
    "de la luz, la textura, dos o tres películas o directores de fotografía de referencia, y una frase " +
    "que defina su identidad. Hazlo lo suficientemente específico como para que cada clip tenga el " +
    `mismo aspecto. La película es ${tone}.`
  );
}

export const VISUAL_STYLE_TOOLS: ToolDef[] = [
  def({
    name: "get_visual_styles",
    description:
      "Catálogo de estilos visuales de partida. Sin `id`: lista breve (id, nombre, medium, descripción) para " +
      "decidir cuáles recomendar según el género y el tono. Con `id` (o el nombre que eligió el usuario): " +
      "el estilo completo con su ficha ya analizada (`analyze`), lista para adaptar al tono de la serie. " +
      "Para ENSEÑAR el catálogo al usuario usa show_visual_style_picker, no present_options.",
    schema: z.object({
      id: z.string().optional().describe("id o nombre del estilo elegido; si se omite, devuelve la lista breve"),
    }),
    async run(i) {
      try {
        const catalog = await loadCatalog();
        if (i.id) {
          const e = findStyle(catalog, i.id);
          if (!e) return `No hay ningún estilo "${i.id}" en el catálogo. Ids válidos: ${catalog.map((c) => c.id).join(", ")}.`;
          return JSON.stringify(e, null, 2);
        }
        return JSON.stringify(
          catalog.map(({ id, name, medium, description, analyze }) => ({ id, name, medium, description, analyzed: !!analyze })),
          null,
          1,
        );
      } catch (e) {
        return `⚠️ No se pudo leer el catálogo de estilos: ${(e as Error).message}`;
      }
    },
  }),

  def({
    name: "show_visual_style_picker",
    description:
      "Enseña al usuario el catálogo de estilos visuales como una cuadrícula de tarjetas con su fotograma de " +
      "muestra y su nombre, para que elija con un toque. Pasa en `recommended_ids` 1-3 estilos que encajen " +
      "con el género y el tono (salen primero, marcados como recomendados). Tras llamarla, termina el turno " +
      "con una frase: la elección llega como el siguiente mensaje del usuario (el nombre del estilo). El " +
      "usuario también puede subir su propia imagen de referencia o describir el estilo con palabras.",
    schema: z.object({
      question: z.string().optional().describe("Título de la cuadrícula (por defecto: «Elige el estilo visual de la serie»)"),
      recommended_ids: z.array(z.string()).max(3).optional().describe("ids del catálogo a recomendar"),
    }),
    async run(i, ctx) {
      const picker = await buildStylePickerOptions(i);
      if (picker.options.length < 2) {
        return (
          "El catálogo aún no tiene fotogramas de muestra. Usa get_visual_styles y presenta 3-4 estilos " +
          "recomendados con present_options (sin imagen)."
        );
      }
      ctx.emit({ type: "options", ...picker });
      const shown = new Set(picker.options.map((o) => o.label.toLowerCase()));
      const catalog = await loadCatalog();
      const hidden = (i.recommended_ids ?? [])
        .map((id) => findStyle(catalog, id))
        .filter((e): e is VisualStyleCatalogEntry => !!e && !shown.has(e.name.toLowerCase()));
      return (
        `Catálogo de ${picker.options.length} estilos mostrado al usuario: ${picker.options.map((o) => o.label).join(", ")}. ` +
        (hidden.length
          ? `OJO: ${hidden.map((e) => e.name).join(", ")} aún no tiene fotograma y NO aparece en la cuadrícula; recomienda solo entre los que se ven. `
          : "") +
        "Termina el turno con una frase; la elección llegará como siguiente mensaje."
      );
    },
  }),

  def({
    name: "analyze_visual_style",
    description:
      "Prepara el análisis de una imagen de estilo (del catálogo o subida por el usuario) con el tono " +
      "de la serie. Coste mínimo (texto), no requiere aprobación. Si la imagen ya está en la conversación " +
      "(el usuario la compartió), míratela tú mismo y responde siguiendo el prompt que te devuelve esta " +
      "tool; si no puedes ver imágenes, redacta la ficha a partir de la descripción que te dé el usuario. " +
      "Lee `references/02-estilo-visual.md` antes de usarla.",
    schema: z.object({
      style_id: z.string().optional().describe("id o nombre del estilo del catálogo, si se eligió de ahí"),
      image_url: z.string().optional().describe("URL de la imagen a analizar (del catálogo o subida)"),
      tone: z.string().optional().describe("Frase de tono de la serie (si se omite, se usa el tono guardado en la serie)"),
    }),
    async run(i, ctx) {
      const sid = ctx.state.seriesId;
      const series = sid ? await ctx.repo.getSeries(sid) : null;
      const tone = i.tone ?? series?.tone ?? "un microdrama vertical, tono a determinar por el género de la serie";

      // Estilo del catálogo: ya está analizado (scripts/visual-styles/build-catalog.mjs). No se repite el
      // análisis; se devuelve la ficha para adaptarla al tono y a la época de ESTA serie.
      const fromCatalog = findStyle(await loadCatalog().catch(() => []), i.style_id ?? i.image_url);
      if (fromCatalog?.analyze) {
        return (
          `Estilo del catálogo «${fromCatalog.name}» (id ${fromCatalog.id}), ya analizado:\n` +
          `${JSON.stringify(fromCatalog.analyze, null, 2)}\n\n` +
          `Adáptalo al tono de la serie (${tone}) y a su guion: conserva medium, textura y referencias, ajusta ` +
          "la paleta y la luz si el tono lo pide, y reescribe era_world y avoid para la época y el mundo de " +
          "ESTA serie (los del catálogo describen solo la imagen de muestra). Muestra la ficha adaptada en el " +
          `texto del mensaje y, tras la aprobación, guárdala con set_visual_style (style_id "${fromCatalog.id}", ` +
          `source_image_url "${fromCatalog.image_url ?? ""}").`
        );
      }

      const prompt = buildStyleAnalysisPrompt(tone);
      return (
        `Imagen a analizar: ${i.image_url ?? "(usa la que haya compartido el usuario en el chat)"}\n\n` +
        `Prompt de análisis:\n${prompt}\n\n` +
        "Mira la imagen y responde en JSON con los campos de VisualStyleSpec: medium, palette, light, " +
        "texture, references, identity, y además era_world y avoid (obligatorios si la serie tiene época " +
        "o estética marcada; genéricos si no). Completa con lo que la imagen no diga pero la serie " +
        "necesite, muéstrasela al usuario y, tras su aprobación, guárdala con set_visual_style."
      );
    },
  }),

  def({
    name: "set_visual_style",
    description:
      "Guarda la ficha de estilo visual de la serie (medium, palette, light, texture, references, " +
      "identity, era_world, avoid) y compila el texto `visual_style` que usa el pipeline de generación. " +
      "Cierra el paso 2.",
    schema: z.object({
      style_id: z.string().optional().describe("id del catálogo, si se eligió de ahí"),
      source_image_url: z.string().optional().describe("imagen analizada, si la hubo"),
      medium: z.string().describe("técnica de imagen y acabado del dibujo/fotografía (photorealistic live-action film still, 1990s cel animation…). Sin rasgos de personajes (van en `characters`)"),
      palette: z.string().describe("3-4 colores DEL MUNDO con su función (mar, cielo, arquitectura…). NUNCA nombres de personajes: el color de cada uno va en su ficha"),
      light: z.string().describe("luz BASE de la serie: calidad, dureza y temperatura. Sin luces de escenas concretas (noche, combate): esas las escribe el planificador en el clip"),
      texture: z.string().describe("grano, nitidez, acabado"),
      references: z.string().describe("2-3 obras o directores de fotografía de referencia. Solo para orientar al equipo: NO se envían a los clips de vídeo"),
      identity: z.string().describe("una frase que resuma el mundo"),
      characters: z.string().optional().describe("cómo se dibujan/filman los personajes en general (ojos, proporciones, luz en el pelo…), sin nombrar a ninguno. En los clips solo va si sale alguien"),
      effects: z.string().optional().describe("efectos propios del estilo (auras de energía, líneas de velocidad, marcas de comedia…). En los clips solo va si sale alguien"),
      era_world: z.string().optional().describe("época, vestuario general, arquitectura y atrezo (obligatorio si hay época marcada). Para fichas e imágenes; en los clips lo fijan las referencias"),
      avoid: z.string().optional().describe("lo que NO debe aparecer (obligatorio si hay época marcada). Sin texto en pantalla: los rótulos van en postproducción"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const spec: VisualStyleSpec = {
        style_id: i.style_id ?? null,
        source_image_url: i.source_image_url ?? null,
        medium: i.medium,
        palette: i.palette,
        light: i.light,
        texture: i.texture,
        references: i.references,
        identity: i.identity,
        era_world: i.era_world ?? null,
        avoid: i.avoid ?? null,
        characters: i.characters ?? null,
        effects: i.effects ?? null,
      };
      const compiled = [
        `Medium: ${spec.medium}`,
        `Palette: ${spec.palette}`,
        `Light: ${spec.light}`,
        `Texture: ${spec.texture}`,
        spec.characters ? `Characters: ${spec.characters}` : null,
        spec.effects ? `Effects: ${spec.effects}` : null,
        `References: ${spec.references}`,
        `Identity: ${spec.identity}`,
        spec.era_world ? `Era & world: ${spec.era_world}` : null,
        spec.avoid ? `Avoid: ${spec.avoid}` : null,
      ].filter(Boolean).join(". ");
      const s = await ctx.repo.updateSeries(sid, { visual_style_spec: spec, visual_style: compiled });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Estilo visual guardado para "${s.title}". A partir de ahora se añade a cada prompt de fotograma y vídeo.`;
    },
  }),
];
