/**
 * Fase B · Planificación y generación de clips. Ver `references/09-planificacion-clips.md` y
 * `references/10-direccion-camara.md`.
 */
import { keyframeBase } from "@/lib/storyboard/sheet-views";
import { VOICE_FX } from "@/lib/voice-fx";
import { approvalCount, isApproved } from "@/lib/shot-approval";
import { isStoryboardApprovalMessage } from "@/lib/director/approval";
import { autoTakeReviewMode, strictGenerationOrder } from "@/lib/clip-qa";
import { continuityFrameOn } from "@/lib/continuity-check";
import { continuityCase, framesAutoApproved, keyframeGate, keyframeNeedsImage, previousShot, sceneSetupFor, storyboardActive } from "@/lib/storyboard/state";
import { buildSceneMasterJob, STORYBOARD_IMAGE_COST_USD, STORYBOARD_IMAGE_MODEL } from "@/lib/storyboard/prompts";
import type { SceneSetup } from "@/lib/types";
import { continuityReportText, ensureSceneContinuity, sceneShots } from "@/lib/scene-continuity";
import { oneOffCharacterWarnings } from "@/lib/director/one-off-characters";
import { z } from "zod";
import {
  buildShotJobData, resolveEffectiveProduction, resolveEffectiveModelLimits,
  isDefaultLook, findWardrobeVariant, characterLookSheet, shotsMissingLookSheets, estimateShotCost,
  planClipFrames, resolveVideoModelCaps, shotHasMentionReferences, type ClipFramePlan,
} from "@/lib/production";
import type { Character, Shot, SeriesLocation, Prop, SeriesGraph, ShotState } from "@/lib/types";
import { runSplitShot } from "./split-shot";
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
import { qaReportText, qaShots, withContinuityGate, type ShotQA } from "@/lib/scene-qa";
import { reviewAndFixNode } from "@/lib/scene-autofix";
import { FRAMING_ANGLE_KEYS, FRAMING_SIDE_KEYS, FRAMING_SIZE_KEYS, framingLabel } from "@/lib/framing";

const LINE_SCHEMA = z.object({
  kind: z.enum(["narration", "dialogue"]),
  character: z.string().optional().describe("nombre exacto del personaje que habla (vacío en narración)"),
  text: z.string(),
  voice_fx: z.enum(VOICE_FX).optional().describe("Solo si en la historia esta frase se oye A TRAVÉS de un aparato o de una pared: radio, phone (teléfono), walkie, megaphone, intercom, muffled (a través de una pared o puerta). Es de la FRASE: la voz del personaje sigue siendo la suya y limpia. Omítelo en una frase normal."),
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
      action: z
        .string()
        .describe(
          "qué ocurre en ese tramo, en español con @alias: acción física concreta, interpretación (gesto, mirada, emoción " +
            "visible). Sin la frase: va en `lines`. Si alguien habla en este tramo, escríbelo con un verbo («@castor le contesta con la " +
            "boca llena»): el compilador coloca la frase de ese personaje en este tramo. La cámara va en camera_motion.",
        ),
    }),
  )
  .max(5)
  .optional()
  .describe(
    "LÍNEA DE TIEMPO del clip: 1 o 2 tramos seguidos que cubren de 0 a la duración, de al menos 1,5 s cada uno (en un clip de hasta 6 s, más de 2 es un bloqueo de la QA: el modelo no respeta tiempos tan justos). Dice al modelo QUÉ " +
      "pasa y CUÁNDO. Escríbela en todos los clips de más de 3 s. Ver references/09-planificacion-clips.md, punto 6.",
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

/** Clips cortos (26-12-2026): más de 6 s sin que el habla lo pida → aviso (el modelo deriva y se inventa cortes). */
export const SHORT_CLIP_MAX_S = 6;
export function longClipWarning(duration: number, speechNeeded: number, modelMin: number | null): string | null {
  const floor = Math.max(SHORT_CLIP_MAX_S, modelMin ?? 0);
  if (duration <= floor) return null;
  // ~1 s de cola de silencio tras la última frase.
  if (speechNeeded > 0 && speechNeeded + 1 > floor) return null;
  return `dura ${duration} s; mejor 5-6 s (una acción, una cámara): en los clips largos el modelo se inventa cortes y cambia caras, ropa o encuadre. Pártelo en dos planos con su cámara.`;
}

function normalizeTimeline(
  beats: { from: number; to: number; action: string }[] | undefined,
  duration: number,
  label: string,
  warnings: string[],
): Shot["timeline"] {
  const list = (beats ?? [])
    .map((b) => ({ from: Math.max(0, Number(b.from)), to: Math.min(duration, Number(b.to)), action: b.action.trim() }))
    .filter((b) => b.action && b.to > b.from)
    .sort((a, b) => a.from - b.from);
  if (!list.length) return null;
  if (list[0].from > 0.25) warnings.push(`${label}: la línea de tiempo empieza en ${list[0].from} s; el primer tramo debe empezar en 0.`);
  if (duration - list[list.length - 1].to > 0.25) warnings.push(`${label}: la línea de tiempo acaba en ${list[list.length - 1].to} s y el clip dura ${duration} s.`);
  for (let k = 1; k < list.length; k++) {
    if (list[k].from < list[k - 1].to - 0.05) warnings.push(`${label}: los tramos ${k} y ${k + 1} de la línea de tiempo se solapan.`);
  }
  if (list.length > Math.max(2, Math.ceil(duration / 3))) warnings.push(`${label}: ${list.length} tramos para ${duration} s son demasiados; en un clip de 5–6 s deja 1 o 2 (el modelo no respeta tiempos más justos).`);
  for (const b of list) if (/"|«|»/.test(b.action) && /dice|grita|responde|pregunta/i.test(b.action)) {
    warnings.push(`${label}: un tramo de la línea de tiempo parece llevar diálogo; las frases van en \`lines\` (el compilador las coloca en su tramo).`);
    break;
  }
  return list;
}

const SET_ITEM_SCHEMA = z.object({
  item: z.string().describe("elemento del decorado («puerta del fondo», «lámpara de cobre»)"),
  state: z.string().describe("cómo está («abierta», «encendida, sobre el banco, a la izquierda»)"),
});

const CHARACTER_STATE_FIELDS = {
  look: z.string().describe("vestuario: 'default' o el nombre de un vestuario de su ficha"),
  accessories: z.array(z.string()).describe("accesorios y cómo los lleva («gafas rectangulares negras, puestas»); [] = ninguno"),
  injuries: z.array(z.string()).describe("heridas, manchas o marcas visibles («corte en la mejilla izquierda»); [] = ninguna"),
  hands: z.object({ left: z.string(), right: z.string() }).describe("qué tiene en cada mano («vacía», «@guante_resonancia, filamentos apagados»)"),
  position: z
    .string()
    .describe(
      "dónde está y cómo, respecto a los MUEBLES y la habitación, nunca al cuadro («sentado en el lado del banco que da a la ventana, " +
        "en su extremo izquierdo»). Lo que se ve delante o a la izquierda va en view",
    ),
  emotion: z.string().nullable().optional().describe("emoción visible («preocupado»)"),
};

const VIEW_FIELDS = {
  foreground: z.string().describe("lo más cercano a la cámara al empezar («@elian y @oren, de cintura para arriba»)"),
  midground: z.string().nullable().optional().describe("plano medio, si lo hay («el banco de cobre con la lámpara encendida»)"),
  background: z.string().describe("al fondo («la ventana redonda con la ciudad de neón»)"),
  left_to_right: z.array(z.string()).describe("@alias de quien sale en cuadro, de izquierda a derecha visto desde esta cámara"),
};

const SHOT_VIEW_SCHEMA = z
  .object({ camera: z.string().describe("cámara de la escena (SceneSetup.cameras[].id: «A», «B»…)"), ...VIEW_FIELDS })
  .describe(
    "Cámara del plano y cómo se ve el decorado desde ella al EMPEZAR: qué queda delante, en medio y al fondo, y el orden de " +
      "izquierda a derecha. Coherente con la distribución de la escena y con la posición de cada personaje respecto a los muebles.",
  );

/**
 * Estado ESTRUCTURADO del plano (`ShotState`). En español y con @alias. Sustituye en el prompt a
 * `continuity_states` y fija la disposición: cámara situada (view), posiciones respecto a los muebles y cómo acaba.
 */
export const SHOT_STATE_SCHEMA = z
  .object({
    characters: z
      .array(z.object({ ref: z.string().describe("@alias del personaje"), ...CHARACTER_STATE_FIELDS }))
      .describe("Estado de cada personaje en cuadro al EMPEZAR el plano (el final del plano anterior de la escena)"),
    props: z.array(z.object({ ref: z.string().describe("@alias del objeto"), state: z.string() })).describe("Objetos fuera de las manos y cómo están"),
    environment: z.array(SET_ITEM_SCHEMA).describe("Solo lo que difiere del decorado de la escena (SceneSetup.environment)"),
    view: SHOT_VIEW_SCHEMA.nullable().optional(),
    allowed_changes: z.array(z.string()).describe("Lo que PASA en el plano, lo único que puede cambiar («Elian se pone de pie»)"),
    forbidden_changes: z.array(z.string()).describe("Lo que NO puede pasar, además de los de serie («quitarse las gafas», «cambiar el guante de mano»)"),
    end: z
      .object({
        characters: z
          .array(
            z.object({
              ref: z.string(),
              look: CHARACTER_STATE_FIELDS.look.optional(),
              accessories: CHARACTER_STATE_FIELDS.accessories.optional(),
              injuries: CHARACTER_STATE_FIELDS.injuries.optional(),
              hands: z.object({ left: z.string().optional(), right: z.string().optional() }).optional(),
              position: CHARACTER_STATE_FIELDS.position.optional(),
              emotion: z.string().nullable().optional(),
            }),
          )
          .nullable()
          .optional(),
        props: z.array(z.object({ ref: z.string(), state: z.string() })).nullable().optional(),
        environment: z.array(SET_ITEM_SCHEMA).nullable().optional(),
        view: z
          .object({
            foreground: VIEW_FIELDS.foreground.optional(),
            midground: VIEW_FIELDS.midground,
            background: VIEW_FIELDS.background.optional(),
            left_to_right: VIEW_FIELDS.left_to_right.optional(),
          })
          .nullable()
          .optional()
          .describe("Cómo se ve al acabar desde la misma cámara, si alguien se mueve (solo lo que cambia)"),
      })
      .nullable()
      .optional()
      .describe("Cómo ACABA: solo lo que cambia respecto al inicio (null = acaba igual, salvo poses). Es el inicio del plano siguiente"),
  })
  .describe(
    "Estado estructurado del plano: cámara y qué se ve delante y detrás (view); vestuario, accesorios, heridas, manos, posición " +
      "(respecto a los muebles) y emoción de cada personaje; objetos, entorno, cambios permitidos y prohibidos, y cómo acaba (end). " +
      "Obligatorio en todos los planos. El vídeo y la revisión de la toma se miden contra él.",
  );

const FRAMING_SCHEMA = z
  .object({
    size: z.enum(FRAMING_SIZE_KEYS).describe("tamaño de plano al EMPEZAR el clip (references/10c-encuadres-y-angulos.md)"),
    angle: z.enum(FRAMING_ANGLE_KEYS).optional().describe("altura de la cámara; por defecto altura_ojos. Raros (holandes, vista_gusano, cenital): 1-2 por episodio"),
    side: z.enum(FRAMING_SIDE_KEYS).optional().describe("posición respecto al personaje; por defecto tres_cuartos. subjetivo = no se ve a quien mira"),
  })
  .optional()
  .describe(
    "ENCUADRE de partida del plano: tamaño, altura y lado. Obligatorio en todos los planos. Varía el tamaño dentro de la escena " +
      "(un plano abierto para situar, cerrados para la emoción) y no cortes entre dos planos de la misma cámara con el mismo " +
      "tamaño y ángulo. Si el movimiento cambia el tamaño, el final va en el End de camera_motion.",
  );

const SHOT_SCHEMA = z.object({
  duration_seconds: z.number().optional().describe("5-6 s por clip (una acción, una cámara); más, hasta ~8 s, solo si una frase no cabe. Lo que dure más son dos planos"),
  description: z
    .string()
    .describe(
      "La DESCRIPCIÓN DE LA ESCENA, lo que ve el usuario: quién sale y dónde está respecto a los MUEBLES del mapa de la " +
        "escena («de pie junto al banco de herramientas»), qué hace, los objetos que importan, el momento del día y la luz " +
        "(con LAS MISMAS PALABRAS en todos los clips de la misma escena), el estado de la ropa si cambia (mojada, " +
        "rota); en español con @alias. El sitio, SOLO por su @alias: no describas la habitación (paredes, ventana, puerta, " +
        "muebles), ya la pone la hoja de referencia; nombra un mueble solo para situar a alguien. NADA MÁS: ni encuadre " +
        "(`framing`), ni estilo visual, ni movimiento de cámara (`camera_motion`), ni diálogo (`lines`), " +
        "ni sonido (`sound`), ni rótulos (`on_screen_text`), ni tiempos (`timeline`), ni el «así termina» (`last_frame_context`): " +
        "todo eso tiene su campo y lo coloca el compilador. En un \"continue\", parte " +
        "del «así termina» del clip anterior: no hagas entrar ni sentarse a quien ya está.",
    ),
  characters: z.array(z.string()).optional().describe("nombres (exactos) de los personajes del inventario que aparecen en el plano"),
  props: z.array(z.string()).optional().describe("nombres (exactos) de los objetos del inventario que aparecen en el plano (máx. 1-2)"),
  wardrobe: WARDROBE_SCHEMA,
  framing: FRAMING_SCHEMA,
  camera_motion: z.string().optional().describe("el movimiento de cámara, EN INGLÉS y uno solo: copia el prompt del movimiento de references/10b-catalogo-movimientos.md (Camera… Movement… Speed… Framing… End…); para elegirlo, references/10-direccion-camara.md. Va aquí y NO en la descripción: el compilador lo pone justo detrás del estilo"),
  requires_lip_sync: z.boolean().optional().describe("true si hay personaje hablando en pantalla (lip-sync)"),
  audio_mode: z
    .enum(["references", "model"])
    .optional()
    .describe(
      'Cómo se resuelve la voz: "model" (por defecto) = el modelo genera su propia voz a partir de la ' +
        "descripción; \"references\" = se adjunta la voz real de quien habla, si el modelo la admite y " +
        "el personaje la tiene configurada.",
    ),
  transition: z
    .enum(["continue", "cut"])
    .optional()
    .describe("Transición desde el plano anterior: 'continue' = encadenado (empieza en su último fotograma); 'cut' = corte de cámara. Por defecto 'cut'."),
  location: z.string().optional().describe("Nombre (exacto) de la localización del plano, si no es la dominante del nodo"),
  music_override: z
    .string()
    .optional()
    .describe('Obsoleto: los clips NUNCA llevan música (solo diálogo y efectos); la banda sonora va en el montaje. Se ignora.'),
  lines: z.array(LINE_SCHEMA).optional().describe("Intervenciones habladas del clip (narración o diálogo), en orden"),
  last_frame_context: z
    .string()
    .optional()
    .describe(
      "«Así termina»: cómo queda el ÚLTIMO fotograma de este clip, en 1-3 frases y con @alias: quién se ve y dónde " +
        "(izquierda/centro/derecha), de pie o sentado, qué tiene en las manos, los objetos que importan contados " +
        "(«queda UNA manzana en el plato») y quién ha salido de cuadro. Va aparte de `description` (no la ensucies " +
        "con esto). El clip siguiente \"continue\" empieza exactamente aquí: su acción parte de este estado. " +
        "Escríbelo en TODOS los clips.",
    ),
  timeline: TIMELINE_SCHEMA,
  sound: SOUND_SCHEMA,
  on_screen_text: ON_SCREEN_TEXT_SCHEMA,
  state: SHOT_STATE_SCHEMA.optional(),
});

/**
 * Esquema compartido por `generate_shot`/`generate_episode`: cuesta dinero real y la ejecutan tanto el
 * Director (texto) como la UI (botones, vía `POST /api/series/[id]/tools/[name]`, mismo `run`). Los
 * campos de confirmación/opciones (`dry_run`, `generate_chain`, `break_chain`, `approve_and_generate`)
 * los rellena la UI al reintentar con el `input_patch` de la opción elegida (ver `ToolOutcome`); el
 * Director normalmente solo usa `user_confirmed_cost`/`estimated_cost_usd`.
 */
const GENERATE_BASE_SCHEMA = {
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
/** Lo del estado del plano que se ve en su fotograma (el inicio): sirve para saber si el fotograma sigue valiendo. */
function startStateKey(st: Pick<ShotState, "characters" | "props" | "environment"> | null | undefined): string {
  return st ? JSON.stringify({ c: st.characters ?? [], p: st.props ?? [], e: st.environment ?? [] }) : "null";
}

async function videoConcurrencyLabel(): Promise<string> {
  const { maxVideoJobs, maxBatchClips } = await import("@/lib/jobs/scheduler");
  const n = Math.max(1, Math.min(maxVideoJobs(), maxBatchClips()));
  return n === 1 ? "1 clip a la vez: se procesan de uno en uno" : `${n} clips a la vez`;
}

export const SHOT_TOOLS: ToolDef[] = [
  def({
    name: "plan_shots",
    description:
      "Descompone un episodio (nodo) en planos (clips) DESDE su guion estructurado aprobado (script_doc). " +
      "Cada plano lleva scene_id y beat_ids que indican qué escena y beats del guion cubre. El diálogo sale " +
      "de los beats (on_screen=true → línea de diálogo en el clip; on_screen=false → narración en el montaje). " +
      "El vestuario decide qué hoja de referencia se adjunta. REEMPLAZA todos los planos del nodo (pásale siempre " +
      "la lista completa). Valida duración/cadenas y devuelve avisos (no errores). ANTES de llamarla: lee " +
      "`references/09-planificacion-clips.md`, `references/15-qa-escena.md` (los criterios EXACTOS con los que se revisará " +
      "cada clip) y `references/20-continuidad-de-escena.md`, y fija el decorado y las cámaras de cada escena con " +
      "set_scene_setup. Cada plano lleva su `framing` (tamaño, altura y lado) y su `state` (cámara y vista, posiciones respecto a los muebles, vestuario, " +
      "accesorios, manos, objetos, cambios permitidos y cómo acaba). Un plano solo enseña lo que ve su cámara: si la acción tiene que " +
      "enseñar algo de otra vista, corta a la cámara que lo ve. Planos que el modelo sabe rodar: 1 o 2 tramos por clip de 5–6 s, " +
      "lo que alguien mira en cuadro o a un lado (nunca «hacia la cámara»: la QA lo bloquea) y quien entra durante el plano solo en " +
      "state.end.characters, no en state.characters, y no se para al entrar (el modelo lo hace seguir andando: o el plano acaba cuando " +
      "aparece, o entra hasta su sitio final). Si alguien tiene que mirar hacia algo, encuadre de tres cuartos, no de perfil. Escribe escena a escena y repasa cada clip con el " +
      "«Repaso de coherencia» ANTES de escribirlo: al terminar pasa la QA y un repaso interno de hasta 4 rondas. Para " +
      "corregir planos ya creados usa update_shot, no vuelvas a llamar a plan_shots.",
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
        const mentionSync = syncMentionsIntoShot(sh.description, chars, locs, props, warnings, `Clip ${order + 1}`);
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

        const duration = sh.duration_seconds ?? 5;
        totalDuration += duration;
        const speechNeeded = dialogueSecondsNeeded(sh.lines ?? []);
        if (speechNeeded > duration + 0.2) {
          warnings.push(`Clip ${order + 1}: el habla necesita ~${speechNeeded} s a ~2,5 palabras/s y el clip dura ${duration} s: alárgalo, acorta las réplicas o repártelas.`);
        }
        const longWarning = longClipWarning(duration, speechNeeded, limits?.min_duration_seconds ?? null);
        if (longWarning) warnings.push(`Clip ${order + 1}: ${longWarning}`);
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

        const shot = await ctx.repo.createShot({
          series_id: sid, node_id: node.id, order_index: order,
          duration_seconds: duration, description: sh.description,
          camera_motion: sh.camera_motion,
          shot_type: sh.framing ? framingLabel(sh.framing) : null,
          character_ids: shotCharIds.length ? shotCharIds : null,
          wardrobe_looks: wardrobeLooks,
          prop_ids: shotPropIds.length ? shotPropIds : null,
          transition: order === 0 && transition === "continue" ? "cut" : transition,
          last_frame_context: sh.last_frame_context?.trim() || null,
          timeline: normalizeTimeline(sh.timeline, duration, `Clip ${order + 1}`, warnings),
          sound: sh.sound?.trim() || null,
          on_screen_text: onScreenText,
          location_id: shotLocId,
          requires_lip_sync: sh.requires_lip_sync ?? false,
          audio_mode: sh.audio_mode ?? undefined,
          music_override: sh.music_override ?? null,
          status: "planned",
          scene_id: sh.scene_id,
          beat_ids: sh.beat_ids?.length ? sh.beat_ids : null,
          continuity_states: continuityStates,
          // Storyboard visual: estado estructurado del plano (lo usa el compilador con `visual_storyboard: "on"`).
          state: (sh.state as ShotState | undefined) ?? null,
          // El plano es el ÚNICO dueño de su producción desde que se crea: se estampan aquí los
          // ajustes de la serie (paso 7) como valores de partida; cambiarlos luego en el plano no
          // vuelve a mirar la serie (resolución: plano > ajustes de la serie, ver `production.ts`).
          provider: ps?.provider ?? null,
          model: ps?.model ?? null,
          resolution: ps?.resolution ?? null,
          aspect_ratio: ps?.aspect_ratio ?? series?.aspect_ratio ?? null,
        });

        for (const name of sh.characters ?? []) noteNoSheet(name, order + 1);
        for (const line of sh.lines ?? []) if (line.kind === "dialogue") noteNoSheet(line.character, order + 1);
        let lineOrder = 0;
        for (const line of sh.lines ?? []) {
          const who = lineSpeaker(line, chars, `Clip ${order + 1}`, warnings);
          await ctx.repo.createLine({
            series_id: sid, node_id: node.id, shot_id: shot.id, order_index: lineOrder++,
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

      // QA de la escena nada más planificar, con REPASO INTERNO (`scene-autofix.ts`): revisa, corrige cada clip
      // con hallazgos en paralelo y vuelve a revisar lo que cambió, antes de devolver nada. El Director recibe
      // los planos ya limpios; solo le llega lo que no se arregla en el clip o lo que queda tras el repaso.
      ctx.emit({ type: "patch", seriesId: sid });
      const fixedRun = await reviewAndFixNode({
        nodeId: node.id,
        deps: {
          loadGraph: () => ctx.repo.getGraph(sid),
          updateShot: (id, patch) => ctx.repo.updateShot(id, patch),
          updateLine: (id, patch) => ctx.repo.updateLine(id, patch),
        },
      });
      const qaBlock = fixedRun
        ? (() => {
            const { qa, fixed } = fixedRun;
            const issues = qa.some((r) => r.blockers.length || r.warnings.length);
            const fixedText = fixed.length
              ? `\n\n🛠️ Repaso interno: corregidos ${fixed.reduce((a, f) => a + f.findings, 0)} hallazgo(s) en ${fixed.length} clip(s):\n` +
                fixed.map((f) => `- Clip #${f.order + 1}: ${f.note || "ajustado"}`).join("\n")
              : "";
            console.log(`[plan_shots] ${i.node_code}: repaso interno ${fixedRun.rounds} ronda(s), ${fixed.length} clip(s) corregidos, ~$${fixedRun.costUsd.toFixed(2)}`);
            return (
              fixedText +
              `\n\n🔎 ${qaReportText(qa, i.node_code)}` +
              (issues
                ? "\nLo que queda tras el repaso interno: corrígelo tú con update_shot (todos los clips afectados en paralelo, " +
                  "en una sola tanda) y llama una vez a review_shots. NUNCA vuelvas a llamar a plan_shots para corregir. " +
                  "Lo que no es del clip (una hoja, una voz, el estilo, el modelo) o lo que cambie la historia, pregúntaselo " +
                  "al usuario (references/15-qa-escena.md)."
                : "\nCuéntale al usuario, en una lista corta, qué has pulido en el repaso.")
            );
          })()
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
      scene_id: z.string().optional().describe("Escena del guion que cubre el plano (S1, S2…)"),
      beat_ids: z.array(z.string()).optional().describe("Beats del guion que cubre (S1.B1…). Las narraciones de esos beats que falten se añaden como líneas"),
      duration_seconds: z.number().optional(),
      description: z
        .string()
        .optional()
        .describe("Solo la descripción de la escena (quién, dónde respecto a los muebles, qué hace, momento del día y luz, con @alias; el sitio solo por su @alias, sin describirlo); sin encuadre (framing), estilo, movimiento de cámara ni diálogo"),
      characters: z.array(z.string()).optional(),
      lines: z.array(LINE_SCHEMA).optional().describe("Intervenciones habladas de ESTE plano (narración o diálogo), en orden; reemplaza las que tuviera."),
      wardrobe: WARDROBE_SCHEMA.describe(
        "Vestuario de cada personaje del plano (sustituye al anterior; [] = todos con el por defecto). " +
          "Si cambias la descripción y cambia lo que lleva alguien, actualízalo también.",
      ),
      props: z.array(z.string()).optional(),
      framing: FRAMING_SCHEMA.describe("Encuadre de partida del plano (tamaño, altura y lado). Ver plan_shots."),
      camera_motion: z.string().optional().describe("El movimiento de cámara en inglés, del catálogo references/10b-catalogo-movimientos.md; nunca en la descripción"),
      requires_lip_sync: z.boolean().optional(),
      audio_mode: z
        .enum(["references", "model"])
        .optional()
        .describe(
          'Cómo se resuelve la voz: "model" (por defecto) = el modelo genera su propia voz a partir de la ' +
            "descripción; \"references\" = se adjunta la voz real de quien habla, si el modelo la admite y " +
            "el personaje la tiene configurada.",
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
      timeline: TIMELINE_SCHEMA.describe("Línea de tiempo del clip (sustituye a la anterior; [] = sin tramos). Ver plan_shots."),
      sound: SOUND_SCHEMA,
      on_screen_text: ON_SCREEN_TEXT_SCHEMA,
      state: SHOT_STATE_SCHEMA.optional().describe(
        "Estado estructurado del plano (sustituye al anterior entero): cámara y vista (view), personajes, objetos y cómo acaba. Ver plan_shots.",
      ),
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
      const { shot_id, characters, props, location, wardrobe, lines, ignore_continuity_conflicts, ignore_review_blockers, framing, ...rest } = i;
      const warnings0: string[] = [];
      const patch: Record<string, unknown> = { ...rest };
      if (framing !== undefined) patch.shot_type = framingLabel(framing);
      if (rest.last_frame_context !== undefined) patch.last_frame_context = rest.last_frame_context.trim() || null;
      if (rest.sound !== undefined) patch.sound = rest.sound.trim() || null;
      if (rest.on_screen_text !== undefined) patch.on_screen_text = rest.on_screen_text.trim() || null;
      if (rest.timeline !== undefined) {
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        patch.timeline = normalizeTimeline(rest.timeline, rest.duration_seconds ?? current?.duration_seconds ?? 5, "Plano", warnings0);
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
      const affectsImage = ["description", "framing", "characters", "wardrobe", "props", "transition", "location", "generation_mode", "start_frame_url", "end_frame_url"].some(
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
      if (affectsImage || lines !== undefined) patch.clip_stale = true;

      // Storyboard visual: el fotograma aprobado se compuso con el estado, la descripción (encuadre) y la cámara
      // de antes. Si cambian, deja de estar aprobado (hay que rehacerlo y volver a aprobarlo antes de rodar).
      let keyframeNote = "";
      if (i.state !== undefined || i.description !== undefined || i.camera_motion !== undefined || framing !== undefined) {
        const current = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        // El estado entra en el prompt del vídeo (con storyboard visual): un clip hecho con el anterior queda desfasado.
        if (i.state !== undefined && current?.clip_video_url && JSON.stringify(i.state) !== JSON.stringify(current.state ?? null)) patch.clip_stale = true;
        const kf = current?.keyframe;
        if (kf) {
          const changed = [
            // Solo el estado INICIAL (personajes, objetos, entorno) se ve en el fotograma; el final, los cambios
            // permitidos y los prohibidos no cambian cómo empieza el plano.
            i.state !== undefined && startStateKey(i.state) !== startStateKey(current?.state ?? null) ? "el estado inicial" : null,
            i.description !== undefined && i.description.trim() !== (current?.description ?? "").trim() ? "la descripción" : null,
            i.camera_motion !== undefined && i.camera_motion.trim() !== (current?.camera_motion ?? "").trim() ? "el movimiento de cámara" : null,
            framing !== undefined && framingLabel(framing) !== (current?.shot_type ?? "") ? "el encuadre" : null,
          ].filter((x): x is string => !!x);
          if (changed.length) {
            // `stale`: la viñeta ya no cuenta el plano actual; prepare_storyboard la rehace.
            patch.keyframe = { ...kf, approved_at: null, approved_by: null, stale: kf.url ? true : kf.stale ?? null };
            keyframeNote =
              ` Fotograma del storyboard a rehacer: ha cambiado ${changed.join(", ")}` +
              `${kf.approved_at ? " y pierde la aprobación" : ""}; genéralo de nuevo y que el usuario lo apruebe antes de rodar el plano.`;
          }
        }
      }
      if (i.state !== undefined) patch.state = i.state as ShotState;

      const shot = await ctx.repo.updateShot(shot_id, patch);

      // `lines` reemplaza SOLO las de este plano (plan_shots hace lo mismo pero para todo el nodo).
      if (lines !== undefined || i.duration_seconds !== undefined) {
        const cur = (await ctx.repo.listShots(sid)).find((s) => s.id === shot_id);
        const textLines = lines ?? (await ctx.repo.getGraph(sid))?.lines.filter((l) => l.shot_id === shot_id) ?? [];
        const dur = i.duration_seconds ?? cur?.duration_seconds ?? 0;
        const speechNeeded = dialogueSecondsNeeded(textLines);
        if (dur && speechNeeded > dur + 0.2) {
          warnings.push(`El habla necesita ~${speechNeeded} s a ~2,5 palabras/s y el clip dura ${dur} s: alárgalo, acorta las réplicas o repártelas.`);
        }
      }
      if (lines !== undefined) {
        await ctx.repo.deleteLinesOfShot(shot_id);
        const chars = await ctx.repo.listCharacters(sid);
        let lineOrder = 0;
        for (const line of lines) {
          const who = lineSpeaker(line, chars, "Plano", warnings);
          await ctx.repo.createLine({
            series_id: sid, node_id: shot.node_id, shot_id, order_index: lineOrder++,
            kind: line.kind, character_id: who.character_id, speaker: who.speaker,
            text: line.text, voice_fx: line.voice_fx ?? null,
          });
        }
      }
      // Narraciones del guion de los beats del plano que no estén ya en ningún plano del episodio.
      if (lines !== undefined || i.beat_ids !== undefined) {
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
      return `Plano actualizado (orden ${shot.order_index}).${keyframeNote}${warnBlock}`;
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
      const results: ShotQA[] = withContinuityGate(
        await qaShots({ graph, shots, review: "run", force: i.force, updateShot: (id, patch) => ctx.repo.updateShot(id, patch) }),
        graph,
      );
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
      // Desde el Director, el ÚLTIMO mensaje del usuario tiene que validar el storyboard por su nombre
      // (no vale la confirmación de un coste ni un «sí» a otra pregunta). Ver `isStoryboardApprovalMessage`.
      if (ctx.actor === "director" && !isStoryboardApprovalMessage(ctx.lastUserText)) {
        return (
          "❌ No apruebo el storyboard: el último mensaje del usuario no lo valida (no lo nombra o confirma otra cosa, " +
          "como el coste de una repetición). Pregúntaselo de forma explícita («¿Das por bueno el storyboard tal como está?») " +
          "y llama a approve_storyboard solo cuando responda que sí nombrándolo, o que lo apruebe con el botón del estudio."
        );
      }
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
    name: "split_shot",
    description:
      "Parte un plano en DOS planos seguidos (p. ej. un plano largo en el que el modelo deriva la cámara). El primero conserva " +
      "el id y queda con `first_duration_seconds`; el segundo es un plano nuevo justo detrás con el resto de la duración, la " +
      "misma escena, personajes, objetos, localización y modelo, y `transition` (por defecto `cut`). La línea de tiempo se reparte " +
      "por el segundo de corte (rebasada a 0 en el segundo) y las frases van al primero salvo las de `lines_to_second` " +
      "(índices 0-based entre las frases del plano). Los dos quedan sin clip vigente (a rehacer) y sin fotograma; los planos " +
      "siguientes se renumeran. Gratis. DESPUÉS reescribe la descripción, la cámara, el estado (`state`) y el «así termina» de " +
      "cada mitad con update_shot: la descripción copiada sigue hablando del plano entero. Solo cuando el usuario lo pida o acepte.",
    schema: z.object({
      node_code: z.string(),
      shot_order: z.number().int().describe("Índice (0-based) del plano a partir"),
      first_duration_seconds: z.number().positive().describe("Duración del primer plano; el segundo dura el resto"),
      lines_to_second: z.array(z.number().int()).optional().describe("Índices (0-based, en orden) de las frases del plano que pasan al segundo"),
      second_transition: z.enum(["cut", "continue"]).optional().describe("Cómo entra el segundo: cut (por defecto) o continue"),
    }),
    run: (i, ctx) => runSplitShot(i, ctx),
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
      "aceptado. Para generar el episodio entero " +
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
      "haya aceptado. Pasa antes la checklist " +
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
      "y el motor sigue topando los clips a la vez EN TOTAL entre todos los lotes del encargo (DEDALO_MAX_VIDEO_JOBS, 3 por defecto). Solo " +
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
      message: `Listo para generar ${codes.length} episodio(s) (${codes.join(", ")}), máx. ${await videoConcurrencyLabel()}.`,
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

  // Storyboard visual (docs/storyboard-visual-y-continuidad.md): orden efectivo "plan". Un plano B/C (corte o
  // escena nueva) se rueda contra su fotograma APROBADO: sin él no se encola (se lista con el motivo y se
  // encolan los demás). Los A ("continue") no llevan fotograma propio y Start & end frame usa sus imágenes.
  const storyboardOn = storyboardActive(graph.series.production_settings);
  // «Fotograma primero» automático (por defecto, `frame_review` != "manual"): lo que falte (decorado de la
  // escena, viñeta del corte) se hace en la MISMA cadena que el vídeo y se aprueba solo al llegar. Así se
  // planifica y se rueda, sin pasar por la pestaña Fotogramas (como Higgsfield o Buzzy).
  const autoFrames = storyboardOn && framesAutoApproved(graph.series.production_settings);
  const masterScenes = new Map<string, SceneSetup>();
  const frameShotIds = new Set<string>();
  const keyframeRejected: { shot: Shot; reason: string }[] = [];
  if (storyboardOn) {
    const rejectedIds = new Set<string>();
    targetShots = targetShots.filter((s) => {
      if (s.generation_mode === "first_last") return true;
      const prev = previousShot(s, allShots);
      let reason: string | null = null;
      if (autoFrames && continuityCase(s, prev) !== "A") {
        const setup = sceneSetupFor(node, s.scene_id);
        if (!setup) reason = `El plano ${s.order_index + 1} no tiene decorado de escena (set_scene_setup).`;
        else {
          // Si la cámara del plano es una vista de la hoja, la viñeta parte de ella: no hace falta maestra.
          const masterMissing = keyframeBase(setup, s)?.source !== "sheet_view" && (!setup.master?.url || !!setup.master.notes?.trim());
          if (masterMissing) masterScenes.set(setup.scene_id, setup);
          if (masterMissing || keyframeNeedsImage(s, setup)) frameShotIds.add(s.id);
        }
      } else {
        reason = keyframeGate(s, prev);
      }
      // Un A que continúa a un plano que no se rueda ahora (y no tiene clip válido) se queda sin su inicio.
      if (!reason && prev && continuityCase(s, prev) === "A" && rejectedIds.has(prev.id) && (!prev.clip_video_url || prev.clip_stale)) {
        reason = `El plano ${s.order_index + 1} continúa el ${prev.order_index + 1}, que no se rueda todavía.`;
      }
      if (reason) {
        keyframeRejected.push({ shot: s, reason });
        rejectedIds.add(s.id);
      }
      return !reason;
    });
    if (targetShots.length === 0) {
      return {
        status: "blocked",
        code: "storyboard_frames_missing",
        message:
          `No hay nada que rodar en ${input.node_code}: ${keyframeRejected.map((r) => r.reason).join(" ")} ` +
          "Con el storyboard visual, cada plano de corte o de escena nueva necesita su fotograma aprobado antes de rodarse " +
          "(prepare_storyboard y que el usuario los apruebe en la pestaña Fotogramas).",
      };
    }
  }
  const keyframeNote = keyframeRejected.length
    ? `Fotograma primero: NO se encolan ${keyframeRejected.length} plano(s) sin fotograma aprobado: ${keyframeRejected.map((r) => r.reason).join(" ")}`
    : null;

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
  // Fotograma primero automático: el coste incluye los decorados y las viñetas que se harán en la cadena.
  const imagesCount = masterScenes.size + frameShotIds.size;
  const cost = videoCost + imagesCount * STORYBOARD_IMAGE_COST_USD;
  const missingLooks = shotsMissingLookSheets(graph).filter((m) => targetShots.some((s) => s.node_id === node.id && s.order_index === m.shot_order));
  const warnings = [...costWarnings];
  if (keyframeNote) warnings.push(keyframeNote);
  if (imagesCount > 0) {
    warnings.push(
      `Fotograma primero: antes de cada vídeo se dibujan ${masterScenes.size ? `${masterScenes.size} decorado(s) de escena y ` : ""}` +
        `${frameShotIds.size} viñeta(s) (~$${(imagesCount * STORYBOARD_IMAGE_COST_USD).toFixed(2)}, incluido en el coste). Cada viñeta se revisa contra el plano antes del vídeo y, ` +
        `si no cuadra, se rehace sola (hasta 2 veces más, ~$${STORYBOARD_IMAGE_COST_USD.toFixed(2)} cada una); el vídeo solo se rueda con una que cuadre.`,
    );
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
    if ((shot.audio_mode ?? "model") !== "references") continue;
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
  const [qa, sheets] = await Promise.all([
    qaShots({ graph, shots: qaTargets, review: "run", updateShot: (id, patch) => ctx.repo.updateShot(id, patch) }),
    // Hoja de continuidad de cada escena tocada (scene-continuity.ts): lo que solo se ve leyendo la escena entera.
    ensureSceneContinuity({ graph, node, targets: qaTargets, updateNode: (id, patch) => ctx.repo.updateNode(id, patch) }),
  ]);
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
  // Continuidad de escena (26-12-2026): con decorados de escena, ningún plano se rueda sin su estado, su
  // cámara situada y la cadena de estados sin bloqueos. Comprobación fija: no se puede ignorar.
  withContinuityGate(qa, { ...graph, shots: graph.shots.map((s) => qaTargets.find((t) => t.id === s.id) ?? s) });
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

  // Sin validación del storyboard (26-12-2026, «el storyboard lo eliminábamos del todo»): como en Higgsfield
  // o Buzzy, se planifica y se rueda. Lo único que se confirma antes de gastar es el coste.
  if (!hasConfirmedCost) {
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
  let isFirstShot = true;
  // Vídeos YA en cola o en marcha de este episodio (de llamadas anteriores): con orden estricto, un plano
  // lanzado aparte espera también a ellos. Si no, el Director relanzaba planos sueltos (generate_shot uno a
  // uno) que no esperaban a nadie y adelantaban a los del lote (25-12-2026: salieron 10, 12-19 antes que 5-8).
  // Con storyboard visual el orden efectivo es "plan" (ver `ProductionSettings.generation_order`): solo los A
  // esperan al vídeo del anterior (también si está en cola de una llamada previa); los B/C van en paralelo.
  // Orden "plan" (26-12-2026, también sin storyboard visual): un «continúa» espera al vídeo del anterior
  // (necesita su último fotograma); los cortes no esperan a nadie y avanzan en paralelo hasta el tope del
  // motor (3 vídeos). Su continuidad la fijan el decorado, la cámara y el estado del plano; si el anterior ya
  // tiene clip al enviarse, su último fotograma va además como referencia.
  const planOrder = storyboardOn || graph.series.production_settings?.generation_order === "plan";
  const strictOrder = !planOrder && strictGenerationOrder(graph.series.production_settings);
  const activeVideoJobByShotId = new Map<string, string>();
  /** Orden "plan": qué se lanza en paralelo y qué espera (para el aviso del resultado). */
  const planParallel: number[] = [];
  const planWaiting: { order: number; after: number }[] = [];
  if (strictOrder || planOrder) {
    const nodeShotIds = new Set(allShots.filter((o) => o.node_id === node.id).map((o) => o.id));
    const active = (await ctx.repo.listJobs(sid))
      .filter((j) => j.kind === "video" && j.shot_id && nodeShotIds.has(j.shot_id) && !["done", "failed", "canceled"].includes(j.status))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const j of active) activeVideoJobByShotId.set(j.shot_id as string, j.id);
  }
  /** Job de vídeo del plano: el de esta tanda o, si no, uno que ya estuviera en cola o en marcha. */
  const videoJobFor = (shotId: string) => videoJobIdByShotId.get(shotId) ?? activeVideoJobByShotId.get(shotId);

  // Fotograma primero automático: los decorados y viñetas que ya estaban dibujados (p. ej. con
  // prepare_storyboard) y sin aprobar valen tal cual, como si acabaran de llegar.
  if (autoFrames) {
    const at = new Date().toISOString();
    const setups = node.scene_setups ?? [];
    let setupsChanged = false;
    const nextSetups = setups.map((su) => {
      if (masterScenes.has(su.scene_id) || !su.master?.url || su.master.approved_at) return su;
      if (!targetShots.some((s) => s.scene_id === su.scene_id)) return su;
      setupsChanged = true;
      return { ...su, master: { ...su.master, approved_at: at, approved_by: "auto" } };
    });
    if (setupsChanged) await ctx.repo.updateNode(node.id, { scene_setups: nextSetups });
    for (const s of targetShots) {
      const kf = s.keyframe;
      if (frameShotIds.has(s.id) || !kf?.url || kf.approved_at || s.generation_mode === "first_last") continue;
      if (continuityCase(s, previousShot(s, allShots)) === "A") continue;
      await ctx.repo.updateShot(s.id, { keyframe: { ...kf, approved_at: at, approved_by: "auto" } });
    }
  }

  // Después, los decorados que falten (sin esperar a nadie: son imágenes).
  const masterJobByScene = new Map<string, string>();
  for (const setup of masterScenes.values()) {
    const built = buildSceneMasterJob(graph, node, setup);
    const mj = await ctx.repo.createJob({
      series_id: sid, kind: "image", provider: STORYBOARD_IMAGE_MODEL.vulcano_provider, model: STORYBOARD_IMAGE_MODEL.model,
      node_id: node.id, label: `${input.node_code} · decorado de ${setup.scene_id}`,
      target: { entity: "scene_master", id: node.id, slot: setup.scene_id }, cost_usd: STORYBOARD_IMAGE_COST_USD,
      payload: built.payload, batch_id: batch?.id ?? null, order_index: batch ? orderIndex++ : null,
    });
    jobsCreated.push(mj.id);
    masterJobByScene.set(setup.scene_id, mj.id);
    totalCost += STORYBOARD_IMAGE_COST_USD;
  }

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
    const createFrame = framePlan.composeFrame && (!shotForJob.start_frame_url || forceSingle);

    const est = estimateShotCost(shotForJob, graph, caps);
    totalCost += est.cost_usd ?? 0;
    const shotLabel = `${input.node_code} · plano ${shot.order_index + 1}`;

    // Dentro de `generate_episodes`, el primer plano espera al episodio anterior; con el orden "plan" (sin
    // cadena entre planos) todos, para que los episodios sigan yendo uno detrás de otro.
    const extraDeps = (isFirstShot || planOrder) && priorDependsOnJobIds?.length ? priorDependsOnJobIds : [];
    isFirstShot = false;

    let frameJobId: string | null = null;
    if (createFrame) {
      const d = buildShotJobData("image", { shot: shotForJob, graph, caps });
      const frameJob = await ctx.repo.createJob({
        series_id: sid, kind: "image", provider: d.provider, model: d.model, payload: d.payload, shot_id: shot.id,
        label: `Fotograma · ${shotLabel}`, target: { entity: "shot_frame", id: shot.id },
        batch_id: batch?.id ?? null, order_index: batch ? orderIndex++ : null,
        depends_on_job_ids: extraDeps.length ? extraDeps : null,
      });
      jobsCreated.push(frameJob.id);
      frameJobId = frameJob.id;
    }

    // Dependencias del vídeo: su propio fotograma (si se crea en esta tanda) o, en una cadena
    // "continue", el vídeo del plano anterior (del que necesita el último fotograma). Si ninguno de
    // los dos se está generando AHORA (ya estaban hechos), no hace falta esperar a nadie. Si este es
    // el primer plano de un episodio dentro de `generate_episodes`, además espera al episodio anterior.
    const dependsOn: string[] = [...(frameJobId ? [] : extraDeps)];
    if (frameJobId) dependsOn.push(frameJobId);
    // Fotograma primero automático: la viñeta del corte, después de su decorado. Su prompt se compone al
    // enviarla (`lazy_keyframe`, ver jobs/submit.ts), cuando el decorado ya existe. El vídeo espera a la viñeta.
    if (frameShotIds.has(shot.id)) {
      const setup = sceneSetupFor(node, shot.scene_id)!;
      const mj = masterJobByScene.get(setup.scene_id);
      const kj = await ctx.repo.createJob({
        series_id: sid, kind: "image", provider: STORYBOARD_IMAGE_MODEL.vulcano_provider, model: STORYBOARD_IMAGE_MODEL.model,
        node_id: node.id, shot_id: shot.id, label: `Viñeta · ${shotLabel}`,
        target: { entity: "shot_keyframe", id: shot.id }, cost_usd: STORYBOARD_IMAGE_COST_USD,
        payload: { ...STORYBOARD_IMAGE_MODEL, lazy_keyframe: true, node_id: node.id, scene_id: setup.scene_id },
        batch_id: batch?.id ?? null, order_index: batch ? orderIndex++ : null,
        depends_on_job_ids: mj ? [mj] : null,
      });
      jobsCreated.push(kj.id);
      dependsOn.push(kj.id);
      totalCost += STORYBOARD_IMAGE_COST_USD;
    }
    else if (waitsForPrevVideo) {
      const dependsOnShotId = chainDependsOnShotId(shotForJob, graph, caps);
      const prevVideoId = dependsOnShotId ? videoJobFor(dependsOnShotId) : undefined;
      if (prevVideoId) dependsOn.push(prevVideoId);
    }
    // Orden de generación (`generation_order`): "strict" (por defecto) = de uno en uno, 1 → 2 → … → N, cada
    // clip espera al anterior del episodio aunque cambie de escena; "by_scene" = en orden DENTRO de la escena
    // y las escenas en paralelo. Con la revisión automática de cada toma, el plano siguiente espera al
    // veredicto del anterior (si pide rehacerlo, se para todo lo que viene detrás); con el fotograma de
    // continuidad en los cortes, necesita el último fotograma real del anterior.
    const prevInScene = allShots
      .filter((o) => o.node_id === shot.node_id && o.order_index < shot.order_index)
      .sort((a, b) => b.order_index - a.order_index)[0];
    const sameScene = !!prevInScene && (!shot.scene_id || !prevInScene.scene_id || prevInScene.scene_id === shot.scene_id);
    const sequential = autoTakeReviewMode(graph) !== "off" || continuityFrameOn(graph.series.production_settings, shot.id);
    if (planOrder) {
      // Orden "plan": un A ("continue") espera al vídeo del anterior, de esta tanda o ya en cola; un B/C no
      // espera a ningún vídeo (con storyboard visual se mide contra su fotograma aprobado).
      const prev = previousShot(shot, allShots);
      if (prev && continuityCase(shotForJob, prev) === "A") {
        const prevJob = videoJobFor(prev.id);
        if (prevJob && !dependsOn.includes(prevJob)) dependsOn.push(prevJob);
        if (prevJob) planWaiting.push({ order: shot.order_index + 1, after: prev.order_index + 1 });
        else planParallel.push(shot.order_index + 1);
      } else {
        planParallel.push(shot.order_index + 1);
      }
    } else if (strictOrder) {
      // El vídeo pendiente del plano anterior MÁS CERCANO que tenga uno (de esta tanda o de antes).
      const earlier = allShots
        .filter((o) => o.node_id === shot.node_id && o.order_index < shot.order_index)
        .sort((a, b) => b.order_index - a.order_index);
      const prevJob = earlier.map((o) => videoJobFor(o.id)).find(Boolean);
      if (prevJob && !dependsOn.includes(prevJob)) dependsOn.push(prevJob);
    } else if (prevInScene && sequential && sameScene) {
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
  // Solo si al acabar este lote TODOS los planos del episodio tendrán un clip vigente: con el storyboard
  // visual se ruedan escenas sueltas y montar el episodio mezclaría clips nuevos con otros desfasados
  // (25-12-2026, prueba de la S3: el lote de 4 clips encoló el montaje del episodio entero).
  const missingForMerge = allShots
    .filter((o) => o.node_id === node.id)
    .filter((o) => !videoJobIdByShotId.has(o.id) && (!o.clip_video_url || o.clip_stale))
    .sort((a, b) => a.order_index - b.order_index);
  if (isBatch && batch && missingForMerge.length > 0) {
    mergeNote = ` El montaje del episodio no se lanza: faltan clips vigentes de los planos ${missingForMerge.map((o) => `#${o.order_index + 1}`).join(", ")}.`;
  }
  if (isBatch && batch && missingForMerge.length === 0) {
    const mergeJob = await ctx.repo.createJob({
      series_id: sid, kind: "merge", node_id: node.id, payload: {},
      label: `Montaje · ${input.node_code}`, target: { entity: "episode_merge", id: node.id },
      batch_id: batch.id, order_index: orderIndex++,
      depends_on_job_ids: [...videoJobIdByShotId.values()],
    });
    jobsCreated.push(mergeJob.id);
    mergeJobId = mergeJob.id;
    mergeNote = " Al terminar todos los clips del episodio, se montará el vídeo final.";
    await ctx.repo.updateJobBatch(batch.id, { total_jobs: jobsCreated.length });
  }

  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();

  ctx.emit({ type: "patch", seriesId: sid });
  const batchNote = batch ? ` Lote ${batch.id} (máx. ${await videoConcurrencyLabel()}).` : "";
  // Orden "plan": qué va en paralelo, qué espera al vídeo anterior y qué no se ha encolado.
  const planNote = planOrder
    ? ` Orden por dependencias: ${planParallel.length ? `en paralelo (sin esperar a ningún vídeo) ${planParallel.map((n) => `#${n}`).join(", ")}` : "nada en paralelo"}` +
      `${planWaiting.length ? `; esperan al vídeo anterior ${planWaiting.map((w) => `#${w.order} (al #${w.after})`).join(", ")}` : ""}` +
      `${keyframeRejected.length ? `; no encolados por falta de fotograma aprobado ${keyframeRejected.map((r) => `#${r.shot.order_index + 1}`).join(", ")}` : ""}.`
    : "";
  return {
    status: "ok",
    message: `Encolados ${jobsCreated.length} job(s) para ${targetShots.length} plano(s) de ${input.node_code}. Coste estimado: ~$${totalCost.toFixed(3)}.${batchNote}${planNote}${mergeNote}`,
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

/** De qué plano anterior depende la cadena "continue" de este plano (si la hay), según
 * `buildShotJobData("video", …)`: para enlazar el job de vídeo nuevo al job de vídeo del anterior. */
/** Plan de fotogramas de un plano con su modelo EFECTIVO (ver `planClipFrames` en production.ts). */
function framePlanForShot(shot: Shot, graph: SeriesGraph, caps: Awaited<ReturnType<typeof listAllProviderCapabilities>> | null, hasPreviousShot: boolean): ClipFramePlan {
  const eff = resolveEffectiveProduction(shot, graph.series);
  const modelCaps = resolveVideoModelCaps(caps, eff.provider, eff.model || null);
  return planClipFrames(shot, { modelCaps, provider: eff.provider, model: eff.model, hasPreviousShot, hasReferences: shotHasMentionReferences(shot, graph) });
}

function chainDependsOnShotId(shot: Shot, graph: SeriesGraph, caps: Awaited<ReturnType<typeof listAllProviderCapabilities>> | null): string | null {
  const d = buildShotJobData("video", { shot, graph, caps });
  return (d.payload.depends_on_shot_id as string | null) ?? null;
}
