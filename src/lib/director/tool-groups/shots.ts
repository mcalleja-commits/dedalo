/**
 * Fase B · Planificación y generación de clips. Ver `references/09-planificacion-clips.md` y
 * `references/10-direccion-camara.md`.
 */
import { VOICE_FX } from "@/lib/voice-fx";
import { approvalCount, isApproved } from "@/lib/shot-approval";
import { autoTakeReviewMode } from "@/lib/clip-qa";
import { continuityFrameOn } from "@/lib/continuity-check";
import { composesFromMemory, sameFramingShot, sceneMemoryIssues, sceneStateIssues } from "@/lib/scene-memory";
import { continuityReportText, ensureSceneContinuity, sceneShots } from "@/lib/scene-continuity";
import { oneOffCharacterWarnings } from "@/lib/director/one-off-characters";
import { z } from "zod";
import {
  buildShotJobData, resolveEffectiveProduction, resolveEffectiveModelLimits,
  isDefaultLook, findWardrobeVariant, characterLookSheet, shotsMissingLookSheets, estimateShotCost,
  planClipFrames, resolveVideoModelCaps, shotHasMentionReferences, type ClipFramePlan,
} from "@/lib/production";
import type { Character, Shot, SeriesLocation, Prop, SeriesGraph } from "@/lib/types";
import { scriptNarrationsFor, speechKey } from "@/lib/script-room/narration";
import { hasBuzzyAuth, listAllProviderCapabilities } from "@/lib/providers";
import {
  def, needSeries, budgetCap, BUZZY_AUTH_LINK, outcomeToText, isConfirmationMessage,
  type ToolContext, type ToolDef, type ToolOutcome,
} from "./shared";
import { resolveMentions } from "@/lib/elements/alias";
import { checkVoiceReferences } from "@/lib/r2v/validator";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { dialogueSecondsNeeded } from "@/lib/r2v/compiler";
import { estimateMontageAudioUsd } from "@/lib/music/prompts";
import { FRAME_IMAGE_COST_USD } from "@/lib/pricing/vulcano-prices";
import { qaReportText, qaShots, type ShotQA } from "@/lib/scene-qa";

const LINE_SCHEMA = z.object({
  kind: z.enum(["narration", "dialogue"]),
  character: z.string().optional().describe("nombre exacto del personaje que habla (vacío en narración)"),
  text: z.string(),
  voice_fx: z.enum(VOICE_FX).optional().describe("Solo si en la historia esta frase se oye A TRAVÉS de un aparato o de una pared: radio, phone (teléfono), walkie, megaphone, intercom, muffled (a través de una pared o puerta). Es de la FRASE: la voz del personaje sigue siendo la suya y limpia. Omítelo en una frase normal."),
});

/** Frase de diálogo dentro de un plano de la línea de tiempo (28-12-2026: el diálogo se escribe en su plano). */
const LINE_DIALOGUE_SCHEMA = z.object({
  character: z.string().describe("nombre exacto del personaje que habla"),
  text: z.string().describe("la frase literal del guion"),
  voice_fx: LINE_SCHEMA.shape.voice_fx,
});

const WARDROBE_SCHEMA = z
  .array(
    z.object({
      character: z.string().describe("nombre exacto del personaje"),
      looks: z
        .array(z.string())
        .min(1)
        .max(2)
        .describe(
          "vestuario que lleva en el plano: nombre de un vestuario alternativo de su ficha o 'default'. " +
            "Dos valores = se transforma DURANTE el plano, en orden [antes, después]: se adjuntan las dos hojas.",
        ),
    }),
  )
  .optional()
  .describe(
    "Vestuario de cada personaje del plano, según lo que cuenta la descripción. Solo hace falta para " +
      "personajes con vestuarios alternativos; si no indicas nada, va con el vestuario por defecto.",
  );

/**
 * Convierte el vestuario por nombre del planificador en `wardrobe_looks` por id, y avisa de lo que no
 * cuadra: personaje o vestuario inexistente, vestuario sin hoja, o una descripción que nombra un
 * vestuario que no se ha indicado.
 */
function resolveWardrobe(
  label: string,
  input: { character: string; looks: string[] }[] | undefined,
  chars: Character[],
  shotCharIds: string[],
  description: string | undefined,
  warnings: string[],
): Shot["wardrobe_looks"] {
  const out: NonNullable<Shot["wardrobe_looks"]> = [];
  for (const w of input ?? []) {
    const c = chars.find((x) => x.name === w.character);
    if (!c) { warnings.push(`${label}: vestuario de "${w.character}", que no está en el inventario.`); continue; }
    const looks: string[] = [];
    for (const look of w.looks) {
      if (isDefaultLook(look)) { looks.push("default"); continue; }
      const v = findWardrobeVariant(c, look);
      if (!v) {
        const known = (c.wardrobe_variants ?? []).map((x) => x.name).join(", ") || "ninguno";
        warnings.push(`${label}: ${c.name} no tiene el vestuario "${look}" (tiene: default, ${known}). Se usará el por defecto.`);
        looks.push("default");
        continue;
      }
      looks.push(v.name);
      if (!characterLookSheet(c, v.name)) {
        warnings.push(`${label}: el vestuario "${v.name}" de ${c.name} aún no tiene hoja; genérala con generate_character_sheet antes de producir.`);
      }
    }
    if (!shotCharIds.includes(c.id)) shotCharIds.push(c.id);
    if (looks.some((l) => l !== "default")) out.push({ character_id: c.id, looks });
  }
  // La descripción nombra un vestuario alternativo de un personaje del plano y no se ha indicado.
  const text = (description ?? "").toLowerCase();
  for (const id of shotCharIds) {
    const c = chars.find((x) => x.id === id);
    if (!c || out.some((o) => o.character_id === id)) continue;
    const named = (c.wardrobe_variants ?? []).filter((v) => v.name.trim() && text.includes(v.name.trim().toLowerCase()));
    if (named.length) {
      warnings.push(`${label}: la descripción menciona "${named.map((v) => v.name).join('", "')}" de ${c.name}, pero no has indicado su vestuario (irá con el por defecto). Revísalo.`);
    }
  }
  return out.length ? out : null;
}

/**
 * Resuelve las `@menciones` de la descripción de un plano contra el inventario de la serie y avisa
 * (en `warnings`, con el prefijo `label`) de los alias que no existen. Las usan `plan_shots` y
 * `update_shot` para mantener personajes/localización/objetos en sincronía con lo que cuenta el
 * guión, además de los campos explícitos (`characters`/`location`/`props`), que siempre mandan.
 */
function syncMentionsIntoShot(
  description: string | undefined,
  chars: Character[],
  locs: SeriesLocation[],
  props: Prop[],
  warnings: string[],
  label: string,
): { character_ids: string[]; location_id: string | null; prop_ids: string[] } {
  const resolved = resolveMentions(description ?? "", { characters: chars, locations: locs, props });
  for (const alias of resolved.unknown) {
    warnings.push(`${label}: @${alias} no existe en el inventario (revisa el alias o créalo).`);
  }
  return { character_ids: resolved.character_ids, location_id: resolved.location_id, prop_ids: resolved.prop_ids };
}

const TIMELINE_SCHEMA = z
  .array(
    z.object({
      from: z.number().describe("segundo en que empieza el tramo (0 = inicio del clip)"),
      to: z.number().describe("segundo en que acaba el tramo (el último = duración del clip)"),
      shot: z
        .string()
        .optional()
        .describe(
          "SOLO en una escena montada (clip_kind \"scene\"): el ENCUADRE de este plano dentro del clip, EN INGLÉS y en ≤ 10 palabras: " +
            "tamaño, ángulo y cámara («Wide shot, static», «Close-up of @bibo, static», «Over-the-shoulder of @elian, slow push-in»). " +
            "Cada plano con un tamaño o ángulo distinto del anterior. En plano a plano no se usa.",
        ),
      action: z
        .string()
        .describe(
          "qué ocurre en ese tramo, en español con @alias y en ≤ 20 palabras (≤ 15 en una escena montada): UNA acción física concreta e interpretación (gesto, mirada, emoción " +
            "visible), de las que el modelo sabe hacer; como mucho 2 personajes en el plano. Nadie entra ni sale de cuadro. Sin la frase: " +
            "lo que se dice va LITERAL en `dialogue` de este mismo tramo (aquí, como mucho, «@castor le contesta con la boca llena»).",
        ),
      dialogue: z
        .array(LINE_DIALOGUE_SCHEMA)
        .optional()
        .describe(
          "Lo que se DICE en este plano/tramo, literal y en orden: quién (nombre exacto del personaje) y su frase del guion. TODA " +
            "frase de diálogo del clip va aquí, en el plano donde se oye (el compilador la escribe en ese plano, tal cual; nunca la " +
            "deduce). Un plano sin frases no lleva `dialogue`. La voz en off NO va aquí: va en `lines` (la pone el montaje).",
        ),
    }),
  )
  .max(6)
  .optional()
  .describe(
    "LÍNEA DE TIEMPO del clip, tramos seguidos de 0 a la duración. En una ESCENA MONTADA es la lista de PLANOS del clip: 2-6 planos " +
      "de 1,5-4 s, cada uno con su encuadre (`shot`) y lo que pasa (`action`). En plano a plano: 1-2 tramos (una toma continua). " +
      "Ver references/09-planificacion-clips.md («Escena montada»).",
  );
const SOUND_SCHEMA = z
  .string()
  .optional()
  .describe("Efectos de sonido y ambiente de ESTE clip (olas, viento, pasos, golpe…), en español. Nunca música: la música va en postproducción.");
const ON_SCREEN_TEXT_SCHEMA = z
  .string()
  .optional()
  .describe(
    "Texto que debe verse en pantalla (rótulo de lugar/época, título). NO se envía al modelo de vídeo: se incrusta en " +
      "postproducción. Nunca lo escribas en la descripción.",
  );

/**
 * Valida y ordena la línea de tiempo del planificador: tramos dentro de [0, duración], seguidos y sin
 * solaparse. Avisa (no bloquea) de huecos, desbordes o demasiados tramos para la duración.
 */
/**
 * Quién dice una línea: el personaje por nombre; una narración sin personaje (o con «Narrador») la dice
 * el narrador de la serie si existe (decisión del 20-12-2026: sin personaje no hay voz de referencia y el
 * modelo se inventa una distinta en cada clip). Avisa si hay voz en off y la serie no tiene narrador.
 */
function lineSpeaker(
  line: { kind: "narration" | "dialogue"; character?: string | null },
  chars: Character[],
  label: string,
  warnings: string[],
): { character_id: string | null; speaker: string | null } {
  const byName = line.character ? chars.find((c) => c.name === line.character) ?? null : null;
  if (byName) return { character_id: byName.id, speaker: byName.name };
  if (line.kind === "narration") {
    const narrator = chars.find((c) => c.kind === "narrator") ?? null;
    if (narrator) return { character_id: narrator.id, speaker: narrator.name };
    warnings.push(
      `${label}: hay voz en off y la serie no tiene narrador. Créalo (create_character con kind:"narrator"), dale su voz ` +
        `(design_character_voice; que el usuario elija la muestra) y vuelve a asignarle estas frases.`,
    );
    return { character_id: null, speaker: line.character ?? "Narrador" };
  }
  // Diálogo de alguien sin ficha: personaje puntual si sale en un solo plano (lo cuenta `plan_shots`,
  // ver `oneOffCharacterWarnings`); habla con la voz del modelo.
  return { character_id: null, speaker: line.character ?? null };
}

/**
 * Voz del clip (27-12-2026, decisión del usuario: «no debemos usar las voces de los modelos, siempre por
 * referencia, ya que tenemos las voces en el personaje»): SIEMPRE "references", también si el planificador
 * pide "model". Si a alguien que habla le falta la voz, se avisa: el envío lo parará pidiendo diseñarla.
 */
function defaultAudioMode(
  sh: { audio_mode?: "references" | "model"; lines?: { kind: "narration" | "dialogue"; character?: string | null }[] },
  chars: Character[],
  label: string,
  warnings: string[],
): "references" {
  const speakers = (sh.lines ?? []).filter((l) => l.kind === "dialogue" && l.character).map((l) => chars.find((c) => c.name === l.character));
  const missing = speakers.filter((c) => c && !(c.voice?.sample_url || c.voice?.reference_url)).map((c) => c!.name);
  if (missing.length) {
    warnings.push(`${label}: ${[...new Set(missing)].join(", ")} no tiene(n) voz guardada. Las voces van siempre por referencia: diseña su voz (design_character_voice) antes de generar.`);
  }
  if (sh.audio_mode === "model") warnings.push(`${label}: audio_mode "model" ignorado; las voces van siempre con la referencia del personaje.`);
  return "references";
}

/** Entradas y salidas de cuadro a mitad de plano (el modelo se inventa por dónde y no se para donde toca). */
const ENTERS_RE = /\b(entra(n)? (en|a|por)|aparece(n)? (en|por|tras)|llega(n)? (a|hasta|por)|sale(n)? (de cuadro|por|del plano)|cruza(n)? el umbral|irrumpe)/i;
/** Plano general o de situación al empezar la descripción. */
const WIDE_RE = /^\s*(gran plano general|plano general|plano de situaci[oó]n|plano entero|wide|establishing|extreme wide)/i;

/** Avisos «como Buzzy» de un plano ya normalizado: largo de la descripción, eje, cámara y «así termina». */
export function buzzyShotWarnings(
  sh: { description?: string | null; axis?: string | null; camera_motion?: string | null; last_frame_context?: string | null; characters?: string[] | null },
  label: string,
  kind: "scene" | "shot" = "shot",
): string[] {
  const out: string[] = [];
  const words = (t?: string | null) => (t ?? "").split(/\s+/).filter(Boolean).length;
  if (kind === "scene") {
    if (words(sh.description) > 40) out.push(`${label}: la escena tiene ${words(sh.description)} palabras; ≤ 35 (dónde, quién y en qué lado, qué pasa, la luz). Los planos van en \`timeline\`.`);
    if (words(sh.last_frame_context) > 30) out.push(`${label}: «así termina» de ${words(sh.last_frame_context)} palabras; una frase de ≤ 25.`);
    if (!sh.axis?.trim() && (sh.characters?.length ?? 0) >= 1) out.push(`${label}: sin eje (\`axis\`): una frase con dónde está la cámara y quién queda a cada lado; se mantiene en todos los planos.`);
    return out;
  }
  if (words(sh.description) > 45) out.push(`${label}: descripción de ${words(sh.description)} palabras; ≤ 40 (tamaño y ángulo, quién y en qué lado, qué hace). La habitación la pone la hoja del sitio.`);
  if (words(sh.camera_motion) > 15) out.push(`${label}: la cámara tiene ${words(sh.camera_motion)} palabras; ≤ 12 («Static camera, tripod.», «Slow push-in to a close-up.»).`);
  if (words(sh.last_frame_context) > 30) out.push(`${label}: «así termina» de ${words(sh.last_frame_context)} palabras; una frase de ≤ 25.`);
  if (!sh.axis?.trim() && (sh.characters?.length ?? 0) >= 1) out.push(`${label}: sin eje (\`axis\`): una frase con dónde está la cámara y quién queda a cada lado, igual en toda la escena.`);
  return out;
}

function normalizeTimeline(
  beats: TimelineInput | undefined,
  duration: number,
  label: string,
  warnings: string[],
  kind: "scene" | "shot" = "shot",
): TimelineWithDialogue | null {
  const list = (beats ?? [])
    .map((b) => ({
      from: Math.max(0, Number(b.from)),
      to: Math.min(duration, Number(b.to)),
      action: b.action.trim(),
      ...(kind === "scene" && b.shot?.trim() ? { shot: b.shot.trim() } : {}),
      dialogue: (b.dialogue ?? []).filter((d) => d.text?.trim()),
    }))
    .filter((b) => b.action && b.to > b.from)
    .sort((a, b) => a.from - b.from);
  if (!list.length) {
    if (kind === "scene") warnings.push(`${label}: escena montada sin planos en la línea de tiempo: escribe 2-6 planos con su encuadre (\`shot\`) y su acción.`);
    return null;
  }
  if (list[0].from > 0.25) warnings.push(`${label}: la línea de tiempo empieza en ${list[0].from} s; el primer tramo debe empezar en 0.`);
  if (duration - list[list.length - 1].to > 0.25) warnings.push(`${label}: la línea de tiempo acaba en ${list[list.length - 1].to} s y el clip dura ${duration} s.`);
  for (let k = 1; k < list.length; k++) {
    if (list[k].from < list[k - 1].to - 0.05) warnings.push(`${label}: los tramos ${k} y ${k + 1} de la línea de tiempo se solapan.`);
  }
  if (kind === "scene") {
    if (list.length < 2) warnings.push(`${label}: escena montada con un solo plano; si es una toma continua, usa clip_kind "shot".`);
    if (list.length > 6) warnings.push(`${label}: ${list.length} planos en un clip; como mucho 6: divide la escena en dos clips encadenados.`);
    list.forEach((b, k) => {
      const shotSize = (b as { shot?: string }).shot;
      if (!shotSize) warnings.push(`${label}: el plano ${k + 1} no tiene encuadre (\`shot\`): tamaño y ángulo en inglés («Close-up of @bibo, static»).`);
      if (b.to - b.from < 1.45) warnings.push(`${label}: el plano ${k + 1} dura ${Math.round((b.to - b.from) * 10) / 10} s; ≥ 1,5 s para que el modelo corte y se entienda.`);
      const prev = k > 0 ? (list[k - 1] as { shot?: string }).shot : undefined;
      if (prev && shotSize && prev.toLowerCase() === shotSize.toLowerCase()) warnings.push(`${label}: los planos ${k} y ${k + 1} tienen el mismo encuadre; cambia tamaño o ángulo, o júntalos.`);
    });
  } else if (list.length > 2) {
    warnings.push(`${label}: ${list.length} tramos; como Buzzy, una acción por clip en 1 o 2 tramos (corta a otro plano para el resto).`);
  }
  for (const b of list) {
    const w = b.action.split(/\s+/).filter(Boolean).length;
    const max = kind === "scene" ? 18 : 25;
    if (w > max) { warnings.push(`${label}: un ${kind === "scene" ? "plano" : "tramo"} tiene ${w} palabras; déjalo en ≤ ${kind === "scene" ? 15 : 20} (una acción concreta).`); break; }
  }
  if (list.some((b) => ENTERS_RE.test(b.action))) warnings.push(`${label}: alguien entra o sale de cuadro durante el clip; el modelo lo hace mal: corta a un plano donde ya está.`);
  for (const b of list) if (/"|«|»/.test(b.action) && /dice|grita|responde|pregunta/i.test(b.action)) {
    warnings.push(`${label}: un tramo de la línea de tiempo lleva la frase dentro de la acción; va literal en \`dialogue\` de ese tramo.`);
    break;
  }
  return list;
}

type TimelineInput = { from: number; to: number; action: string; shot?: string | null; dialogue?: z.infer<typeof LINE_DIALOGUE_SCHEMA>[] }[];
type TimelineWithDialogue = (NonNullable<Shot["timeline"]>[number] & { dialogue: z.infer<typeof LINE_DIALOGUE_SCHEMA>[] })[];

/** Frase de diálogo del clip tal como se va a guardar (con su plano). */
type PlacedLine = { kind: "narration" | "dialogue"; character?: string | null; text: string; voice_fx?: z.infer<typeof LINE_SCHEMA>["voice_fx"]; beat_index: number | null };

/**
 * Separa el diálogo de la línea de tiempo (28-12-2026): la línea de tiempo se guarda sin frases y cada
 * frase pasa a ser una línea del clip con `beat_index` = su plano. Las frases son la ÚNICA fuente del
 * texto (montaje, subtítulos, doblaje); el plano solo dice dónde se dice cada una.
 */
function splitTimelineDialogue(list: TimelineWithDialogue | null): { timeline: Shot["timeline"]; spoken: PlacedLine[] } {
  if (!list) return { timeline: null, spoken: [] };
  const spoken: PlacedLine[] = list.flatMap((b, k) =>
    b.dialogue.map((d) => ({ kind: "dialogue" as const, character: d.character, text: d.text.trim(), voice_fx: d.voice_fx, beat_index: k })),
  );
  return { timeline: list.map(({ dialogue: _d, ...b }) => b), spoken };
}

/**
 * Frases del clip en orden: las de cada plano (con su `beat_index`) y luego las de `lines` (voz en off y,
 * en planos antiguos, diálogo sin plano). Una frase de `lines` que ya está en un plano no se duplica.
 */
function clipLines(
  spoken: PlacedLine[],
  lines: z.infer<typeof LINE_SCHEMA>[] | undefined,
  kind: "scene" | "shot",
  timeline: Shot["timeline"],
  label: string,
  warnings: string[],
): PlacedLine[] {
  const inBeats = new Set(spoken.map((l) => speechKey(l.text)));
  const rest: PlacedLine[] = (lines ?? [])
    .filter((l) => !(l.kind === "dialogue" && inBeats.has(speechKey(l.text))))
    .map((l) => ({ ...l, beat_index: null }));
  const loose = rest.filter((l) => l.kind === "dialogue");
  if (loose.length && kind === "scene" && (timeline?.length ?? 0) >= 2) {
    warnings.push(
      `${label}: ${loose.length === 1 ? "una frase de diálogo va" : `${loose.length} frases de diálogo van`} en \`lines\` sin plano ` +
        `(${loose.map((l) => `«${l.text}»`).join(" ")}). Escríbelas en el \`dialogue\` del plano de la línea de tiempo donde se dicen: ` +
        "el compilador no adivina en qué plano va cada frase.",
    );
  }
  return [...spoken, ...rest];
}

/** El diálogo escrito en la línea de tiempo de la ENTRADA (sin normalizar), para las comprobaciones previas. */
function inputTimelineDialogue(t: TimelineInput | undefined): { kind: "dialogue"; character: string; text: string }[] {
  return (t ?? []).flatMap((b) => (b.dialogue ?? []).map((d) => ({ kind: "dialogue" as const, character: d.character, text: d.text })));
}

const CLIP_KIND_SCHEMA = z
  .enum(["scene", "shot"])
  .optional()
  .describe(
    "Tipo de clip. \"scene\" (por defecto, ESCENA MONTADA) = UNA generación de hasta ~15 s con 2-6 planos dentro que el modelo corta " +
      "solo: `description` describe la escena entera y `timeline` lista los planos (encuadre en `shot` + acción). \"shot\" = plano a " +
      "plano: una toma continua sin cortes (para repetir un plano concreto o un plano especial).",
  );

/**
 * Estado (o cambio de estado) de la escena (28-12-2026): por personaje, dónde está respecto a los muebles,
 * postura, hacia dónde mira y qué lleva en cada mano (SU mano: el lado del cuadro lo pone el código).
 */
const SCENE_CHARACTER_STATE_SCHEMA = z.object({
  ref: z.string().describe("@alias del personaje"),
  in_scene: z.boolean().optional().describe("false = no está en el sitio (aún no ha entrado o ya se fue)"),
  place: z.string().optional().describe("dónde está RESPECTO A LOS MUEBLES, en inglés: «behind the left half of the workbench, in front of the toy shelf»"),
  posture: z.string().optional().describe("«standing», «sitting on the stool», «crouching behind the bench»"),
  facing: z.enum(["camera", "away", "frame_left", "frame_right"]).optional().describe("hacia dónde está girado el CUERPO respecto a la cámara (de frente, de espaldas, hacia la izquierda o la derecha del cuadro); decide el lado del cuadro de cada mano"),
  looks_at: z.string().optional().describe("adónde MIRA, en inglés («Oren», «the round window»): nunca al objetivo; en una conversación, a quien le habla"),
  right_hand: z.string().optional().describe("qué hay en SU mano derecha, en inglés y sin lado del cuadro: «wears the gauntlet, the jacket sleeve over it»"),
  left_hand: z.string().optional().describe("qué hay en SU mano izquierda: «bare, empty»"),
  look: z.string().optional().describe("estado visible que cambia: «visor glows warm amber», «sleeve pulled up»"),
});
const SCENE_STATE_SCHEMA = z.object({
  characters: z.array(SCENE_CHARACTER_STATE_SCHEMA).optional(),
  objects: z.array(z.object({ name: z.string().describe("objeto o mueble que se mueve, en inglés"), where: z.string().describe("dónde está o quién lo tiene, en inglés") })).optional(),
  light: z.string().optional().describe("luz: «the desk lamp is ON», «the lamp is OFF; only the cyan window light»"),
});

const SHOT_SCHEMA = z.object({
  clip_kind: CLIP_KIND_SCHEMA,
  duration_seconds: z.number().optional().describe("duración del clip en segundos; en una escena montada, la suma de sus planos (≤ 15 s; más larga → dos clips encadenados)"),
  description: z
    .string()
    .describe(
      "ESCENA MONTADA: la ESCENA en ≤ 35 palabras, en español con @alias: dónde (@alias del sitio), quién sale y en qué lado, qué pasa y la luz; " +
        "sin planos ni tamaños (van en `timeline`). PLANO A PLANO: " +
        "la DESCRIPCIÓN DEL PLANO, CORTA (≤ 40 palabras, como Buzzy), en español con @alias: tamaño de plano y ángulo " +
        "(«Plano medio, en tres cuartos»; casi siempre medio, primer plano o detalle), quién sale y en qué lado del cuadro, qué hace, " +
        "el objeto que importa y la luz en pocas palabras (las MISMAS en toda la escena). NO describas la habitación ni dónde está " +
        "cada mueble: eso lo pone la hoja de la localización (@alias del sitio). NADA MÁS: ni estilo visual, ni movimiento de cámara (`camera_motion`), ni diálogo (`lines`), " +
        "ni sonido (`sound`), ni rótulos (`on_screen_text`), ni tiempos (`timeline`), ni el «así termina» (`last_frame_context`): " +
        "todo eso tiene su campo y lo coloca el compilador. En un \"continue\", parte " +
        "del «así termina» del clip anterior: no hagas entrar ni sentarse a quien ya está.",
    ),
  characters: z.array(z.string()).optional().describe("nombres (exactos) de los personajes del inventario que aparecen en el plano"),
  props: z.array(z.string()).optional().describe("nombres (exactos) de los objetos del inventario que aparecen en el plano (máx. 1-2)"),
  wardrobe: WARDROBE_SCHEMA,
  camera_motion: z.string().optional().describe("SOLO plano a plano (en una escena montada la cámara va en el `shot` de cada plano): la cámara EN INGLÉS y en ≤ 12 palabras, una sola: casi siempre «Static camera, tripod.» o un movimiento lento («Slow push-in to a close-up.»); referencia en references/10-direccion-camara.md. Va aquí y NO en la descripción"),
  requires_lip_sync: z.boolean().optional().describe("true si hay personaje hablando en pantalla (lip-sync)"),
  audio_mode: z
    .enum(["references", "model"])
    .optional()
    .describe(
      'Omítelo: las voces van SIEMPRE por referencia ("references", la voz guardada de cada personaje). ' +
        '"model" (voz inventada por el modelo) no se usa en plan_shots.',
    ),
  transition: z
    .enum(["continue", "cut"])
    .optional()
    .describe("Transición desde el clip anterior: 'continue' = encadenado (empieza en su último fotograma; su primer plano sigue desde el «así termina»), cuando la acción CRUZA la unión en el mismo instante (un gesto en marcha, dos personajes en contacto); 'cut' = abre en otro momento o encuadre (contraplano, reacción, salto de tiempo; el último fotograma viaja como referencia de continuidad). Escena nueva = 'cut'. Por defecto 'cut'."),
  location: z.string().optional().describe("Nombre (exacto) de la localización del plano, si no es la dominante del nodo"),
  music_override: z
    .string()
    .optional()
    .describe('Obsoleto: los clips NUNCA llevan música (solo diálogo y efectos); la banda sonora va en el montaje. Se ignora.'),
  lines: z.array(LINE_SCHEMA).optional().describe("Voz en off del clip (narración), en orden. El DIÁLOGO va en `timeline[].dialogue`, en el plano donde se dice (en plano a plano con un solo tramo también vale aquí)."),
  last_frame_context: z
    .string()
    .optional()
    .describe(
      "«Así termina»: cómo queda el ÚLTIMO fotograma de este clip, en UNA frase (≤ 25 palabras) y con @alias: quién se ve y en qué lado, " +
        "de pie o sentado y qué tiene en las manos. Va aparte de `description`. El clip siguiente \"continue\" empieza exactamente aquí. " +
        "Escríbelo en TODOS los clips.",
    ),
  axis: z
    .string()
    .optional()
    .describe(
      "EJE de la escena en UNA frase, en español con @alias: dónde está la cámara respecto al decorado y quién queda a " +
        "cada lado del cuadro («la cámara al sur del banco de trabajo; @elian a la izquierda, @bibo a la derecha»). " +
        "El MISMO texto en todos los planos de la escena (no cruces el eje). Escríbelo en TODOS los planos.",
    ),
  timeline: TIMELINE_SCHEMA,
  sound: SOUND_SCHEMA,
  on_screen_text: ON_SCREEN_TEXT_SCHEMA,
  framing: z.string().optional().describe("SOLO plano a plano con memoria de escena (set_scene_memory): el ENCUADRE en inglés y en ≤ 20 palabras («medium shot of Elian Vale from the workbench side: the round window behind him, the door off-screen on the LEFT»). Dos planos con el mismo encuadre empiezan igual («wide shot, the whole room»): el segundo usa el fotograma del primero como guía de cámara."),
  start_context: z.string().optional().describe("SOLO plano a plano con memoria de escena: «así empieza», el PRIMER instante del plano en inglés y con @alias (≤ 35 palabras): dónde está cada uno, por posición en pantalla, y qué hace cada mano. Sin él vale el «así termina» del plano anterior de la escena (o las posiciones de inicio de la memoria en el primero). Escríbelo cuando el plano empiece distinto de como acabó el anterior."),
  state_after: SCENE_STATE_SCHEMA.optional().describe(
    "Con memoria de escena: lo que CAMBIA al terminar este clip (quién se movió y adónde, postura, hacia dónde mira al final, qué tiene en cada mano, objetos, luz). " +
      "Solo lo que cambia; el estado al empezar el clip siguiente lo calcula el código y va en su prompt.",
  ),
});

/**
 * Esquema compartido por `generate_shot`/`generate_episode`: cuesta dinero real y la ejecutan tanto el
 * Director (texto) como la UI (botones, vía `POST /api/series/[id]/tools/[name]`, mismo `run`). Los
 * campos de confirmación/opciones (`dry_run`, `generate_chain`, `break_chain`, `approve_and_generate`)
 * los rellena la UI al reintentar con el `input_patch` de la opción elegida (ver `ToolOutcome`); el
 * Director normalmente solo usa `user_confirmed_cost`/`estimated_cost_usd`.
 */
const GENERATE_BASE_SCHEMA = {
  frames_only: z
    .boolean()
    .optional()
    .describe(
      "true = solo los FOTOGRAMAS DE PARTIDA que hay que componer (planos con memoria de escena: el primero de cada escena y los cortes), " +
        "sin vídeo, para revisarlos con el usuario antes de gastar en clips (~0,05 $ cada uno). Luego generate_episode/generate_shot normal usa esos fotogramas.",
    ),
  user_confirmed_cost: z.boolean().optional().describe("true solo si el usuario ya vio el coste estimado (estimate_production_cost) y pidió generar"),
  estimated_cost_usd: z.number().optional().describe("el importe en USD que le enseñaste al usuario antes de que confirmara"),
  dry_run: z
    .boolean()
    .optional()
    .describe("true para COMPROBAR sin gastar ni encolar nada: valida, calcula el coste y devuelve avisos/opciones (lo usa la UI antes de pedir confirmación)."),
  generate_chain: z
    .boolean()
    .optional()
    .describe('Cuando un plano "continue" suelto tiene el anterior pendiente: generar también esos anteriores pendientes de la cadena, en orden.'),
  break_chain: z
    .boolean()
    .optional()
    .describe('Cuando un plano "continue" suelto tiene el anterior pendiente: generar solo este plano componiendo un fotograma nuevo (rompe la cadena solo en esta generación, no cambia el plano guardado).'),
  approve_and_generate: z
    .boolean()
    .optional()
    .describe("Solo UI (actor usuario): valida el storyboard (como approve_storyboard) y continúa generando en la misma llamada."),
  acknowledge_voice_fallback: z
    .boolean()
    .optional()
    .describe(
      "true para generar igualmente cuando algún clip con audio_mode:'references' tiene un hablante sin voz " +
        "utilizable por el modelo: esos clips pasan a audio_mode:'model' (la voz se describe por texto, sin referencia de audio).",
    ),
  set_audio_mode_model: z
    .boolean()
    .optional()
    .describe(
      "true para cambiar a audio_mode:'model' (voz generada por el modelo) los clips afectados por el aviso de " +
        "voz sin referencia, y continuar generando.",
    ),
  ignore_scene_qa: z
    .boolean()
    .optional()
    .describe(
      "Solo si el USUARIO lo decide tras ver los bloqueos del QA de la escena: true = generar igualmente con los " +
        "bloqueos del revisor de coherencia (quedan marcados como ignorados). Los de las comprobaciones fijas no se pueden ignorar.",
    ),
};

const GENERATE_SHOT_SCHEMA = z.object({
  node_code: z.string(),
  shot_order: z.number().describe("Índice del plano (0-based) a generar"),
  regenerate: z.boolean().optional().describe("true para regenerar explícitamente un plano que YA tiene clip (si no, se ignora y no hace nada)"),
  override_approval: z
    .boolean()
    .optional()
    .describe("Solo si el USUARIO pide expresamente rehacer un clip que él APROBÓ: true = rehacerlo (pierde la aprobación). Nunca por iniciativa propia."),
  ...GENERATE_BASE_SCHEMA,
});

const GENERATE_EPISODE_SCHEMA = z.object({
  node_code: z.string(),
  ...GENERATE_BASE_SCHEMA,
});

interface GenerateInput {
  node_code: string;
  frames_only?: boolean;
  shot_order?: number;
  regenerate?: boolean;
  override_approval?: boolean;
  user_confirmed_cost?: boolean;
  estimated_cost_usd?: number;
  dry_run?: boolean;
  generate_chain?: boolean;
  break_chain?: boolean;
  approve_and_generate?: boolean;
  acknowledge_voice_fallback?: boolean;
  set_audio_mode_model?: boolean;
  ignore_scene_qa?: boolean;
}

/** Cuántos clips de vídeo se generan a la vez, según el motor (DEDALO_MAX_VIDEO_JOBS y el tope por lote). */
async function videoConcurrencyLabel(): Promise<string> {
  const { maxVideoJobs, maxBatchClips } = await import("@/lib/jobs/scheduler");
  const n = Math.max(1, Math.min(maxVideoJobs(), maxBatchClips()));
  return n === 1 ? "1 clip a la vez: se procesan de uno en uno" : `${n} clips a la vez`;
}

const SCENE_MEMORY_PROP_SCHEMA = z.object({
  ref: z.string().optional().describe("@alias del objeto del inventario (su hoja viaja como referencia)"),
  name: z.string().describe("nombre corto en INGLÉS («gauntlet»)"),
  description: z.string().optional().describe("aspecto en una frase, en inglés, SOLO si el objeto no tiene hoja (`ref`); con hoja, su aspecto sale de la imagen"),
  how: z
    .string()
    .describe(
      "cómo y dónde lo lleva, en INGLÉS y por POSICIÓN EN PANTALLA, siempre igual en la escena: «ONE gauntlet only, on his RIGHT hand, always; " +
        "facing the door this is his hand closest to the door, on the LEFT side of the frame. His other hand is bare skin.»",
    ),
});

const SCENE_MEMORY_SCHEMA = z.object({
  node_code: z.string(),
  scene_id: z.string().describe("id de la escena del guion (S1, S2…)"),
  set_image_url: z.string().optional().describe("plató simplificado propio de la escena (https); sin él, la hoja de la localización"),
  layout: z.string().describe("disposición FIJA del decorado en inglés, ≤ 35 palabras: qué hay a la izquierda, al centro y a la derecha; «nothing else in the room»"),
  light: z.string().optional().describe("luz de la escena, en inglés"),
  camera_axis: z.string().describe("eje de cámara de TODA la escena en inglés: «the camera always stays on the workbench side: the door is always on the LEFT of the frame and the round window on the RIGHT»"),
  start_ambience: z.string().optional().describe("ambiente al empezar (puerta cerrada, una línea roja bajo ella…), en inglés"),
  sound: z.string().optional().describe("sonido de fondo de la escena, en inglés (lluvia en la ventana…)"),
  characters: z
    .array(
      z.object({
        ref: z.string().describe("@alias del personaje"),
        wardrobe: z.string().optional().describe("SOLO si el personaje no tiene hoja, o para decir en qué LADO va algo («copper plate on the LEFT shoulder»), en inglés. Con hoja, el aspecto (cara, pelo, ropa, colores) sale de la hoja: no lo describas; con hoja solo se usan los trozos que dicen un lado."),
        state: z.string().optional().describe("estado visible de la escena que la hoja no enseña, en inglés: cómo lleva un accesorio o qué está encendido («visor glows RED», «goggles pushed up on the forehead», «hood up»). Nunca su aspecto físico (eso es de la hoja)."),
        props: z.array(SCENE_MEMORY_PROP_SCHEMA).optional(),
        start: z.string().optional().describe("dónde está y qué hace al EMPEZAR la escena, en inglés y por posición en pantalla"),
      }),
    )
    .describe("todos los personajes que salen en la escena"),
  start_state: SCENE_STATE_SCHEMA.optional().describe(
    "ESTADO AL EMPEZAR LA ESCENA (obligatorio en las escenas con memoria): TODOS los personajes del sitio (también el escondido o el que aún no ha entrado, con in_scene false), " +
      "con place, posture, facing y cada mano; los objetos que se mueven; la luz. Cada clip suma sus cambios con state_after. El código lo escribe en cada prompt.",
  ),
});

export const SHOT_TOOLS: ToolDef[] = [
  def({
    name: "set_scene_memory",
    description:
      "Guarda la MEMORIA DE UNA ESCENA (sustituye la anterior de esa escena): decorado y su disposición, luz, eje de cámara y, por personaje, " +
      "vestuario, estado fijo, objetos con la MANO POR POSICIÓN EN PANTALLA y dónde está al empezar. Con memoria, cada plano de la escena " +
      "(clip_kind \"shot\") empieza así: el primero y cada CORTE desde un fotograma compuesto con la memoria (plató + fichas + objetos + «así " +
      "empieza»), revisable antes del vídeo; una CONTINUIDAD (\"continue\", mismo encuadre) desde el último fotograma del anterior. " +
      "Lee «Planos con memoria de escena» en references/09-planificacion-clips.md. Textos en inglés salvo los @alias.",
    schema: SCENE_MEMORY_SCHEMA,
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;
      if (node.script_doc && !node.script_doc.scenes.some((sc) => sc.id === i.scene_id)) {
        return `⚠️ La escena ${i.scene_id} no existe en el guion de ${i.node_code}.`;
      }
      const { node_code: _code, ...mem } = i;
      const memory = { ...mem, updated_at: new Date().toISOString() };
      const graph = await ctx.repo.getGraph(sid);
      const issues = graph ? [...sceneMemoryIssues(memory, graph), ...sceneStateIssues(memory.start_state, graph, "start_state")] : [];
      if (!memory.start_state?.characters?.length) issues.push("Falta el estado de inicio (start_state): sin él, ningún clip sabe dónde está cada uno ni qué lleva en cada mano.");
      const others = (node.scene_memories ?? []).filter((m) => m.scene_id !== i.scene_id);
      await ctx.repo.updateNode(node.id, { scene_memories: [...others, memory] });
      // Los fotogramas de partida compuestos con la memoria anterior ya no valen: se recomponen al generar.
      const stale = (graph?.shots ?? []).filter((s) => s.node_id === node.id && s.scene_id === i.scene_id && s.clip_kind !== "scene" && s.start_frame_url);
      const toReset = graph ? stale.filter((s) => composesFromMemory({ ...graph, nodes: graph.nodes.map((n) => (n.id === node.id ? { ...n, scene_memories: [...others, memory] } : n)) }, s)) : [];
      for (const s of toReset) await ctx.repo.updateShot(s.id, { start_frame_url: null, clip_stale: s.clip_video_url ? true : s.clip_stale ?? false });
      ctx.emit({ type: "patch", seriesId: sid });
      const reset = toReset.length ? ` ${toReset.length} fotograma(s) de partida se recompondrán al generar.` : "";
      const warn = issues.length ? `\n\n⚠️ Avisos:\n- ${issues.join("\n- ")}` : "";
      return `Memoria de la escena ${i.scene_id} de ${i.node_code} guardada (${memory.characters.length} personaje(s)).${reset}${warn}`;
    },
  }),
  def({
    name: "plan_shots",
    description:
      "Descompone un episodio (nodo) en planos (clips) DESDE su guion estructurado aprobado (script_doc). " +
      "Cada plano lleva scene_id y beat_ids que indican qué escena y beats del guion cubre. El diálogo sale " +
      "de los beats (on_screen=true → línea de diálogo en el clip; on_screen=false → narración en el montaje). " +
      "El vestuario decide qué hoja de referencia se adjunta. REEMPLAZA todos los planos del nodo (pásale siempre " +
      "la lista completa). Valida duración/cadenas y devuelve avisos (no errores). Lee `references/09-planificacion-clips.md` " +
      "antes de llamarla (sobre todo «Escena montada»). Por defecto cada clip es una ESCENA MONTADA (clip_kind \"scene\"): " +
      "una generación de ≤ 15 s por escena (o por tramo de una escena larga) con la escena en `description` (≤ 35 palabras), " +
      "el eje en `axis` y 2-6 planos en `timeline` (encuadre en `shot` + acción ≤ 15 palabras, cada uno de 1,5-4 s, casi todos medios " +
      "y primeros planos; lo que se dice en cada plano, literal, en su `dialogue`). Plano a plano (clip_kind \"shot\") solo para planos sueltos. Solo pasa las comprobaciones fijas. Para corregir planos ya creados usa update_shot, no vuelvas " +
      "a llamar a plan_shots.",
    schema: z.object({
      node_code: z.string(),
      replace: z
        .boolean()
        .optional()
        .describe(
          "Si el nodo ya tiene planos con imagen/vídeo generado, por seguridad no se borran y la llamada " +
            "no cambia nada salvo que pongas replace:true (se perderán esos clips generados).",
        ),
      shots: z.array(SHOT_SCHEMA.extend({
        scene_id: z.string().describe("id de la escena del guion (S1, S2…)"),
        beat_ids: z.array(z.string()).optional().describe("ids de los beats del guion que cubre este plano (S1.B1, S1.B2…)"),
      })),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;

      // Puerta: exige guion estructurado aprobado
      if (!node.script_doc) {
        return `⚠️ El episodio ${i.node_code} no tiene guion estructurado. Usa write_episode_script primero para escribir el guion.`;
      }
      if (node.script_doc.status !== "approved") {
        const status = node.script_doc.status === "in_review" ? "en revisión" : "borrador";
        return `⚠️ El guion del episodio ${i.node_code} está en estado '${status}', no aprobado. Llama a ${node.script_doc.status === "draft" ? "review_episode_script y luego " : ""}approve_episode_script antes de planificar los planos.`;
      }

      // Validar que todos los scene_id y beat_ids existen en el guion
      const scriptDoc = node.script_doc;
      const sceneIds = new Set(scriptDoc.scenes.map((s) => s.id));
      const beatIds = new Set(scriptDoc.scenes.flatMap((s) => s.beats.map((b) => b.id)));
      const warnings: string[] = [];

      for (const sh of i.shots) {
        if (!sceneIds.has(sh.scene_id)) {
          warnings.push(`Clip con scene_id '${sh.scene_id}' no existe en el guion. Corrígelo.`);
        }
        for (const beatId of sh.beat_ids ?? []) {
          if (!beatIds.has(beatId)) {
            warnings.push(`Clip con beat_id '${beatId}' no existe en el guion. Corrígelo.`);
          }
        }
      }

      // Comprobar que todos los beats están cubiertos por algún plano
      const coveredBeats = new Set(i.shots.flatMap((s) => s.beat_ids ?? []));
      const uncoveredBeats = [...beatIds].filter((b) => !coveredBeats.has(b));
      if (uncoveredBeats.length) {
        warnings.push(`Beats del guion sin cubrir por ningún plano: ${uncoveredBeats.join(", ")}. Asegúrate de que todos los beats tienen su plano.`);
      }

      const series = await ctx.repo.getSeries(sid);
      const chars = await ctx.repo.listCharacters(sid);
      const locs = await ctx.repo.listLocations(sid);
      const props = await ctx.repo.listProps(sid);

      // REEMPLAZO (no acumulación): si el nodo ya tiene planos, volver a planificar los sustituye.
      const existing = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
      const generated = existing.filter((s) => s.clip_video_url || s.start_frame_url);
      if (existing.length && generated.length && !i.replace) {
        return (
          `El nodo ${i.node_code} ya tiene ${existing.length} plano(s), ${generated.length} con imagen/vídeo YA generado. ` +
          `No he cambiado nada para no destruir ese trabajo. Si quieres rehacer el episodio entero desde cero, vuelve a ` +
          `llamar con replace:true (se borrarán también los clips generados); si solo quieres retocar, edita los planos existentes.`
        );
      }
      for (const s of existing) {
        await ctx.repo.deleteLinesOfShot(s.id);
        await ctx.repo.deleteShot(s.id);
      }

      const missingLocs = new Set<string>();
      const missingProps = new Set<string>();
      // Límites de duración del modelo de la SERIE (es el que `plan_shots` estampa en cada plano nuevo:
      // el plano es el único dueño de su producción desde que se crea), consultados en vivo.
      const caps = await listAllProviderCapabilities().catch(() => null);
      const effProduction = series ? resolveEffectiveProduction(undefined, series) : null;
      const limits = effProduction
        ? resolveEffectiveModelLimits(caps, effProduction, series?.production_settings?.model_limits ?? null)
        : (series?.production_settings?.model_limits ?? null);
      const ps = series?.production_settings ?? null;
      const maxChain = 4;
      let chainRun = 0;
      let totalDuration = 0;

      let order = 0;
      // Narraciones del guion ya asignadas a algún plano (para no duplicarlas si dos planos cubren el mismo beat).
      const narrTaken = new Set<string>(i.shots.flatMap((x) => (x.lines ?? []).filter((l) => l.kind === "narration").map((l) => speechKey(l.text))));
      const narrAdded: string[] = [];
      // Personajes sin ficha: en cuántos planos salen (ver `oneOffCharacterWarnings`).
      const noSheet = new Map<string, Set<number>>();
      const noteNoSheet = (name: string | null | undefined, clipNo: number) => {
        const n = name?.trim();
        if (!n || chars.some((c) => c.name === n)) return;
        if (!noSheet.has(n)) noSheet.set(n, new Set());
        noSheet.get(n)!.add(clipNo);
      };
      let prevTransformed = false;
      for (const sh of i.shots) {
        const shotCharIds = (sh.characters ?? [])
          .map((name) => chars.find((c) => c.name === name)?.id)
          .filter((x): x is string => !!x);
        const shotPropIds = (sh.props ?? [])
          .map((name) => {
            const p = props.find((x) => x.name === name);
            if (!p) missingProps.add(name);
            return p?.id;
          })
          .filter((x): x is string => !!x);
        // Sincroniza las @menciones de la descripción con el inventario del plano: añaden personajes/
        // objetos que el guión nombra y no están en `characters`/`props`; `characters`/`props`/`location`
        // (explícitos) mandan siempre sobre lo que diga la descripción.
        const kind: "scene" | "shot" = sh.clip_kind ?? (ps?.clip_unit === "shot" ? "shot" : "scene");
        // Escena montada: también lo que nombran sus planos (alguien puede salir solo en uno).
        const mentionText = kind === "scene" ? [sh.description, ...(sh.timeline ?? []).flatMap((b) => [b.shot ?? "", b.action])].join("\n") : sh.description;
        const mentionSync = syncMentionsIntoShot(mentionText, chars, locs, props, warnings, `Clip ${order + 1}`);
        for (const id of mentionSync.character_ids) if (!shotCharIds.includes(id)) shotCharIds.push(id);
        for (const id of mentionSync.prop_ids) if (!shotPropIds.includes(id)) shotPropIds.push(id);
        const wardrobeLooks = resolveWardrobe(`Clip ${order + 1}`, sh.wardrobe, chars, shotCharIds, sh.description, warnings);
        // Tras una transformación, el siguiente plano se corta (fotograma nuevo con la hoja del vestuario final).
        if (order > 0 && (sh.transition ?? "cut") === "continue" && prevTransformed) {
          warnings.push(`Clip ${order + 1}: viene de una transformación; mejor "cut" para componer el fotograma con la hoja del vestuario nuevo.`);
        }
        prevTransformed = (wardrobeLooks ?? []).some((w) => w.looks.length > 1);
        let shotLocId: string | null = null;
        if (sh.location) {
          shotLocId = locs.find((l) => l.name === sh.location)?.id ?? null;
          if (!shotLocId) missingLocs.add(sh.location);
        }
        if (mentionSync.location_id) {
          if (shotLocId && shotLocId !== mentionSync.location_id) {
            warnings.push(`Clip ${order + 1}: la descripción menciona (@) una localización distinta de la indicada en \`location\`; se usa la indicada explícitamente.`);
          } else if (!shotLocId) {
            shotLocId = mentionSync.location_id;
          }
        }

        const duration = sh.duration_seconds ?? (kind === "scene" ? 10 : 5);
        totalDuration += duration;
        if (kind === "scene" && duration > 15.05) {
          warnings.push(`Clip ${order + 1}: escena montada de ${duration} s; ≤ 15 s por clip (divide la escena en dos clips, el segundo "continue").`);
        }
        // Lo que se dice: las frases escritas en sus planos (`timeline[].dialogue`) + `lines` (voz en off).
        const spokenInput = [...inputTimelineDialogue(sh.timeline), ...(sh.lines ?? [])];
        const speechNeeded = dialogueSecondsNeeded(spokenInput);
        if (speechNeeded > duration + 0.2) {
          warnings.push(`Clip ${order + 1}: el habla necesita ~${speechNeeded} s a ~2,5 palabras/s y el clip dura ${duration} s: alárgalo, acorta las réplicas o repártelas.`);
        }
        if (limits) {
          if (duration < limits.min_duration_seconds || duration > limits.max_duration_seconds) {
            warnings.push(
              `Clip ${order + 1}: duración ${duration}s fuera de los límites del modelo (${limits.min_duration_seconds}-${limits.max_duration_seconds}s).`,
            );
          }
        }

        const transition = sh.transition ?? "cut";
        if (transition === "continue") {
          if (order === 0) warnings.push(`Clip 1: no puede ser "continue" (es el primero del episodio); se trata como "cut".`);
          if (order > 0 && !i.shots[order - 1].last_frame_context?.trim()) {
            warnings.push(`Clip ${order + 1}: es "continue" pero el clip ${order} no tiene «así termina» (last_frame_context): escríbelo para saber de qué estado parte.`);
          }
          chainRun++;
          if (chainRun > maxChain) warnings.push(`Clip ${order + 1}: cadena de "continue" de más de ${maxChain} clips seguidos; mete un corte para reanclar la identidad.`);
        } else {
          chainRun = 0;
        }

        // Continuity states del plano: del guion (states_start de la escena) si es el primer plano de la escena
        const scene = scriptDoc.scenes.find((s) => s.id === sh.scene_id);
        const isFirstOfScene = i.shots.slice(0, order).every((prev) => prev.scene_id !== sh.scene_id);
        const continuityStates = isFirstOfScene && scene?.states_start ? scene.states_start : null;

        // on_screen_text del plano: del guion (ScriptScene.on_screen_text) si es el primer plano de la escena
        const onScreenText = isFirstOfScene && scene?.on_screen_text ? scene.on_screen_text : (sh.on_screen_text?.trim() || null);

        warnings.push(...buzzyShotWarnings(sh, `Clip ${order + 1}`, kind));
        if (kind === "shot" && WIDE_RE.test(sh.description ?? "")) {
          const prevWide = i.shots.slice(0, order).some((p) => p.scene_id === sh.scene_id && WIDE_RE.test(p.description ?? ""));
          if (prevWide) warnings.push(`Clip ${order + 1}: segundo plano general de la escena; como Buzzy, un general como mucho por escena (para situar) y el resto medios, primeros planos y detalles.`);
        }
        const split = splitTimelineDialogue(normalizeTimeline(sh.timeline, duration, `Clip ${order + 1}`, warnings, kind));
        const shot = await ctx.repo.createShot({
          series_id: sid, node_id: node.id, order_index: order,
          duration_seconds: duration, description: sh.description,
          camera_motion: kind === "scene" ? null : sh.camera_motion,
          character_ids: shotCharIds.length ? shotCharIds : null,
          wardrobe_looks: wardrobeLooks,
          prop_ids: shotPropIds.length ? shotPropIds : null,
          transition: order === 0 && transition === "continue" ? "cut" : transition,
          last_frame_context: sh.last_frame_context?.trim() || null,
          start_context: sh.start_context?.trim() || null,
          state_after: sh.state_after ?? null,
          shot_type: sh.framing?.trim() || null,
          axis: sh.axis?.trim() || null,
          clip_kind: kind,
          timeline: split.timeline,
          sound: sh.sound?.trim() || null,
          on_screen_text: onScreenText,
          location_id: shotLocId,
          requires_lip_sync: sh.requires_lip_sync ?? false,
          audio_mode: defaultAudioMode({ audio_mode: sh.audio_mode, lines: spokenInput }, chars, `Clip ${order + 1}`, warnings),
          music_override: sh.music_override ?? null,
          status: "planned",
          scene_id: sh.scene_id,
          beat_ids: sh.beat_ids?.length ? sh.beat_ids : null,
          continuity_states: continuityStates,
          // El plano es el ÚNICO dueño de su producción desde que se crea: se estampan aquí los
          // ajustes de la serie (paso 7) como valores de partida; cambiarlos luego en el plano no
          // vuelve a mirar la serie (resolución: plano > ajustes de la serie, ver `production.ts`).
          provider: ps?.provider ?? null,
          model: ps?.model ?? null,
          resolution: ps?.resolution ?? null,
          aspect_ratio: ps?.aspect_ratio ?? series?.aspect_ratio ?? null,
        });

        for (const name of sh.characters ?? []) noteNoSheet(name, order + 1);
        for (const line of spokenInput) if (line.kind === "dialogue") noteNoSheet(line.character, order + 1);
        let lineOrder = 0;
        for (const line of clipLines(split.spoken, sh.lines, kind, split.timeline, `Clip ${order + 1}`, warnings)) {
          const who = lineSpeaker(line, chars, `Clip ${order + 1}`, warnings);
          await ctx.repo.createLine({
            series_id: sid, node_id: node.id, shot_id: shot.id, beat_index: line.beat_index, order_index: lineOrder++,
            kind: line.kind, character_id: who.character_id, speaker: who.speaker,
            text: line.text, voice_fx: line.voice_fx ?? null,
          });
        }
        for (const d of scriptNarrationsFor(scriptDoc, sh.beat_ids, narrTaken)) {
          const who = lineSpeaker({ kind: "narration" }, chars, `Clip ${order + 1}`, warnings);
          await ctx.repo.createLine({
            series_id: sid, node_id: node.id, shot_id: shot.id, order_index: lineOrder++,
            kind: "narration", character_id: who.character_id, speaker: who.speaker, text: d.text,
            voice_fx: d.voice_fx ?? null,
          });
          narrAdded.push(`clip ${order + 1}: «${d.text}»`);
        }
        order++;
      }

      if (series?.episode_duration_seconds) {
        const tolerance = series.episode_duration_seconds * 0.15;
        if (Math.abs(totalDuration - series.episode_duration_seconds) > tolerance) {
          warnings.push(
            `Duración total del episodio (${totalDuration}s) se aleja más de un 15% de la acordada (${series.episode_duration_seconds}s).`,
          );
        }
      }
      warnings.push(...oneOffCharacterWarnings(noSheet));
      if (missingLocs.size) warnings.push(`Localizaciones no encontradas en el inventario (créalas y reasigna): ${[...missingLocs].join(", ")}.`);
      if (missingProps.size) warnings.push(`Objetos no encontrados en el inventario (créalos y reasigna): ${[...missingProps].join(", ")}.`);
      if (narrAdded.length) {
        warnings.push(
          `ℹ️ Voz en off del guion añadida como línea de narración (no es un error, no la quites: no entra en el clip, ` +
            `la pone el montaje): ${narrAdded.join("; ")}.`,
        );
      }

      // Sin repaso con LLM al planificar (26-12-2026, v5: «quita el QA antes de planificar y después de cada
      // toma»): solo las comprobaciones fijas del compilador (hojas, voces, fotogramas), gratis e instantáneas.
      // La revisión de coherencia queda para cuando el usuario la pida (review_shots).
      const fixedQa = await qaShots({ graph: (await ctx.repo.getGraph(sid))!, shots: (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id).sort((x, y) => x.order_index - y.order_index), review: "saved" });
      const qaBlock = fixedQa.some((r) => r.blockers.length || r.warnings.length)
        ? `\n\n🔎 ${qaReportText(fixedQa, i.node_code)}\nSon comprobaciones fijas (faltan hojas, voces o imágenes): corrígelas con update_shot o pregúntale al usuario lo que no es del clip.`
        : "";
      ctx.emit({ type: "patch", seriesId: sid });
      const replaced = existing.length ? ` (reemplazados ${existing.length} plano(s) previos del nodo)` : "";
      const warnBlock = warnings.length ? `\n\n⚠️ Avisos:\n- ${warnings.join("\n- ")}` : "";
      return `Planificados ${i.shots.length} planos para ${i.node_code}${replaced}.${warnBlock}${qaBlock}`;
    },
  }),

  def({
    name: "update_shot",
    description:
      "Modifica campos de un solo plano sin replanificar el episodio entero. Si cambia algo que afecta " +
      "a la imagen inicial (descripción, personajes, vestuario, localización, objetos, transición), marca " +
      "el clip como desfasado (`clip_stale`) y también el siguiente si está encadenado con él. " +
      "`lines` REEMPLAZA solo las líneas de ESTE plano (no toca los demás, a diferencia de `plan_shots`): " +
      "pásale la lista completa de intervenciones que debe tener (narración o diálogo); el diálogo va aquí, " +
      "NUNCA escrito entre llaves u otra marca dentro de `description` (eso no lo lee el compilador de voz).",
    schema: z.object({
      shot_id: z.string(),
      clip_kind: CLIP_KIND_SCHEMA,
      scene_id: z.string().optional().describe("Escena del guion que cubre el plano (S1, S2…)"),
      beat_ids: z.array(z.string()).optional().describe("Beats del guion que cubre (S1.B1…). Las narraciones de esos beats que falten se añaden como líneas"),
      duration_seconds: z.number().optional(),
      description: z
        .string()
        .optional()
        .describe("Solo la descripción de la escena (encuadre, quién, dónde, qué hace, lugar, momento del día y luz, con @alias); sin estilo, movimiento de cámara ni diálogo"),
      characters: z.array(z.string()).optional(),
      lines: z.array(LINE_SCHEMA).optional().describe("Intervenciones habladas de ESTE plano (narración o diálogo), en orden; reemplaza las que tuviera."),
      wardrobe: WARDROBE_SCHEMA.describe(
        "Vestuario de cada personaje del plano (sustituye al anterior; [] = todos con el por defecto). " +
          "Si cambias la descripción y cambia lo que lleva alguien, actualízalo también.",
      ),
      props: z.array(z.string()).optional(),
      camera_motion: z.string().optional().describe("El movimiento de cámara en inglés, del catálogo references/10b-catalogo-movimientos.md; nunca en la descripción"),
      requires_lip_sync: z.boolean().optional(),
      audio_mode: z
        .enum(["references", "model"])
        .optional()
        .describe(
          'Las voces van SIEMPRE por referencia ("references": la voz guardada del personaje). "model" (voz ' +
            "inventada por el modelo) solo si el USUARIO lo pide expresamente para este clip; nunca por iniciativa propia.",
        ),
      transition: z.enum(["continue", "cut"]).optional(),
      location: z.string().optional(),
      music_override: z.string().optional(),
      generation_mode: z
        .enum(["r2v", "first_last"])
        .optional()
        .describe(
          'Modo del clip: "r2v" = Omni Reference (por defecto: ancla personajes, lugar, objetos y voces con ' +
            'referencias); "first_last" = Start & end frame (las mismas referencias más start_frame_url y end_frame_url: el vídeo va de una a otra; ' +
            "solo con modelos que lo admiten, ver list_video_models). Solo si el usuario lo pide.",
        ),
      start_frame_url: z.string().url().nullable().optional().describe("Primer fotograma del clip (imagen https, va como `image`). En Start & end frame, la imagen de inicio (vacío en un 'continue' = último fotograma del anterior). En Omni Reference encadenado lo fija solo la continuidad: no lo toques"),
      end_frame_url: z.string().url().nullable().optional().describe("Start & end frame: imagen https con la que termina el clip (obligatoria en ese modo)"),
      last_frame_context: z
    .string()
    .optional()
    .describe(
      "«Así termina»: cómo queda el ÚLTIMO fotograma de este clip, en 1-3 frases y con @alias: quién se ve y dónde " +
        "(izquierda/centro/derecha), de pie o sentado, qué tiene en las manos, los objetos que importan contados " +
        "(«queda UNA manzana en el plato») y quién ha salido de cuadro. Va aparte de `description` (no la ensucies " +
        "con esto). El clip siguiente \"continue\" empieza exactamente aquí: su acción parte de este estado. " +
        "Si cambias la acción y cambia cómo acaba, actualízalo; revisa también el clip siguiente si es \"continue\".",
    ),
      axis: z.string().optional().describe("Eje de la escena en una frase (ver plan_shots). Vacío = sin eje."),
      framing: z.string().optional().describe("SOLO plano a plano con memoria de escena (set_scene_memory): el ENCUADRE en inglés y en ≤ 20 palabras («medium shot of Elian Vale from the workbench side: the round window behind him, the door off-screen on the LEFT»). Dos planos con el mismo encuadre empiezan igual («wide shot, the whole room»): el segundo usa el fotograma del primero como guía de cámara."),
      start_context: z.string().optional().describe("SOLO plano a plano con memoria de escena: «así empieza», el PRIMER instante del plano en inglés y con @alias (≤ 35 palabras): dónde está cada uno, por posición en pantalla, y qué hace cada mano. Sin él vale el «así termina» del plano anterior de la escena (o las posiciones de inicio de la memoria en el primero). Escríbelo cuando el plano empiece distinto de como acabó el anterior."),
      state_after: SCENE_STATE_SCHEMA.nullable().optional().describe("Lo que cambia al terminar el clip (sustituye al anterior; null = nada cambia). Ver plan_shots."),
      timeline: TIMELINE_SCHEMA.describe("Línea de tiempo del clip (sustituye a la anterior; [] = sin tramos). Ver plan_shots."),
      sound: SOUND_SCHEMA,
      on_screen_text: ON_SCREEN_TEXT_SCHEMA,
      ignore_continuity_conflicts: z
        .boolean()
        .optional()
        .describe(
          "Solo si el usuario lo decide tras ver el aviso de continuidad (el guion contradice el último fotograma real del " +
            "clip anterior): true = generar igualmente con esas contradicciones. Vale solo para la comprobación actual.",
        ),
      ignore_review_blockers: z
        .boolean()
        .optional()
        .describe(
          "Solo si el usuario lo decide tras ver los bloqueos del revisor de coherencia (review_shots): true = generar este " +
            "clip igualmente. Vale solo para la revisión actual: si el clip cambia, se revisa de nuevo.",
        ),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const { shot_id, characters, props, location, wardrobe, lines, ignore_continuity_conflicts, ignore_review_blockers, ...rest } = i;
      const warnings0: string[] = [];
      const patch: Record<string, unknown> = { ...rest };
      if (rest.last_frame_context !== undefined) patch.last_frame_context = rest.last_frame_context.trim() || null;
      if (rest.sound !== undefined) patch.sound = rest.sound.trim() || null;
      if (rest.axis !== undefined) patch.axis = rest.axis.trim() || null;
      delete patch.framing;
      if (rest.framing !== undefined) patch.shot_type = rest.framing.trim() || null;
      if (rest.start_context !== undefined) patch.start_context = rest.start_context.trim() || null;
      if (rest.state_after !== undefined) patch.state_after = rest.state_after ?? null;
      if (rest.on_screen_text !== undefined) patch.on_screen_text = rest.on_screen_text.trim() || null;
      // Diálogo escrito en los planos de la nueva línea de tiempo (si lo trae, sustituye al diálogo del clip).
      let timelineSpoken: PlacedLine[] | null = null;
      let shotKind: "scene" | "shot" = "shot";
      if (rest.timeline !== undefined) {
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        shotKind = (rest.clip_kind ?? current?.clip_kind) === "scene" ? "scene" : "shot";
        const split = splitTimelineDialogue(normalizeTimeline(rest.timeline, rest.duration_seconds ?? current?.duration_seconds ?? 5, "Plano", warnings0, shotKind));
        patch.timeline = split.timeline;
        if (split.spoken.length) timelineSpoken = split.spoken;
      }
      if (ignore_continuity_conflicts !== undefined) {
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        if (current?.continuity_check) patch.continuity_check = { ...current.continuity_check, ignored: ignore_continuity_conflicts };
        else warnings0.push("ignore_continuity_conflicts: este plano aún no tiene comprobación de continuidad; no hay nada que ignorar.");
      }
      if (ignore_review_blockers !== undefined) {
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        if (current?.scene_review) patch.scene_review = { ...current.scene_review, ignored: ignore_review_blockers };
        else warnings0.push("ignore_review_blockers: este clip aún no tiene revisión de coherencia (usa review_shots); no hay nada que ignorar.");
      }
      const warnings: string[] = warnings0;
      const affectsImage = ["description", "axis", "framing", "start_context", "characters", "wardrobe", "props", "transition", "location", "generation_mode", "start_frame_url", "end_frame_url"].some(
        (k) => (i as Record<string, unknown>)[k] !== undefined,
      );

      if (characters !== undefined) {
        const chars = await ctx.repo.listCharacters(sid);
        patch.character_ids = characters.map((n) => chars.find((c) => c.name === n)?.id).filter((x): x is string => !!x) || null;
      }
      if (wardrobe !== undefined || i.description !== undefined || characters !== undefined) {
        const chars = await ctx.repo.listCharacters(sid);
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        const charIds = [...((patch.character_ids as string[] | null | undefined) ?? current?.character_ids ?? [])];
        const description = i.description ?? current?.description ?? undefined;
        if (wardrobe !== undefined) {
          patch.wardrobe_looks = resolveWardrobe("Plano", wardrobe, chars, charIds, description, warnings);
          patch.character_ids = charIds.length ? charIds : null;
        } else {
          // Sin vestuario nuevo: solo comprueba que la descripción no pida uno que no está indicado.
          const kept = (current?.wardrobe_looks ?? []).filter((w) => charIds.includes(w.character_id));
          const asInput = kept.map((w) => ({ character: chars.find((c) => c.id === w.character_id)?.name ?? "", looks: w.looks }));
          patch.wardrobe_looks = resolveWardrobe("Plano", asInput, chars, charIds, description, warnings);
        }
      }
      if (props !== undefined) {
        const propsList = await ctx.repo.listProps(sid);
        patch.prop_ids = props.map((n) => propsList.find((p) => p.name === n)?.id).filter((x): x is string => !!x) || null;
      }
      if (location !== undefined) {
        const locs = await ctx.repo.listLocations(sid);
        patch.location_id = locs.find((l) => l.name === location)?.id ?? null;
      }

      // @menciones de la descripción: se sincronizan con el inventario del plano. Los campos
      // explícitos (characters/props/location) siempre mandan; esto solo añade lo que la descripción
      // nombra y no se había indicado, y avisa de los alias desconocidos.
      if (i.description !== undefined || characters !== undefined || props !== undefined || location !== undefined || wardrobe !== undefined) {
        const chars = await ctx.repo.listCharacters(sid);
        const propsList = await ctx.repo.listProps(sid);
        const locs = await ctx.repo.listLocations(sid);
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        const description = i.description ?? current?.description ?? undefined;
        const mentionSync = syncMentionsIntoShot(description, chars, locs, propsList, warnings, "Plano");

        const charIds = [...((patch.character_ids as string[] | null | undefined) ?? current?.character_ids ?? [])];
        if (mentionSync.character_ids.some((id) => !charIds.includes(id))) {
          for (const id of mentionSync.character_ids) if (!charIds.includes(id)) charIds.push(id);
          patch.character_ids = charIds;
        }

        const propIds = [...((patch.prop_ids as string[] | null | undefined) ?? current?.prop_ids ?? [])];
        if (mentionSync.prop_ids.some((id) => !propIds.includes(id))) {
          for (const id of mentionSync.prop_ids) if (!propIds.includes(id)) propIds.push(id);
          patch.prop_ids = propIds;
        }

        if (mentionSync.location_id) {
          const explicitLocId = location !== undefined ? (patch.location_id as string | null) : (current?.location_id ?? null);
          if (explicitLocId && explicitLocId !== mentionSync.location_id) {
            warnings.push(`Plano: la descripción menciona (@) una localización distinta de la indicada en \`location\`; se usa la indicada explícitamente.`);
          } else if (!explicitLocId && location === undefined) {
            patch.location_id = mentionSync.location_id;
          }
        }
      }
      if (affectsImage || lines !== undefined || timelineSpoken) patch.clip_stale = true;
      // Memoria de escena: otro encuadre u otro «así empieza» = otro fotograma de partida (se recompone).
      if (i.framing !== undefined || i.start_context !== undefined) patch.start_frame_url = null;

      const shot = await ctx.repo.updateShot(shot_id, patch);

      // `lines` reemplaza SOLO las de este plano (plan_shots hace lo mismo pero para todo el nodo).
      const existingLines = ((await ctx.repo.getGraph(sid))?.lines ?? []).filter((l) => l.shot_id === shot_id).sort((a, b) => a.order_index - b.order_index);
      const rebuildLines = lines !== undefined || !!timelineSpoken;
      // Frases nuevas del clip: el diálogo de los planos (si viene) o el de `lines` o el que ya tenía; la voz en off, de `lines` o la que tenía.
      const keptDialogue: PlacedLine[] = existingLines
        .filter((l) => l.kind === "dialogue")
        .map((l) => ({ kind: "dialogue", character: l.speaker, text: l.text, voice_fx: l.voice_fx ?? undefined, beat_index: l.beat_index ?? null }));
      const keptNarration = existingLines
        .filter((l) => l.kind === "narration")
        .map((l) => ({ kind: "narration" as const, character: l.speaker ?? undefined, text: l.text, voice_fx: l.voice_fx ?? undefined }));
      const newLines: PlacedLine[] = !rebuildLines
        ? []
        : timelineSpoken
          ? clipLines(timelineSpoken, lines ?? keptNarration, shotKind, patch.timeline as Shot["timeline"], "Plano", warnings)
          : clipLines([], [...(lines ?? []).filter((l) => l.kind === "dialogue"), ...(lines ?? keptNarration).filter((l) => l.kind === "narration")], shotKind, (patch.timeline as Shot["timeline"]) ?? shot.timeline, "Plano", warnings);
      if (!rebuildLines && rest.timeline !== undefined) {
        const n = (patch.timeline as Shot["timeline"])?.length ?? 0;
        const out = keptDialogue.filter((l) => typeof l.beat_index === "number" && l.beat_index >= n);
        if (out.length) warnings.push(`La nueva línea de tiempo tiene ${n} plano(s) y ${out.length} frase(s) estaban en un plano que ya no existe: vuelve a escribir el diálogo en el \`dialogue\` de cada plano.`);
      }
      if (lines !== undefined || timelineSpoken || i.duration_seconds !== undefined) {
        const cur = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        const textLines = rebuildLines ? newLines : existingLines;
        const dur = i.duration_seconds ?? cur?.duration_seconds ?? 0;
        const speechNeeded = dialogueSecondsNeeded(textLines);
        if (dur && speechNeeded > dur + 0.2) {
          warnings.push(`El habla necesita ~${speechNeeded} s a ~2,5 palabras/s y el clip dura ${dur} s: alárgalo, acorta las réplicas o repártelas.`);
        }
      }
      if (rebuildLines) {
        await ctx.repo.deleteLinesOfShot(shot_id);
        const chars = await ctx.repo.listCharacters(sid);
        let lineOrder = 0;
        for (const line of newLines) {
          const who = lineSpeaker(line, chars, "Plano", warnings);
          await ctx.repo.createLine({
            series_id: sid, node_id: shot.node_id, shot_id, beat_index: line.beat_index, order_index: lineOrder++,
            kind: line.kind, character_id: who.character_id, speaker: who.speaker,
            text: line.text, voice_fx: line.voice_fx ?? null,
          });
        }
      }
      // Narraciones del guion de los beats del plano que no estén ya en ningún plano del episodio.
      if (rebuildLines || i.beat_ids !== undefined) {
        const node = await ctx.repo.getNode(shot.node_id);
        const beatIds = i.beat_ids ?? shot.beat_ids ?? null;
        if (node?.script_doc && beatIds?.length) {
          const graph = await ctx.repo.getGraph(sid);
          const nodeShotIds = new Set((graph?.shots ?? []).filter((s) => s.node_id === shot.node_id).map((s) => s.id));
          const nodeLines = (graph?.lines ?? []).filter((l) => nodeShotIds.has(l.shot_id ?? ""));
          const taken = new Set(nodeLines.filter((l) => l.kind === "narration").map((l) => speechKey(l.text)));
          const missing = scriptNarrationsFor(node.script_doc, beatIds, taken);
          if (missing.length) {
            const chars = await ctx.repo.listCharacters(sid);
            let lineOrder = nodeLines.filter((l) => l.shot_id === shot_id).length;
            for (const d of missing) {
              const who = lineSpeaker({ kind: "narration" }, chars, "Plano", warnings);
              await ctx.repo.createLine({
                series_id: sid, node_id: shot.node_id, shot_id, order_index: lineOrder++,
                kind: "narration", character_id: who.character_id, speaker: who.speaker, text: d.text,
                voice_fx: d.voice_fx ?? null,
              });
            }
            warnings.push(`ℹ️ Voz en off del guion añadida a este plano (va en el montaje, no en el clip): ${missing.map((d) => `«${d.text}»`).join(" ")}`);
          }
        }
      }

      // Si el siguiente plano del nodo está encadenado (continue) con este, también queda desfasado:
      // su fotograma inicial depende del fotograma final de este.
      if (affectsImage) {
        const siblings = (await ctx.repo.listShots(sid))
          .filter((s) => s.node_id === shot.node_id)
          .sort((a, b) => a.order_index - b.order_index);
        const idx = siblings.findIndex((s) => s.id === shot.id);
        const next = idx >= 0 ? siblings[idx + 1] : undefined;
        if (next && (next.transition ?? "continue") === "continue" && next.clip_video_url) {
          await ctx.repo.updateShot(next.id, { clip_stale: true });
        }
      }

      // Cambio de modo o de transición: la continuidad vuelve a fijar el inicio de los encadenados en
      // Omni Reference (`start_frame_url` = último fotograma del anterior).
      if (i.generation_mode !== undefined || i.transition !== undefined) {
        const { applyContinuity } = await import("@/lib/continuity");
        await applyContinuity(ctx.repo, sid, shot.node_id);
      }

      ctx.emit({ type: "patch", seriesId: sid });
      const warnBlock = warnings.length ? `\n\n⚠️ Avisos:\n- ${warnings.join("\n- ")}` : "";
      return `Plano actualizado (orden ${shot.order_index}).${warnBlock}`;
    },
  }),

  def({
    name: "review_shots",
    description:
      "QA de la escena ANTES de generar (no genera ni cuesta vídeo): revisa un clip (shot_order) o todos los de un " +
      "episodio. Pasa las comprobaciones fijas (hojas de referencia, voces, imágenes, fotogramas…) y la revisión de " +
      "coherencia del prompt compilado entero (contradicciones entre secciones, hora del día y luz, END STATE alcanzable, " +
      "continuidad con el clip anterior, personajes, rasgos de identidad, habla). Devuelve por clip los BLOQUEOS y AVISOS " +
      "con dónde y cómo arreglarlos. Úsala cuando el usuario pida revisar, al terminar de planificar un episodio y tras " +
      "corregir con update_shot (para confirmar). Las reglas están en references/15-qa-escena.md. La revisión se guarda " +
      "por clip y solo se repite si el clip cambió (force:true la repite).",
    schema: z.object({
      node_code: z.string(),
      shot_order: z.number().optional().describe("Índice del clip (0-based); sin él, todos los clips del episodio"),
      force: z.boolean().optional().describe("true para repetir la revisión aunque el clip no haya cambiado"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;
      const graph = await ctx.repo.getGraph(sid);
      if (!graph) return "No se pudo cargar la serie.";
      const shots = graph.shots
        .filter((s) => s.node_id === node.id && (i.shot_order === undefined || s.order_index === i.shot_order))
        .sort((a, b) => a.order_index - b.order_index);
      if (!shots.length) return `No hay clip${i.shot_order !== undefined ? ` con orden ${i.shot_order}` : "s"} en ${i.node_code}.`;
      const results: ShotQA[] = await qaShots({ graph, shots, review: "run", force: i.force, updateShot: (id, patch) => ctx.repo.updateShot(id, patch) });
      ctx.emit({ type: "patch", seriesId: sid });
      return (
        qaReportText(results, i.node_code) +
        (results.some((r) => r.blockers.length || r.warnings.length)
          ? "\n\nSi estás planificando, corrígelos tú (update_shot) y vuelve a revisar hasta que no quede ninguno. Si el guion " +
            "lo ha tocado el usuario, enséñale cada hallazgo con su arreglo y corrígelo cuando diga que sí. No generes con bloqueos."
          : "")
      );
    },
  }),

  def({
    name: "review_scene_continuity",
    description:
      "Hoja de continuidad de las escenas de un episodio ANTES de generar (no genera vídeo; ~0,05-0,15 $ por escena, " +
      "de texto): lee TODOS los planos de cada escena en orden y devuelve el estado tras cada plano (quién está a qué " +
      "lado y junto a qué, vestuario, objetos, luz, sonidos que siguen), los fallos del guion entre planos (lados " +
      "cambiados, alguien que aparece en otro sitio, un objeto o accesorio que cambia sin verse, una acción brusca sin " +
      "preparar, una frase pegada al final del clip) y los sonidos que deben cruzar el corte (van al montaje con " +
      "update_montage.add_sfx). Úsala al terminar de planificar un episodio, junto con review_shots. También corre sola " +
      "al generar. Se guarda por escena y solo se repite si cambió algún plano (force:true la repite).",
    schema: z.object({
      node_code: z.string(),
      scene_id: z.string().optional().describe("Escena concreta (Shot.scene_id); sin ella, todas las del episodio"),
      force: z.boolean().optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el nodo ${i.node_code}.`;
      const graph = await ctx.repo.getGraph(sid);
      if (!graph) return "No se pudo cargar la serie.";
      const shots = graph.shots.filter((s) => s.node_id === node.id && (!i.scene_id || s.scene_id === i.scene_id));
      if (!shots.length) return `No hay planos${i.scene_id ? ` en la escena ${i.scene_id}` : ""} en ${i.node_code}.`;
      const scenes = [...new Set(shots.map((s) => s.scene_id ?? null))].filter((sc) => sceneShots(graph, node.id, sc).length >= 2);
      if (!scenes.length) return "Ninguna escena tiene dos planos o más: no hay continuidad entre planos que revisar.";
      const sheets = await ensureSceneContinuity({ graph, node, targets: shots, force: i.force, updateNode: (id, patch) => ctx.repo.updateNode(id, patch) });
      if (!sheets.length) return "No se pudo hacer la revisión de continuidad (sin modelo de texto disponible). Usa review_shots.";
      ctx.emit({ type: "patch", seriesId: sid });
      const cost = sheets.reduce((a, s) => a + (s.cost_usd ?? 0), 0);
      return (
        `Hoja de continuidad de ${i.node_code} (${sheets.length} escena(s), ~$${cost.toFixed(3)}):\n\n${continuityReportText(sheets, { withRows: true })}\n\n` +
        "Corrige los fallos en cada plano (update_shot) y vuelve a revisar. Los sonidos que cruzan el corte se ponen en el " +
        "montaje (update_montage.add_sfx) cuando estén los clips."
      );
    },
  }),

  def({
    name: "approve_storyboard",
    description:
      "Marca el storyboard de la serie activa (guion, episodios, planificación de planos) como " +
      "VALIDADO por el usuario. SOLO se puede llamar justo después de que el usuario haya confirmado, " +
      "con sus propias palabras y en un mensaje suyo, que el storyboard completo le vale tal cual está. " +
      "Nunca la llames por iniciativa propia ni des por válida una aprobación implícita o ambigua. " +
      "Desbloquea generate_shot/generate_episode. Cualquier cambio posterior en guion, episodios o " +
      "planificación vuelve a pedir esta aprobación.",
    schema: z.object({
      user_confirmation: z.string().describe("Las palabras exactas (o un resumen fiel) con las que el usuario confirmó el storyboard"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.updateSeries(sid, { storyboard_approved_at: new Date().toISOString() });
      ctx.emit({ type: "patch", seriesId: sid });
      const g = await ctx.repo.getGraph(sid);
      const missing = g ? shotsMissingLookSheets(g) : [];
      const missingNote = missing.length
        ? `\n\n⚠️ Antes de producir: ${missing.length} plano(s) piden un vestuario sin hoja ` +
          `(${[...new Set(missing.map((m) => `${m.character} · ${m.look}`))].join(", ")}). Sin ella, el fotograma usa la hoja ` +
          `por defecto y la ropa solo va descrita en el texto. Propón generar esas hojas (generate_character_sheet con wardrobe_variant_name).`
        : "";
      return `✅ Storyboard de "${s.title}" validado (confirmación del usuario: "${i.user_confirmation}"). Ya puedes generar con generate_shot/generate_episode tras enseñarle el coste con estimate_production_cost.${missingNote}`;
    },
  }),

  def({
    name: "approve_shots",
    description:
      "Marca como APROBADOS (o quita la aprobación de) uno o varios clips de un episodio. Un clip aprobado " +
      "no se rehace en lote (generate_episode/generate_episodes lo saltan aunque esté desfasado) y " +
      "generate_shot solo lo rehace con override_approval:true. SOLO cuando el usuario lo diga con sus " +
      "palabras («el 3 y el 5 me valen», «apruébalos todos»); nunca por iniciativa propia. Solo se aprueban " +
      "planos que ya tienen clip; la aprobación caduca sola si el clip cambia.",
    schema: z.object({
      node_code: z.string(),
      shot_orders: z.array(z.number()).optional().describe("Índices (0-based) de los planos; omite con all:true"),
      all: z.boolean().optional().describe("true = todos los planos del episodio que tienen clip"),
      approved: z.boolean().optional().describe("false para quitar la aprobación (por defecto true)"),
      user_confirmation: z.string().describe("Las palabras del usuario con las que lo pidió"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const node = await ctx.repo.getNodeByCode(sid, i.node_code);
      if (!node) return `No existe el episodio ${i.node_code}.`;
      const shots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
      const targets = i.all ? shots : shots.filter((s) => (i.shot_orders ?? []).includes(s.order_index));
      if (!targets.length) return `No hay planos con esos índices en ${i.node_code}.`;
      const approve = i.approved !== false;
      const withClip = targets.filter((s) => !!s.clip_video_url);
      const noClip = targets.filter((s) => !s.clip_video_url);
      const at = new Date().toISOString();
      for (const s of approve ? withClip : targets) {
        await ctx.repo.updateShot(s.id, approve ? { approved_at: at } : { approved_at: null });
      }
      ctx.emit({ type: "patch", seriesId: sid });
      const list = (xs: typeof shots) => xs.map((s) => `#${s.order_index + 1}`).join(", ");
      const done = approve ? withClip : targets;
      const after = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id);
      const { approved, withClip: total } = approvalCount(after);
      return (
        (done.length ? `${approve ? "✅ Aprobados" : "Quitada la aprobación de"} ${done.length} clip(s) de ${i.node_code}: ${list(done)}.` : "No se ha aprobado ningún clip.") +
        (approve && noClip.length ? ` Sin clip todavía (no se pueden aprobar): ${list(noClip)}.` : "") +
        ` En total, ${approved} de ${total} clips con vídeo aprobados.`
      );
    },
  }),

  def({
    name: "generate_shot",
    description:
      "💰 Genera fotograma + clip de UN plano (indica shot_order). Por defecto, si el plano YA tiene " +
      "clip, no hace nada (usa regenerate:true para rehacerlo explícitamente). Si su transición es " +
      "\"continue\" y el plano anterior todavía no está generado, no inventa nada: te pide elegir entre " +
      "generar también los anteriores pendientes de la cadena o generar este con fotograma nuevo. Usa " +
      "SIEMPRE el proveedor/modelo/resolución ya resueltos del PLANO (si el plano no fija alguno, cae a " +
      "los ajustes de producción de la serie): nunca pases un proveedor distinto aquí. NO la llames por " +
      "iniciativa propia ni \"para probar\": solo cuando el usuario haya pedido explícitamente producir y, " +
      "antes de llamarla, hayas enseñado el coste con estimate_production_cost y el usuario lo haya " +
      "aceptado. Requiere el storyboard aprobado (approve_storyboard). Para generar el episodio entero " +
      "en orden, usa mejor generate_episode.",
    schema: GENERATE_SHOT_SCHEMA,
    async run(i, ctx) {
      const outcome = await runGenerateStructured(ctx, i);
      return outcomeToText(outcome, "generate_shot");
    },
    async runStructured(i, ctx) {
      return runGenerateStructured(ctx, i);
    },
  }),

  def({
    name: "generate_episode",
    description:
      "💰 Genera los planos PENDIENTES (sin clip, o desfasados con `clip_stale`) de un episodio, " +
      "respetando el orden de las cadenas de \"continue\" (cada eslabón espera al anterior) y monta el " +
      "vídeo final del episodio cuando todos los planos tengan clip. No regenera planos ya hechos: para " +
      "eso usa generate_shot con regenerate:true sobre ese plano. Usa SIEMPRE el proveedor/modelo/" +
      "resolución ya resueltos de CADA plano (si un plano no fija alguno, cae a los ajustes de " +
      "producción de la serie): nunca pases un proveedor distinto aquí. NO la llames por iniciativa " +
      "propia: solo cuando el usuario haya pedido explícitamente producir (la serie entera, varios " +
      "episodios o una escena) y, antes, le hayas enseñado el coste con estimate_production_cost y lo " +
      "haya aceptado. Requiere el storyboard aprobado (approve_storyboard). Pasa antes la checklist " +
      "`checklists/antes-de-generar-episodio.md`.",
    schema: GENERATE_EPISODE_SCHEMA,
    async run(i, ctx) {
      const outcome = await runGenerateStructured(ctx, i);
      return outcomeToText(outcome, "generate_episode");
    },
    async runStructured(i, ctx) {
      return runGenerateStructured(ctx, i);
    },
  }),

  def({
    name: "generate_episodes",
    description:
      "💰 Genera varios episodios (o la serie entera) en UN solo encargo: un lote POR episodio, pero " +
      "los episodios se procesan en orden (el siguiente no empieza hasta que el anterior esté montado) " +
      "y el motor sigue topando los clips a la vez EN TOTAL entre todos los lotes del encargo (DEDALO_MAX_VIDEO_JOBS, 1 por defecto). Solo " +
      "planos pendientes (sin clip, o `clip_stale`); no regenera lo ya hecho. Requiere el storyboard " +
      "aprobado y el coste confirmado, igual que generate_episode (primero sin confirmar para ver el " +
      "coste TOTAL de todos los episodios; confirmado, encola todo de una vez).",
    schema: z.object({
      node_codes: z.array(z.string()).optional().describe("códigos de los episodios a generar (p. ej. ['E1','E2']); omite si usas all:true"),
      all: z.boolean().optional().describe("true para generar TODOS los episodios de la serie con planos pendientes"),
      ...GENERATE_BASE_SCHEMA,
    }),
    async run(i, ctx) {
      const outcome = await runGenerateEpisodesBatch(ctx, i);
      return outcomeToText(outcome, "generate_episodes");
    },
    async runStructured(i, ctx) {
      return runGenerateEpisodesBatch(ctx, i);
    },
  }),
];

interface GenerateEpisodesInput {
  node_codes?: string[];
  all?: boolean;
  ignore_scene_qa?: boolean;
  user_confirmed_cost?: boolean;
  estimated_cost_usd?: number;
  dry_run?: boolean;
  approve_and_generate?: boolean;
}

/** Códigos de episodio en orden natural ("E2" antes que "E10"), no alfabético puro. */
function naturalEpisodeSort(codes: string[]): string[] {
  const parts = (c: string) => {
    const m = c.match(/^(\D*)(\d+)?/);
    return { prefix: m?.[1] ?? c, num: m?.[2] ? parseInt(m[2], 10) : Number.POSITIVE_INFINITY };
  };
  return [...codes].sort((a, b) => {
    const pa = parts(a);
    const pb = parts(b);
    return pa.prefix === pb.prefix ? pa.num - pb.num : pa.prefix.localeCompare(pb.prefix);
  });
}

async function runGenerateEpisodesBatch(ctx: ToolContext, input: GenerateEpisodesInput): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  let codes: string[];
  if (input.all) {
    codes = naturalEpisodeSort((await ctx.repo.listNodes(sid)).map((n) => n.code));
  } else if (input.node_codes?.length) {
    codes = naturalEpisodeSort(input.node_codes);
  } else {
    return { status: "error", message: "Indica node_codes o all:true." };
  }
  if (codes.length === 0) return { status: "ok", message: "No hay episodios que generar." };

  const hasConfirmedCost = input.user_confirmed_cost === true && typeof input.estimated_cost_usd === "number";

  if (!hasConfirmedCost) {
    // Fase de sondeo: dry_run por episodio (no toca nada), solo para sumar el coste TOTAL del encargo.
    let total = 0;
    const warnings: string[] = [];
    for (const node_code of codes) {
      const probe = await runGenerateStructured(ctx, { node_code, dry_run: true, approve_and_generate: input.approve_and_generate, ignore_scene_qa: input.ignore_scene_qa });
      if (probe.status === "error" || probe.status === "blocked" || probe.code === "scene_qa_blockers") return probe;
      total += probe.cost_usd ?? 0;
      if (probe.warnings?.length) warnings.push(...probe.warnings);
    }
    return {
      status: "needs_confirmation",
      code: "ready",
      message: `Listo para generar ${codes.length} episodio(s) (${codes.join(", ")}), de 2 en 2 clips.`,
      cost_usd: total,
      warnings,
      options: [{ id: "confirm", label: "Generar todos", input_patch: { user_confirmed_cost: true, estimated_cost_usd: total, dry_run: false } }],
    };
  }

  // Confirmado: encola episodio a episodio, EN ORDEN, encadenando cada uno al anterior (merge o,
  // si no lo hubo, sus vídeos) para que "en orden" sea garantía y no casualidad del reparto de huecos.
  let totalCost = 0;
  const allJobIds: string[] = [];
  const batchIds: string[] = [];
  const warnings: string[] = [];
  let priorDeps: string[] | undefined;

  for (const node_code of codes) {
    const outcome = await runGenerateStructured(
      ctx,
      { node_code, user_confirmed_cost: true, estimated_cost_usd: input.estimated_cost_usd, approve_and_generate: input.approve_and_generate, ignore_scene_qa: input.ignore_scene_qa },
      priorDeps,
    );
    if (outcome.status === "error" || outcome.status === "blocked") return outcome;
    totalCost += outcome.cost_usd ?? 0;
    if (outcome.warnings?.length) warnings.push(...outcome.warnings);
    const data = outcome.data as { job_ids?: string[]; batch_id?: string | null; merge_job_id?: string | null; video_job_ids?: string[] } | undefined;
    if (data?.job_ids?.length) allJobIds.push(...data.job_ids);
    if (data?.batch_id) batchIds.push(data.batch_id);
    priorDeps = data?.merge_job_id ? [data.merge_job_id] : data?.video_job_ids?.length ? data.video_job_ids : priorDeps;
  }

  return {
    status: "ok",
    message: `Encolados ${codes.length} episodio(s) (${codes.join(", ")}) en ${batchIds.length} lote(s), ${allJobIds.length} job(s) en total. Coste estimado: ~$${totalCost.toFixed(3)}. Máx. ${await videoConcurrencyLabel()} entre todos.`,
    cost_usd: totalCost,
    warnings,
    data: { job_ids: allJobIds, batch_ids: batchIds },
  };
}

/** Coste + avisos de generar un conjunto de planos, con el proveedor/modelo EFECTIVO de cada uno. Si
 * `breakChainShotId` coincide con un plano, se calcula como si fuera "cut" (compone fotograma nuevo). */
function estimateTargetCost(
  targetShots: Shot[],
  graph: SeriesGraph,
  caps: Awaited<ReturnType<typeof listAllProviderCapabilities>> | null,
  breakChainShotId: string | null,
): { total: number; warnings: string[] } {
  let total = 0;
  const unknown = new Map<string, number>();
  for (const shot of targetShots) {
    const forCost = breakChainShotId === shot.id ? ({ ...shot, transition: "cut" as const }) : shot;
    const est = estimateShotCost(forCost, graph, caps);
    if (est.unknown_price) {
      const key = `${est.effective.provider}/${est.effective.model || "(modelo por defecto)"}`;
      unknown.set(key, (unknown.get(key) ?? 0) + 1);
    } else {
      total += est.cost_usd ?? 0;
    }
  }
  const warnings: string[] = [];
  if (unknown.size) {
    warnings.push(
      `Sin precio conocido en el catálogo (no sumado al total): ${[...unknown.entries()].map(([m, n]) => `${m} (${n} plano(s))`).join("; ")}.`,
    );
  }
  return { total, warnings };
}

/**
 * `priorDependsOnJobIds`: uso interno de `generate_episodes` (varios episodios en un solo encargo):
 * el primer job de ESTE nodo depende también del merge (o, si no hubo, los vídeos) del episodio
 * anterior del mismo encargo, para que "episodios en orden" sea una garantía y no una casualidad del
 * reparto de huecos del motor (que por sí solo solo garantiza el tope de clips a la vez).
 */
async function runGenerateStructured(ctx: ToolContext, input: GenerateInput, priorDependsOnJobIds?: string[]): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  let series = await ctx.repo.getSeries(sid);
  if (!series) return { status: "error", message: "No hay serie activa." };

  // Solo la UI (actor usuario) puede validar el storyboard de paso, como parte de "Validar storyboard
  // y generar". El Director sigue teniendo que pasar por `approve_storyboard` explícitamente.
  if (input.approve_and_generate && ctx.actor === "user" && !series.storyboard_approved_at) {
    series = await ctx.repo.updateSeries(sid, { storyboard_approved_at: new Date().toISOString() });
    ctx.emit({ type: "patch", seriesId: sid });
  }

  const node = await ctx.repo.getNodeByCode(sid, input.node_code);
  if (!node) return { status: "error", message: `No existe el nodo ${input.node_code}.` };

  const isSingleShot = input.shot_order !== undefined;
  const allShots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  if (input.frames_only) return runFramesOnly(ctx, input, node.id, allShots);
  let targetShots = isSingleShot ? allShots.filter((s) => s.order_index === input.shot_order) : allShots;
  if (targetShots.length === 0) {
    return { status: "error", message: `No hay plano${isSingleShot ? ` con orden ${input.shot_order}` : "s"} en ${input.node_code}.` };
  }

  // Regla 2: generar un episodio (o un plano sin `regenerate`) solo encola lo PENDIENTE (sin clip, o
  // `clip_stale`). Regenerar algo ya hecho es siempre explícito.
  const forceSingle = isSingleShot && input.regenerate === true;
  // Un clip APROBADO por el usuario no se rehace en lote (ni aunque esté desfasado); suelto, solo si el
  // usuario lo pide expresamente (`override_approval`). Ver src/lib/shot-approval.ts.
  const approvedSkipped = forceSingle ? [] : targetShots.filter((s) => isApproved(s) && s.clip_stale);
  if (!forceSingle) {
    targetShots = targetShots.filter((s) => (!s.clip_video_url || s.clip_stale) && !isApproved(s));
  } else if (isApproved(targetShots[0]) && !input.override_approval) {
    return {
      status: "needs_confirmation",
      code: "approved_clip",
      message:
        `El clip ${targetShots[0].order_index + 1} de ${input.node_code} está aprobado. ` +
        "Si lo rehaces, se sustituye y pierde la aprobación.",
      options: [{ id: "override_approval", label: "Rehacerlo igualmente", input_patch: { override_approval: true } }],
    };
  }
  const approvedNote = approvedSkipped.length
    ? ` Los clips aprobados no se rehacen aunque estén desfasados (${approvedSkipped.map((s) => `#${s.order_index + 1}`).join(", ")}): si el usuario quiere rehacer alguno, generate_shot con regenerate:true y override_approval:true.`
    : "";
  if (targetShots.length === 0) {
    return {
      status: "ok",
      message: isSingleShot
        ? `El plano #${(input.shot_order ?? 0) + 1} de ${input.node_code} ya tiene clip. Usa regenerate:true para rehacerlo.`
        : `Todos los planos de ${input.node_code} ya tienen clip.${approvedNote || " Usa generate_shot con regenerate:true sobre el que quieras rehacer."}`,
    };
  }

  const graph = await ctx.repo.getGraph(sid);
  if (!graph) return { status: "error", message: `No se pudo cargar la serie ${sid} para generar los planos.` };
  const caps = await listAllProviderCapabilities().catch(() => null);

  // Regla 3: un plano "continue" suelto cuyo anterior todavía no está generado no se puede empezar
  // (necesita su último fotograma): pide elegir entre encadenar los anteriores pendientes o romper la
  // cadena solo en esta generación.
  let breakChainShotId: string | null = null;
  if (isSingleShot) {
    const shot = targetShots[0];
    const idx = allShots.findIndex((s) => s.id === shot.id);
    const prev = idx > 0 ? allShots[idx - 1] : null;
    // Solo bloquea si el clip necesita de verdad el último fotograma del anterior (Omni Reference
    // encadenado, o Start & end frame sin imagen inicial propia).
    const needsPrevFrame = framePlanForShot(shot, graph, caps, !!prev).fromPreviousShot;
    const prevPending = !!prev && !prev.clip_video_url;
    if (needsPrevFrame && prevPending) {
      if (input.break_chain) {
        breakChainShotId = shot.id;
      } else if (input.generate_chain) {
        targetShots = allShots.filter((s) => s.order_index <= shot.order_index && (!s.clip_video_url || s.clip_stale) && !isApproved(s));
      } else {
        const { total } = estimateTargetCost([shot], graph, caps, null);
        return {
          status: "needs_confirmation",
          code: "chain_incomplete",
          message:
            `El plano #${shot.order_index + 1} de ${input.node_code} está encadenado ("continue") al anterior ` +
            `(#${prev!.order_index + 1}), que todavía no está generado: necesita su último fotograma para empezar.`,
          cost_usd: total,
          options: [
            {
              id: "generate_chain",
              label: "Generar también los anteriores pendientes de la cadena",
              input_patch: { generate_chain: true },
            },
            {
              id: "break_chain",
              label: "Generar este con fotograma nuevo (rompe la cadena solo en esta generación)",
              input_patch: { break_chain: true },
            },
          ],
        };
      }
    }
  }

  // Buzzy requiere login; se comprueba por cada proveedor efectivo distinto entre los planos a generar.
  const providers = new Set(targetShots.map((s) => resolveEffectiveProduction(s, graph.series).provider));
  if (providers.has("buzzy") && !(await hasBuzzyAuth())) {
    return {
      status: "blocked",
      code: "buzzy_auth",
      message:
        `Para generar con Buzzy hay que conectar la cuenta primero (OAuth). Ofrece este enlace: ${BUZZY_AUTH_LINK} ` +
        `(o cambia el proveedor de producción a Vulcano, que no requiere login).`,
    };
  }

  // Start & end frame: sin las dos imágenes no se puede generar (el inicio puede salir del clip
  // anterior si el plano encadena). Se para antes de encolar nada, con lo que falta en cada plano.
  const missingFrames = targetShots
    .map((s) => {
      const forJob = breakChainShotId === s.id ? ({ ...s, transition: "cut" as const }) : s;
      const hasPrev = allShots.some((o) => o.order_index < s.order_index);
      return { shot: s, plan: framePlanForShot(forJob, graph, caps, hasPrev) };
    })
    .filter((x) => x.plan.mode === "first_last" && x.plan.missing.length > 0);
  if (missingFrames.length) {
    return {
      status: "blocked",
      code: "first_last_frames_missing",
      message:
        `Modo Start & end frame sin imágenes: ` +
        missingFrames.map((x) => `plano #${x.shot.order_index + 1} (falta ${x.plan.missing.join(" y ")})`).join("; ") +
        `. Elige las imágenes en el editor del plano (o con update_shot: start_frame_url / end_frame_url), o vuelve a Omni Reference.`,
    };
  }

  const { total: videoCost, warnings: costWarnings } = estimateTargetCost(targetShots, graph, caps, breakChainShotId);
  // Un episodio entero (lote) termina con el MONTAJE FINAL (27-12-2026): su música y sus ambientes van en
  // el coste que confirma el usuario. Sin kit musical aprobado, el lote se queda en el primer corte.
  const willAutoMontage = !isSingleShot && targetShots.length > 1 && !!graph.series.music_spec?.approved_at;
  const episodeSeconds = graph.shots.filter((s) => s.node_id === node.id).reduce((a, s) => a + (s.duration_seconds || 0), 0);
  const montageAudioCost = willAutoMontage ? estimateMontageAudioUsd(episodeSeconds) : 0;
  const cost = videoCost + montageAudioCost;
  const missingLooks = shotsMissingLookSheets(graph).filter((m) => targetShots.some((s) => s.node_id === node.id && s.order_index === m.shot_order));
  const warnings = [...costWarnings];
  if (willAutoMontage) {
    warnings.push(`Incluye el montaje final: música y ambientes (~$${montageAudioCost.toFixed(2)}), rótulos y subtítulos; el render es gratis.`);
  } else if (!isSingleShot && targetShots.length > 1) {
    warnings.push("El kit musical no está aprobado: el lote acabará en el primer corte (clips seguidos, sin música). Apruébalo para que monte el episodio final.");
  }
  if (missingLooks.length) {
    warnings.push(
      `${missingLooks.length} plano(s) piden un vestuario sin hoja (${[...new Set(missingLooks.map((m) => `${m.character} · ${m.look}`))].join(", ")}): se compondrán con la hoja por defecto.`,
    );
  }

  // Gate de voz por referencia: planos con audio_mode:"references" necesitan que cada hablante tenga
  // una referencia de voz utilizable por el modelo del plano (checkVoiceReferences). Si no, R2V no
  // genera en silencio (ver `src/lib/r2v/validator.ts`): el Director nunca decide solo; la UI puede
  // elegir degradar a voz por texto o pasar ese clip a audio_mode:"model".
  const allLines = await ctx.repo.listLines(sid);
  const voiceFailingShots: { shot: Shot; characterNames: string[] }[] = [];
  for (const shot of targetShots) {
    if (shot.audio_mode === "model") continue;
    const speakerIds = new Set(
      allLines
        .filter((l) => l.shot_id === shot.id && !!l.character_id)
        .filter((l) => l.kind === "dialogue" || graph.characters.find((c) => c.id === l.character_id)?.kind === "narrator")
        .map((l) => l.character_id as string),
    );
    const speakers = graph.characters.filter((c) => speakerIds.has(c.id));
    if (!speakers.length) continue;
    // `checkVoiceReferences` espera la clave propia de `R2V_REGISTRY`, no el modelo nativo que guarda
    // el plano (`resolveEffectiveProduction(...).model`): hay que resolverla con
    // `findR2VEntryByNativeModel` (ver su doc-comment en `src/lib/r2v/registry.ts`). Si el modelo no
    // tiene entrada R2V (modelo de Vulcano de siempre, sin referencias), se pasa igualmente el id
    // nativo: no coincidirá con ninguna entrada y `checkVoiceReferences` lo trata, correctamente, como
    // "este modelo no admite referencias de voz" (no hay que saltárselo: es justo lo que hay que avisar).
    const effective = resolveEffectiveProduction(shot, graph.series);
    const r2vEntry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
    const check = checkVoiceReferences({ modelId: r2vEntry?.id ?? effective.model, speakers });
    if (!check.ok) voiceFailingShots.push({ shot, characterNames: [...new Set(check.issues.map((is) => is.character_name))] });
  }

  if (voiceFailingShots.length) {
    // «Describir la voz con texto» ES voz del modelo: con audio_mode:"references" el envío lo bloquearía.
    if (input.set_audio_mode_model || input.acknowledge_voice_fallback) {
      for (const { shot } of voiceFailingShots) {
        await ctx.repo.updateShot(shot.id, { audio_mode: "model" });
        shot.audio_mode = "model";
      }
    } else {
      const detail = voiceFailingShots
        .map(({ shot, characterNames }) => `plano #${shot.order_index + 1} de ${input.node_code} (${characterNames.join(", ")})`)
        .join("; ");
      if (ctx.actor === "director") {
        return {
          status: "blocked",
          code: "voice_reference_missing",
          message:
            `Sin voz utilizable para el modelo elegido en: ${detail}. Pregunta al usuario si quiere añadir la voz ` +
            `a esos personajes (para Grok/xai: list_provider_voices + set_character_provider_voice; para otros ` +
            `proveedores, update_character, campo voice) o generar esos clips con voz del modelo, que la describe ` +
            `por texto (set_audio_mode_model:true).`,
        };
      }
      return {
        status: "needs_confirmation",
        code: "voice_reference_missing",
        message: `Sin voz utilizable para el modelo elegido en: ${detail}.`,
        options: [
          { id: "use_model_voice", label: "Generar con voz del modelo (descrita por texto)", input_patch: { set_audio_mode_model: true } },
        ],
      };
    }
  }

  // QA de la escena (references/15-qa-escena.md): antes de enseñar el coste o encolar, cada clip pasa las
  // comprobaciones fijas y la revisión de coherencia del prompt entero (guardada por clip: solo se repite
  // si el clip cambió). Con bloqueos no se genera: el Director los enseña y propone corregirlos.
  // `targetShots` ya lleva los cambios de este mismo turno (p. ej. audio_mode:"model" del aviso de voz).
  const qaTargets = targetShots.map((s) => (breakChainShotId === s.id ? { ...s, transition: "cut" as const } : s));
  // v5 (26-12-2026): sin revisión con LLM antes de generar. Solo las comprobaciones fijas y, si el usuario
  // pidió review_shots, la revisión que guardó (si el clip no ha cambiado). La hoja de continuidad de la
  // escena tampoco se hace sola: queda para review_scene_continuity a petición.
  const qa = await qaShots({ graph, shots: qaTargets, review: "saved" });
  const sheets: Awaited<ReturnType<typeof ensureSceneContinuity>> = [];
  for (const sh of sheets) {
    for (const f of sh.findings) {
      const r = qa.find((x) => x.order === f.order);
      const finding = { severity: f.severity, where: f.where ?? "CONTINUITY", message: `(hoja de continuidad de la escena) ${f.message}`, fix: f.fix ?? null, source: "review" as const };
      if (!r) {
        // Plano de la escena que no se genera ahora: se avisa (el arreglo puede ir en él).
        warnings.push(`Continuidad · plano #${f.order + 1} (no se genera ahora): ${f.message}${f.fix ? ` → ${f.fix}` : ""}`);
        continue;
      }
      if (f.severity === "blocker" && !sh.ignored) r.blockers.push(finding);
      else r.warnings.push(sh.ignored && f.severity === "blocker" ? { ...finding, severity: "warning", message: `(ignorado por el usuario) ${finding.message}` } : finding);
    }
    for (const c of sh.carry_sounds) {
      const covered = (node.montage?.ambience ?? []).some((a) => a.manual && a.prompt.trim() === c.prompt.trim());
      if (!covered) {
        warnings.push(
          `Sonido que cruza el corte (planos #${c.from_order + 1}-#${c.to_order + 1}): ${c.sound}. Cada clip genera su propio audio y en el siguiente ` +
            `puede no estar: ponlo en el montaje con update_montage.add_sfx (prompt «${c.prompt}») tras generar los clips.`,
        );
      }
    }
  }
  const qaBlocked = qa.filter((r) => r.blockers.length > 0);
  if (qaBlocked.length) {
    const onlyReview = qaBlocked.every((r) => r.blockers.every((b) => b.source === "review"));
    if (input.ignore_scene_qa && onlyReview) {
      for (const r of qaBlocked) {
        if (r.review) await ctx.repo.updateShot(r.shot_id, { scene_review: { ...r.review, ignored: true } });
      }
      if (sheets.some((sh) => sh.findings.some((f) => f.severity === "blocker"))) {
        const ids = new Set(sheets.map((sh) => sh.scene_id));
        await ctx.repo.updateNode(node.id, {
          continuity_sheets: (node.continuity_sheets ?? []).map((sh) => (ids.has(sh.scene_id) ? { ...sh, ignored: true } : sh)),
        });
      }
    } else {
      const report = qaReportText(qa, input.node_code);
      if (ctx.actor === "director" || !onlyReview) {
        return {
          status: "blocked",
          code: "scene_qa_blockers",
          message:
            `${report}\n\nNo genero todavía: el QA de la escena ha encontrado bloqueos. Enseña al usuario cada uno (clip, dónde, ` +
            `qué falla y el arreglo propuesto) y pregúntale si quieres corregirlos. Si dice que sí: update_shot con cada arreglo ` +
            `y review_shots para confirmar que no quedan bloqueos; luego vuelve a generar. ` +
            (onlyReview
              ? "Si el usuario decide generar igualmente, vuelve a llamar con ignore_scene_qa:true."
              : "Los bloqueos de comprobación fija (falta una hoja, una voz, un fotograma…) hay que resolverlos: no se pueden ignorar."),
        };
      }
      return {
        status: "needs_confirmation",
        code: "scene_qa_blockers",
        message: `${report}\n\nPide al Director que lo revise y lo corrija, o genera igualmente.`,
        options: [{ id: "ignore_scene_qa", label: "Generar igualmente", input_patch: { ignore_scene_qa: true } }],
      };
    }
  }
  for (const r of qa) {
    if (!r.warnings.length) continue;
    warnings.push(`QA clip #${r.order + 1}: ${r.warnings.map((w) => `${w.where ? `[${w.where}] ` : ""}${w.message}`).join(" · ")}`);
  }
  if (qa.some((r) => r.review_status === "unavailable")) {
    warnings.push("QA: no se pudo hacer la revisión de coherencia de algún clip (solo se pasaron las comprobaciones fijas).");
  }

  const hasConfirmedCost = input.user_confirmed_cost === true && typeof input.estimated_cost_usd === "number";
  const scopeLabel = isSingleShot ? `el plano #${targetShots[0].order_index + 1} de ${input.node_code}` : `${targetShots.length} plano(s) de ${input.node_code}`;

  // El Director puede arrastrar `user_confirmed_cost:true` de varios turnos atrás (p. ej. el usuario
  // eligió una opción y luego, antes de confirmar de verdad, hizo una pregunta): solo se acepta si el
  // ÚLTIMO mensaje del usuario es la confirmación en sí (ver `isConfirmationMessage`). La UI (botones,
  // actor "user") no pasa por aquí: cada clic es una llamada fresca, sin historial que arrastrar.
  if (ctx.actor === "director" && hasConfirmedCost && !isConfirmationMessage(ctx.lastUserText, input.estimated_cost_usd)) {
    return {
      status: "blocked",
      code: "confirmation_not_in_last_message",
      message:
        `No voy a generar ${scopeLabel} todavía: el último mensaje del usuario no es una confirmación ` +
        `explícita de este gasto (~$${(input.estimated_cost_usd as number).toFixed(3)}). Enséñale otra vez ` +
        "el coste y espera a que lo confirme con claridad (un sí/adelante, o eligiendo la opción) antes de " +
        "volver a llamar a esta tool.",
      cost_usd: input.estimated_cost_usd,
    };
  }

  if (!series.storyboard_approved_at) {
    if (ctx.actor === "director") {
      return {
        status: "blocked",
        code: "storyboard_not_approved",
        message:
          "No puedo generar todavía: el storyboard de esta serie no está aprobado por el usuario. Repasa con " +
          "él guion, episodios y planificación de planos y, SOLO cuando confirme explícitamente y con sus " +
          "palabras que lo valida tal cual está, llama a approve_storyboard. Después podrás generar.",
      };
    }
    if (!hasConfirmedCost) {
      return {
        status: "needs_confirmation",
        code: "storyboard_not_approved",
        message: `El storyboard de esta serie todavía no está validado. Vas a generar ${scopeLabel}.`,
        cost_usd: cost,
        warnings,
        options: [
          {
            id: "approve_and_generate",
            label: "Validar storyboard y generar",
            input_patch: { approve_and_generate: true, dry_run: false, user_confirmed_cost: true, estimated_cost_usd: cost },
          },
          {
            id: "only_this",
            label: "Generar solo esta prueba",
            description: "Genera sin validar el storyboard completo todavía.",
            input_patch: { dry_run: false, user_confirmed_cost: true, estimated_cost_usd: cost },
          },
        ],
      };
    }
    // "Generar solo esta prueba": el usuario ya confirmó el coste sin validar el storyboard. Se
    // permite esta vez (sigue sin quedar aprobado para el resto de la serie).
  } else if (!hasConfirmedCost) {
    if (ctx.actor === "director") {
      return {
        status: "blocked",
        code: "cost_not_confirmed",
        message:
          "No puedo generar sin que el usuario haya visto y aceptado el coste. Llama antes a " +
          "estimate_production_cost, enséñaselo y, si confirma que quiere producir, vuelve a llamar a esta " +
          "tool con user_confirmed_cost:true y estimated_cost_usd igual al importe que le mostraste.",
      };
    }
    return {
      status: "needs_confirmation",
      code: "cost_confirmation",
      message: `Se va a generar ${scopeLabel}.`,
      cost_usd: cost,
      warnings,
      options: [
        {
          id: "confirm",
          label: isSingleShot ? "Generar" : "Generar episodio",
          input_patch: { dry_run: false, user_confirmed_cost: true, estimated_cost_usd: cost },
        },
      ],
    };
  }

  if (input.dry_run) {
    return {
      status: "needs_confirmation",
      code: "ready",
      message: `Listo para generar ${scopeLabel}.`,
      cost_usd: cost,
      warnings,
      options: [
        { id: "confirm", label: isSingleShot ? "Generar" : "Generar episodio", input_patch: { dry_run: false } },
      ],
    };
  }

  // ── Ejecuta: encola los jobs ──────────────────────────────────────────────────────────────────
  const cap = budgetCap();
  if (cost > cap) {
    return {
      status: "blocked",
      code: "budget_cap",
      message: `Coste estimado ($${cost.toFixed(2)}) supera el cap de presupuesto ($${cap}). Ajusta DEDALO_BUDGET_CAP_USD o pide aprobación.`,
      cost_usd: cost,
    };
  }

  // Lote SOLO para generación en masa (episodio/varios planos); un plano suelto (generate_shot) es
  // una acción directa (decisión 6 de la spec del motor de jobs): sin lote, el motor la procesa ya.
  const isBatch = !isSingleShot && targetShots.length > 1;
  const batch = isBatch
    ? await ctx.repo.createJobBatch({ series_id: sid, label: `Producción · ${input.node_code}`, cost_estimated_usd: cost })
    : null;

  const jobsCreated: string[] = [];
  let totalCost = 0;
  let orderIndex = 0;
  const videoJobIdByShotId = new Map<string, string>();
  const frameJobIdByShotId = new Map<string, string>();
  let isFirstShot = true;

  for (const shot of targetShots) {
    const shotForJob = breakChainShotId === shot.id ? ({ ...shot, transition: "cut" as const }) : shot;
    // Modo del clip (`planClipFrames`): solo se compone fotograma en Omni Reference con un corte y un
    // modelo sin referencias. Los encadenados NO llevan job de fotograma propio: su fotograma inicial es
    // el último del anterior, que el motor inyecta en el job de vídeo al arrancarlo
    // (payload.depends_on_shot_id, ver production.ts/buildShotJobData y jobs/submit.ts). Start & end
    // frame usa las imágenes elegidas.
    const hasPrev = allShots.some((o) => o.order_index < shot.order_index);
    const framePlan = framePlanForShot(shotForJob, graph, caps, hasPrev);
    const waitsForPrevVideo = framePlan.fromPreviousShot && (framePlan.mode === "first_last" || !shotForJob.start_frame_url);
    // "regenerate" fuerza un fotograma NUEVO solo cuando se compone.
    // Con memoria de escena el fotograma se revisa aparte: rehacer el clip lo reutiliza (para recomponerlo,
    // frames_only + regenerate).
    const createFrame = framePlan.composeFrame && (!shotForJob.start_frame_url || (forceSingle && !composesFromMemory(graph, shotForJob)));

    const est = estimateShotCost(shotForJob, graph, caps);
    totalCost += est.cost_usd ?? 0;
    const shotLabel = `${input.node_code} · plano ${shot.order_index + 1}`;

    const extraDeps = isFirstShot && priorDependsOnJobIds?.length ? priorDependsOnJobIds : [];
    isFirstShot = false;

    let frameJobId: string | null = null;
    if (createFrame) {
      const d = buildShotJobData("image", { shot: shotForJob, graph, caps });
      // Memoria de escena: si un plano anterior de la escena tiene el MISMO encuadre y su fotograma se hace en
      // esta tanda, este espera a ese (lo usa como referencia de encuadre; el envío rehace el prompt).
      const sameFraming = composesFromMemory(graph, shotForJob) ? sameFramingShot(graph, shotForJob) : null;
      const framingDep = sameFraming && !sameFraming.start_frame_url ? frameJobIdByShotId.get(sameFraming.id) : undefined;
      const frameDeps = [...extraDeps, ...(framingDep ? [framingDep] : [])];
      const frameJob = await ctx.repo.createJob({
        series_id: sid, kind: "image", provider: d.provider, model: d.model, payload: d.payload, shot_id: shot.id,
        label: `Fotograma · ${shotLabel}`, target: { entity: "shot_frame", id: shot.id },
        batch_id: batch?.id ?? null, order_index: batch ? orderIndex++ : null,
        depends_on_job_ids: frameDeps.length ? frameDeps : null,
      });
      jobsCreated.push(frameJob.id);
      frameJobId = frameJob.id;
      frameJobIdByShotId.set(shot.id, frameJob.id);
    }

    // Dependencias del vídeo: su propio fotograma (si se crea en esta tanda) o, en una cadena
    // "continue", el vídeo del plano anterior (del que necesita el último fotograma). Si ninguno de
    // los dos se está generando AHORA (ya estaban hechos), no hace falta esperar a nadie. Si este es
    // el primer plano de un episodio dentro de `generate_episodes`, además espera al episodio anterior.
    const dependsOn: string[] = [...(frameJobId ? [] : extraDeps)];
    if (frameJobId) dependsOn.push(frameJobId);
    else if (waitsForPrevVideo) {
      const dependsOnShotId = chainDependsOnShotId(shotForJob, graph, caps);
      const prevVideoId = dependsOnShotId ? videoJobIdByShotId.get(dependsOnShotId) : undefined;
      if (prevVideoId) dependsOn.push(prevVideoId);
    }
    // En orden DENTRO de la escena (las escenas distintas, en paralelo): con la revisión automática de cada
    // toma, el plano siguiente espera al veredicto del anterior (si pide rehacerlo, la escena se para); con
    // el fotograma de continuidad en los cortes, necesita el último fotograma real del anterior.
    const prevInScene = allShots
      .filter((o) => o.node_id === shot.node_id && o.order_index < shot.order_index)
      .sort((a, b) => b.order_index - a.order_index)[0];
    const sameScene = !!prevInScene && (!shot.scene_id || !prevInScene.scene_id || prevInScene.scene_id === shot.scene_id);
    const sequential = autoTakeReviewMode(graph) !== "off" || continuityFrameOn(graph.series.production_settings, shot.id);
    if (sequential && sameScene) {
      const prevJob = videoJobIdByShotId.get(prevInScene.id);
      if (prevJob && !dependsOn.includes(prevJob)) dependsOn.push(prevJob);
    }

    const dv = buildShotJobData("video", { shot: shotForJob, graph, caps });
    const videoJob = await ctx.repo.createJob({
      series_id: sid, kind: "video", provider: dv.provider, model: dv.model, payload: dv.payload, shot_id: shot.id,
      label: `Clip · ${shotLabel}`, target: { entity: "shot_clip", id: shot.id },
      batch_id: batch?.id ?? null, order_index: batch ? orderIndex++ : null,
      depends_on_job_ids: dependsOn.length ? dependsOn : null,
    });
    jobsCreated.push(videoJob.id);
    videoJobIdByShotId.set(shot.id, videoJob.id);
  }

  // El merge se encola una vez por episodio cuando se genera en lote (no para un plano suelto): el
  // motor lo deja esperando hasta que TODOS los vídeos de los que depende estén `done`.
  let mergeNote = "";
  let mergeJobId: string | null = null;
  if (isBatch && batch) {
    // Primer corte (clips seguidos) y, si el kit musical está aprobado, el montaje final en el mismo lote
    // (música y ambientes, rótulos, subtítulos sincronizados y render): ver `enqueueFinalMontage`.
    const mergeJob = await ctx.repo.createJob({
      series_id: sid, kind: "merge", node_id: node.id, payload: willAutoMontage ? { mode: "auto_final" } : {},
      label: `Primer corte · ${input.node_code}`, target: { entity: "episode_merge", id: node.id },
      batch_id: batch.id, order_index: orderIndex++,
      depends_on_job_ids: [...videoJobIdByShotId.values()],
    });
    jobsCreated.push(mergeJob.id);
    mergeJobId = mergeJob.id;
    mergeNote = willAutoMontage
      ? " Al terminar los clips se hace el primer corte y, en el mismo lote, el montaje final (música, ambientes, rótulos y subtítulos)."
      : " Al terminar los clips se hace el primer corte (sin música: el kit musical no está aprobado).";
    await ctx.repo.updateJobBatch(batch.id, { total_jobs: jobsCreated.length });
  }

  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();

  ctx.emit({ type: "patch", seriesId: sid });
  const batchNote = batch ? ` Lote ${batch.id} (máx. ${await videoConcurrencyLabel()}).` : "";
  return {
    status: "ok",
    message: `Encolados ${jobsCreated.length} job(s) para ${targetShots.length} plano(s) de ${input.node_code}. Coste estimado: ~$${totalCost.toFixed(3)}.${batchNote}${mergeNote}`,
    cost_usd: totalCost,
    warnings,
    // `target_shot_ids` (compatibilidad UI) + `job_ids`/`batch_id` para que el Director pueda seguir
    // el encargo con `wait_for_jobs`/`get_jobs_status` (spec de seguimiento de trabajos).
    data: {
      target_shot_ids: targetShots.map((s) => s.id),
      job_ids: jobsCreated,
      batch_id: batch?.id ?? null,
      // Uso interno de `generate_episodes`: a qué job encadenar el siguiente episodio del encargo.
      merge_job_id: mergeJobId,
      video_job_ids: [...videoJobIdByShotId.values()],
    },
  };
}

/**
 * Solo los fotogramas de partida (memoria de escena): un job de imagen por plano que compone fotograma y aún no
 * lo tiene (o el plano pedido con `regenerate`), sin vídeo. Para revisarlos antes de pagar los clips; el
 * fotograma de un plano con el mismo encuadre que otro anterior espera a ese (lo usa como guía de cámara).
 */
async function runFramesOnly(ctx: ToolContext, input: GenerateInput, nodeId: string, allShots: Shot[]): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const graph = await ctx.repo.getGraph(sid);
  if (!graph) return { status: "error", message: "No se pudo cargar la serie." };
  const caps = await listAllProviderCapabilities().catch(() => null);
  const isSingleShot = input.shot_order !== undefined;
  const scope = isSingleShot ? allShots.filter((s) => s.order_index === input.shot_order) : allShots;
  const force = isSingleShot && input.regenerate === true;
  const targets = scope.filter((s) => {
    const plan = framePlanForShot(s, graph, caps, allShots.some((o) => o.order_index < s.order_index));
    return plan.composeFrame && (force || !s.start_frame_url);
  });
  if (targets.length === 0) {
    return { status: "ok", message: `No hay fotogramas de partida pendientes en ${input.node_code} (ya están hechos o los planos encadenan). Usa regenerate:true en un plano para rehacer el suyo.` };
  }
  const cost = targets.length * FRAME_IMAGE_COST_USD;
  if (ctx.actor === "director" && input.user_confirmed_cost !== true) {
    return {
      status: "blocked",
      code: "cost_not_confirmed",
      message: `Son ${targets.length} fotograma(s), ~$${cost.toFixed(2)}. Enséñale el coste al usuario y vuelve a llamar con user_confirmed_cost:true cuando lo acepte.`,
      cost_usd: cost,
    };
  }
  if (input.dry_run) {
    return { status: "needs_confirmation", code: "ready", message: `Listo para componer ${targets.length} fotograma(s) de partida.`, cost_usd: cost, options: [{ id: "confirm", label: "Componer fotogramas", input_patch: { dry_run: false } }] };
  }
  const jobIds: string[] = [];
  const byShot = new Map<string, string>();
  for (const s of targets) {
    const d = buildShotJobData("image", { shot: s, graph, caps });
    const same = composesFromMemory(graph, s) ? sameFramingShot(graph, s) : null;
    const dep = same && (!same.start_frame_url || byShot.has(same.id)) ? byShot.get(same.id) : undefined;
    const job = await ctx.repo.createJob({
      series_id: sid, kind: "image", provider: d.provider, model: d.model, payload: d.payload, shot_id: s.id,
      label: `Fotograma · ${input.node_code} · plano ${s.order_index + 1}`, target: { entity: "shot_frame", id: s.id },
      depends_on_job_ids: dep ? [dep] : null,
    });
    jobIds.push(job.id);
    byShot.set(s.id, job.id);
  }
  void nodeId;
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();
  ctx.emit({ type: "patch", seriesId: sid });
  return {
    status: "ok",
    message: `Encolados ${jobIds.length} fotograma(s) de partida de ${input.node_code} (planos ${targets.map((s) => s.order_index + 1).join(", ")}), ~$${cost.toFixed(2)}. Revísalos con el usuario (manos y objetos) antes de generar los clips.`,
    cost_usd: cost,
    data: { job_ids: jobIds, target_shot_ids: targets.map((s) => s.id) },
  };
}

/** De qué plano anterior depende la cadena "continue" de este plano (si la hay), según
 * `buildShotJobData("video", …)`: para enlazar el job de vídeo nuevo al job de vídeo del anterior. */
/** Plan de fotogramas de un plano con su modelo EFECTIVO (ver `planClipFrames` en production.ts). */
function framePlanForShot(shot: Shot, graph: SeriesGraph, caps: Awaited<ReturnType<typeof listAllProviderCapabilities>> | null, hasPreviousShot: boolean): ClipFramePlan {
  const eff = resolveEffectiveProduction(shot, graph.series);
  const modelCaps = resolveVideoModelCaps(caps, eff.provider, eff.model || null);
  return planClipFrames(shot, { modelCaps, provider: eff.provider, model: eff.model, hasPreviousShot, hasReferences: shotHasMentionReferences(shot, graph), memoryCompose: composesFromMemory(graph, shot) });
}

function chainDependsOnShotId(shot: Shot, graph: SeriesGraph, caps: Awaited<ReturnType<typeof listAllProviderCapabilities>> | null): string | null {
  const d = buildShotJobData("video", { shot, graph, caps });
  return (d.payload.depends_on_shot_id as string | null) ?? null;
}
