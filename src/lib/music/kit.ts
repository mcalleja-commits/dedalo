/**
 * Validación, propuesta y filtrado del kit musical de una serie (MusicKit).
 *
 * El kit es una paleta de cues por FUNCIÓN DRAMÁTICA (calma, canto, batalla, tensión, revelación,
 * emoción, rock…), cada uno con su instrumentación y género PROPIOS. No es "un tema con variantes de
 * intensidad": son piezas distintas que comparten una identidad sonora (el tema principal, los
 * leitmotivs) y sirven a momentos narrativos distintos. Ejemplo de épica fantástica (Los Siete Reinos
 * del Ocaso):
 * - calma: cuerdas suaves, flauta, arpa
 * - canto: coro o voz solista sin palabras
 * - batalla: tambores de guerra, metales, coro, máxima tensión
 * - tensión: cuerdas graves, percusión espaciada
 * - revelación: pausa dramática, luego cuerdas y vientos
 * - emoción: piano y cuerdas
 *
 * Prohibido: nombres de obras reales, bandas sonoras ni compositores (Harry Potter, John Williams,
 * Howard Shore…). Música original con prompts de estilo e instrumentos.
 */
import type { MusicKit, MusicCue, Leitmotif, MusicFunction, Series, Character, SeriesLocation } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { z } from "zod";

/**
 * Funciones que TODO kit debe cubrir, sea cual sea el género: no hay drama sin calma, tensión, emoción,
 * revelación y gancho final. El resto (batalla, humor, romance…) solo si encajan con la serie. Antes se
 * exigían todas las comunes y un kit de ciencia ficción o de misterio, sin humor ni batallas, se rechazaba
 * (22-12-2026). El montaje no las necesita todas: cada escena apunta a un cue concreto del kit.
 */
export const REQUIRED_MUSIC_FUNCTIONS: MusicFunction[] = ["calma", "tension", "emocion", "revelacion", "gancho"];
/** Mínimo de cues del kit (funciones obligatorias + al menos una propia del género). */
export const MIN_MUSIC_CUES = 6;

/** Funciones dramáticas más comunes (la lista NO es exhaustiva: una serie puede añadir las suyas). */
export const COMMON_MUSIC_FUNCTIONS: MusicFunction[] = [
  "calma",
  "canto",
  "batalla",
  "tension",
  "revelacion",
  "emocion",
  "accion",
  "misterio",
  "humor",
  "romance",
  "gancho",
];

/** Detecta nombres de obras/compositores reales que no deben aparecer en un prompt de música. */
const FORBIDDEN_NAMES = [
  // Compositores famosos
  /john\s+williams/i,
  /hans\s+zimmer/i,
  /howard\s+shore/i,
  /ennio\s+morricone/i,
  /danny\s+elfman/i,
  /nobuo\s+uematsu/i,
  /joe\s+hisaishi/i,
  /ludwig\s+g[oö]ransson/i,
  /jerry\s+goldsmith/i,
  /james\s+horner/i,
  // Obras/bandas sonoras famosas
  /harry\s+potter/i,
  /star\s+wars/i,
  /lord\s+of\s+the\s+rings/i,
  /game\s+of\s+thrones/i,
  /pirates\s+of\s+the\s+caribbean/i,
  /jurassic\s+park/i,
  /indiana\s+jones/i,
  /the\s+dark\s+knight/i,
  /inception/i,
  /interstellar/i,
  /dune/i,
  /gladiator/i,
  /avatar/i,
];

export interface ForbiddenNameCheck {
  ok: boolean;
  forbidden?: string[];
}

/**
 * Rechaza prompts que nombren obras o compositores reales. Devuelve la lista de coincidencias si
 * encuentra alguna.
 */
export function checkForbiddenNames(text: string): ForbiddenNameCheck {
  const found: string[] = [];
  for (const pattern of FORBIDDEN_NAMES) {
    const match = text.match(pattern);
    if (match) found.push(match[0]);
  }
  return found.length ? { ok: false, forbidden: found } : { ok: true };
}

/**
 * Valida un MusicKit completo: tema, leitmotivs, cues (sin nombres reales en sus prompts) y que haya
 * al menos un cue por cada función común (calma, tensión, batalla, revelación…).
 */
export interface ValidateKitResult {
  ok: boolean;
  errors: string[];
}

export function validateMusicKit(kit: MusicKit | null | undefined): ValidateKitResult {
  const errors: string[] = [];
  if (!kit) {
    errors.push("El kit musical no existe.");
    return { ok: false, errors };
  }
  if (!kit.identity || kit.identity.length < 20) {
    errors.push("La identidad sonora del kit debe tener al menos 20 caracteres.");
  }
  if (!kit.main_theme?.description || kit.main_theme.description.length < 20) {
    errors.push("El tema principal debe tener una descripción de al menos 20 caracteres.");
  }
  if (!kit.main_theme?.instruments || kit.main_theme.instruments.length < 10) {
    errors.push("El tema principal debe tener instrumentación de al menos 10 caracteres.");
  }

  // Leitmotivs: cada uno con descripción e instrumentos.
  for (const lm of kit.leitmotifs ?? []) {
    if (!lm.label || !lm.description || !lm.instruments) {
      errors.push(`Leitmotiv "${lm.label || lm.id}" incompleto: falta label, descripción o instrumentos.`);
    }
    const check = checkForbiddenNames(lm.description + " " + lm.instruments);
    if (!check.ok) {
      errors.push(`Leitmotiv "${lm.label}": nombres reales prohibidos (${check.forbidden!.join(", ")}).`);
    }
  }

  // Cues: las funciones obligatorias y un mínimo de cues, cada uno con prompt, instrumentos e intensidad.
  if (!kit.cues || kit.cues.length === 0) {
    errors.push("El kit no tiene ningún cue de música.");
  } else {
    const funciones = new Set(kit.cues.map((c) => c.function));
    for (const f of REQUIRED_MUSIC_FUNCTIONS) {
      if (!funciones.has(f)) {
        errors.push(`Falta un cue para la función "${f}".`);
      }
    }
    if (kit.cues.length < MIN_MUSIC_CUES) {
      errors.push(`El kit tiene ${kit.cues.length} cues; hacen falta al menos ${MIN_MUSIC_CUES} (las funciones obligatorias y alguna propia del género).`);
    }
    for (const cue of kit.cues) {
      if (!cue.label || !cue.prompt || !cue.instruments) {
        errors.push(`Cue "${cue.label || cue.id}" incompleto: falta label, prompt o instrumentos.`);
      }
      if (!cue.intensity || cue.intensity < 1 || cue.intensity > 5) {
        errors.push(`Cue "${cue.label}": intensidad debe estar entre 1 y 5.`);
      }
      const check = checkForbiddenNames(cue.prompt + " " + cue.instruments);
      if (!check.ok) {
        errors.push(`Cue "${cue.label}": nombres reales prohibidos (${check.forbidden!.join(", ")}).`);
      }
      // Tempo: si se da, entre 40 y 220 bpm (rango razonable para música generada).
      if (cue.tempo_bpm != null && (cue.tempo_bpm < 40 || cue.tempo_bpm > 220)) {
        errors.push(`Cue "${cue.label}": tempo_bpm debe estar entre 40 y 220.`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Entrada para proponer un kit con LLM. */
export interface ProposeMusicKitInput {
  series: Series;
  characters: Character[];
  locations: SeriesLocation[];
  /** Encargo del showrunner/usuario: lo que el kit DEBE cumplir (cues, leitmotivs, instrumentación). */
  brief?: string | null;
}

/** Schema del kit que devuelve el LLM (sin demos, solo la estructura). */
/** Normaliza una clave de leitmotiv para compararla («Tema de Jack» ≈ «tema_de_jack»). */
function normKey(k: string): string {
  return k
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Extrae el JSON del kit del texto del modelo (con o sin ```json). Lanza si no es JSON válido. */
export function parseKitJson(text: string): z.infer<typeof MUSIC_KIT_SCHEMA> {
  let json = text.trim();
  if (json.startsWith("```json")) json = json.slice(7);
  if (json.startsWith("```")) json = json.slice(3);
  if (json.endsWith("```")) json = json.slice(0, -3);
  json = json.trim();
  const first = json.indexOf("{");
  const last = json.lastIndexOf("}");
  if (first > 0 || (last >= 0 && last < json.length - 1)) json = json.slice(Math.max(0, first), last + 1);
  return JSON.parse(json) as z.infer<typeof MUSIC_KIT_SCHEMA>;
}

const MUSIC_KIT_SCHEMA = z.object({
  identity: z.string().describe("Identidad sonora de la serie en una frase: género, época, orquestación base."),
  main_theme: z.object({
    description: z.string().describe("Melodía tarareable del tema principal EN INGLÉS: instrumento solista al frente, motivo concreto (notas, dirección, intervalo, ritmo, modo), repetición y desarrollo; el acompañamiento (pads, pulsos) debajo."),
    instruments: z.string().describe("Instrumentación del tema principal (en inglés)."),
  }),
  leitmotifs: z
    .array(
      z.object({
        key: z.string().optional().describe("Clave corta y única del leitmotiv (p. ej. 'jack', 'aurora'); los cues la citan en leitmotif_ids."),
        owner: z.object({
          kind: z.enum(["character", "location", "people", "idea"]),
          id: z.string().optional(),
          name: z.string().optional(),
        }),
        label: z.string().describe("Nombre del leitmotiv (p. ej. 'Tema de Aeron', 'Motivo del destino')."),
        description: z.string().describe("Cómo suena: melodía, intervalo, carácter (en inglés)."),
        instruments: z.string().describe("Instrumentación (en inglés)."),
      }),
    )
    .describe("Leitmotivs: motivos musicales asociados a personajes, pueblos, lugares o ideas."),
  cues: z
    .array(
      z.object({
        function: z.string().describe('Función dramática del cue (p. ej. "calma", "batalla", "revelacion", "tension", "emocion").'),
        label: z.string().describe('Nombre del cue (p. ej. "Calma en el valle", "Tambores de guerra").'),
        prompt: z.string().describe("Prompt EN INGLÉS para Eleven Music: estilo, instrumentos, tempo, carácter. SIN nombres de obras ni compositores reales."),
        instruments: z.string().describe("Instrumentación del cue (en inglés)."),
        tempo_bpm: z.number().optional().describe("Tempo en bpm (40-220), si es relevante para esta función."),
        intensity: z.number().int().min(1).max(5).describe("Intensidad: 1 (muy suave) a 5 (máxima tensión/épica)."),
        leitmotif_ids: z.array(z.string()).optional().describe("Claves (`key`) de los leitmotivs que suenan en este cue."),
      }),
    )
    .describe("Paleta de cues por función dramática (calma, batalla, tensión, revelación, emoción, acción…)."),
  source_music_notes: z
    .string()
    .optional()
    .describe("Notas sobre música diegética (la que suena DENTRO de la escena: un bardo, una radio), si aplica."),
});

/**
 * Propone un kit musical con una llamada LLM (runOneShot) a partir del género, tono, época, estilo
 * visual, personajes y pueblos de la serie. El prompt exige:
 * - Identidad sonora (género musical, época, orquestación base).
 * - Tema principal reconocible (melodía que identifica la serie).
 * - Leitmotivs por personaje/pueblo/lugar (motivos que reaparecen en los cues).
 * - Paleta de cues CON INSTRUMENTACIÓN Y GÉNERO PROPIOS por función dramática (calma, batalla, tensión,
 *   revelación, emoción, acción, misterio, humor, romance, gancho… según el género de la serie).
 * - PROHIBIDO: nombres de obras, bandas sonoras o compositores reales (música original).
 *
 * Ejemplos de instrumentación por género:
 * - Épica fantástica: cuerdas, vientos, coro, tambores de guerra, metales (batalla); arpa, flauta (calma).
 * - Acción moderna/superhéroes: rock, guitarras eléctricas, baterías (acción); piano, cuerdas (emoción).
 * - Drama íntimo: piano, cuerdas, guitarra acústica.
 * - Misterio/thriller: sintetizadores, cuerdas tensas, percusión minimalista.
 *
 * El LLM devuelve la estructura del kit; los demos se generan después por separado (generate_music_demo).
 */
export async function proposeMusicKit(input: ProposeMusicKitInput): Promise<MusicKit> {
  const { series, characters, locations } = input;
  const genre = series.genre ?? "desconocido";
  const tone = series.tone ?? "desconocido";
  const era = series.era ?? series.visual_style_spec?.era_world ?? "desconocido";
  const visualIdentity = series.visual_style_spec?.identity ?? series.visual_style ?? "";

  // Personajes principales (hasta 5) y pueblos/lugares relevantes.
  const mainChars = characters.filter((c) => c.kind !== "narrator").slice(0, 5);
  const charNames = mainChars.map((c) => `${c.name} (${c.role ?? "personaje"})`).join(", ");
  const locationNames = locations.slice(0, 5).map((l) => l.name).join(", ");

  const prompt = `
Eres el compositor de una serie vertical de ficción. Tu trabajo es diseñar el **kit musical** de la serie: un conjunto de piezas musicales por **función dramática** que compartan una identidad sonora.

**Serie:**
- Título: ${series.title}
- Género: ${genre}
- Tono: ${tone}
- Época/mundo: ${era}
- Estilo visual: ${visualIdentity}
- Personajes principales: ${charNames || "sin personajes todavía"}
- Lugares: ${locationNames || "sin localizaciones todavía"}

**Concepto del kit:**
La música sigue al guion. Cada escena (o beat fuerte) lleva su **cue** con intención dramática (calma, tensión, acción, emoción, revelación, silencio). No es "un tema con variantes de intensidad": es una **paleta de cues con instrumentación y género PROPIOS** que comparten:
1. El **tema principal** (melodía reconocible que identifica la serie).
2. **Leitmotivs** por personaje, pueblo, lugar o idea (motivos que reaparecen dentro de cada cue).

**Funciones dramáticas típicas** (incluye las que encajen con el género):
- **calma**: cuerdas suaves, arpa, flauta, piano (escenas tranquilas, conversación, descanso).
- **canto**: coro o voz solista sin palabras (momentos rituales, épicos o místicos).
- **batalla**: tambores de guerra, metales, coro, máxima tensión (combate, enfrentamiento).
- **tension**: cuerdas graves, percusión espaciada, sintetizadores (amenaza, peligro inminente).
- **revelacion**: pausa dramática, luego cuerdas y vientos (descubrimiento, giro narrativo).
- **emocion**: piano y cuerdas, melodías líricas (momentos íntimos, pérdida, victoria).
- **accion**: tempo rápido, percusión, guitarras eléctricas (persecución, acción moderna).
- **misterio**: sintetizadores, cuerdas tensas, atmósfera oscura.
- **humor**: instrumentos ligeros, pizzicato, ritmo juguetón.
- **romance**: cuerdas suaves, piano, guitarra acústica.
- **gancho**: breve y memorable, deja al espectador enganchado.

Si el género lo pide (superhéroes, acción moderna), añade **rock** con guitarras eléctricas y baterías. Si es épica fantástica, tambores de guerra, trompetas y coro en batalla; arpa y flauta en calma.

**Instrucciones:**
1. **Identidad sonora**: género musical, época, orquestación base (1-2 frases).
2. **Tema principal**: tiene que ser MELÓDICO, una melodía que se pueda tararear, NO una atmósfera. En la
   description (EN INGLÉS) di: qué instrumento solista la canta al frente desde los primeros segundos, el motivo
   en concreto (nº de notas, si sube o baja, intervalo clave, ritmo, tonalidad o modo), que se repite y se
   desarrolla (otro registro, entra la orquesta), y que pads, drones, pulsos y percusión van DEBAJO como
   acompañamiento. No dejes que la dominen palabras de atmósfera (contención, suspensión, drone, pulso que
   crece, ambient): el generador se queda con la textura y pierde la melodía. Aunque la serie sea contenida, la
   melodía puede ser suave, pero tiene que estar.
3. **Leitmotivs** (2-5): por personaje principal, pueblo, lugar o idea. Cada uno con:
   - key: clave corta y única (p. ej. "jack", "aurora"); es la que citan los cues en leitmotif_ids
   - owner: { kind: "character" | "location" | "people" | "idea", name: "nombre" }
   - label: nombre del leitmotiv (p. ej. "Tema de Aeron", "Motivo del destino")
   - description: cómo suena (melodía, intervalo, carácter) EN INGLÉS
   - instruments: instrumentación EN INGLÉS
4. **Cues** (mínimo ${MIN_MUSIC_CUES}). OBLIGATORIO al menos uno de cada una de estas funciones: ${REQUIRED_MUSIC_FUNCTIONS.join(", ")}. Añade además las que pida el género (p. ej. batalla, accion, misterio, canto, humor, romance, rock); no incluyas las que no encajen:
   - function: "calma" | "canto" | "batalla" | "tension" | "revelacion" | "emocion" | "accion" | "misterio" | "humor" | "romance" | "gancho" | "rock" (si aplica)
   - label: nombre del cue (p. ej. "Calma en el valle", "Tambores de guerra")
   - prompt: prompt EN INGLÉS para Eleven Music (estilo, instrumentos, tempo, carácter). **SIN nombres de obras, bandas sonoras ni compositores reales** (Harry Potter, John Williams, Howard Shore…). Solo estilo e instrumentos.
   - instruments: instrumentación EN INGLÉS
   - tempo_bpm: tempo en bpm (40-220), si es relevante
   - intensity: 1 (muy suave) a 5 (máxima tensión/épica)
   - leitmotif_ids: las \`key\` de los leitmotivs que suenan en este cue (opcional; solo claves que existan)
5. **source_music_notes** (opcional): música diegética (la que suena DENTRO de la escena: un bardo, una radio).

**PROHIBIDO:**
- Nombrar obras reales (Harry Potter, Star Wars, Game of Thrones…).
- Nombrar compositores (John Williams, Hans Zimmer, Howard Shore…).
- Usar "como en X" o "al estilo de X" citando obras reales.

Devuelve el kit completo, con textos CONCISOS (1-2 frases por campo): el JSON tiene que caber entero en la respuesta.
${input.brief?.trim() ? `\n**ENCARGO DEL SHOWRUNNER (obligatorio: el kit debe cumplir TODO esto; si choca con lo anterior, manda esto):**\n${input.brief.trim()}\n` : ""}`.trim();

  const systemPrompt = `${prompt}\n\nDevuelve SOLO un JSON válido con este schema (sin markdown, sin explicaciones):
${JSON.stringify(MUSIC_KIT_SCHEMA.shape, null, 2)}`;

  // El razonamiento (siempre activo en Opus 5.5) gasta del mismo `max_tokens` que la respuesta: con 8000
  // y una biblia larga, el JSON salía cortado («Unterminated string in JSON», 24-12-2026). 20000 es el
  // máximo que admite una petición sin streaming en el SDK sin avisar de timeout. Si aun así se corta,
  // se reintenta una vez pidiendo un kit más corto.
  let parsed: z.infer<typeof MUSIC_KIT_SCHEMA> | null = null;
  let lastError = "";
  for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
    const result = await runOneShot({
      system: systemPrompt,
      content: [
        {
          type: "text",
          text:
            attempt === 0
              ? "Genera el kit musical completo en JSON."
              : "Genera el kit musical completo en JSON. La vez anterior no cupo: sé MUY breve (una frase por campo, máximo 4 leitmotivs y 10 cues).",
        },
      ],
      maxTokens: 20000,
      effort: "medium",
    });
    if (!result) throw new Error("No se pudo generar el kit musical (modo demo sin LLM).");
    if (result.stopReason === "max_tokens") {
      lastError = "la respuesta del modelo no cupo entera";
      continue;
    }
    try {
      parsed = parseKitJson(result.text);
    } catch (e) {
      lastError = (e as Error).message;
    }
  }
  if (!parsed) throw new Error(`No se pudo componer el kit musical: ${lastError}. Vuelve a intentarlo.`);

  // Los cues citan los leitmotivs por su `key` (o, si el modelo se equivoca, por su nombre): se traducen a
  // los ids internos lm_1…lm_N. Las referencias a leitmotivs que no existen se descartan.
  const keyToId = new Map<string, string>();
  (parsed.leitmotifs ?? []).forEach((lm, i) => {
    const id = `lm_${i + 1}`;
    for (const k of [lm.key, lm.label, lm.owner?.name, lm.owner?.id]) if (k) keyToId.set(normKey(k), id);
  });
  const mapLeitmotifIds = (ids: string[] | undefined): string[] | null => {
    const out = [...new Set((ids ?? []).map((k) => keyToId.get(normKey(k)) ?? keyToId.get(normKey(k.replace(/^lm_/, "")))).filter((x): x is string => !!x))];
    return out.length ? out : null;
  };

  // Convierte la respuesta del LLM al tipo MusicKit completo.
  const now = new Date().toISOString();
  const leitmotifs: Leitmotif[] = (parsed.leitmotifs ?? []).map((lm, i) => ({
    id: `lm_${i + 1}`,
    label: lm.label,
    owner: lm.owner,
    description: lm.description,
    instruments: lm.instruments,
  }));

  const cues: MusicCue[] = (parsed.cues ?? []).map((cue, i) => ({
    id: `cue_${i + 1}`,
    function: cue.function as MusicFunction,
    label: cue.label,
    prompt: cue.prompt,
    instruments: cue.instruments,
    tempo_bpm: cue.tempo_bpm ?? null,
    intensity: cue.intensity as 1 | 2 | 3 | 4 | 5,
    leitmotif_ids: mapLeitmotifIds(cue.leitmotif_ids),
    demo: null,
  }));

  const kit: MusicKit = {
    identity: parsed.identity,
    main_theme: {
      description: parsed.main_theme.description,
      instruments: parsed.main_theme.instruments,
      demo: null,
    },
    leitmotifs,
    cues,
    source_music_notes: parsed.source_music_notes ?? null,
    approved_at: null,
    updated_at: now,
  };

  // Validación final: si el LLM coló algún nombre real, lo detectamos aquí.
  const validation = validateMusicKit(kit);
  if (!validation.ok) {
    throw new Error(`Kit musical inválido: ${validation.errors.join("; ")}`);
  }

  return kit;
}
