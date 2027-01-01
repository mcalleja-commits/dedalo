/**
 * Compilador determinista de un PLANO a la petición R2V del modelo elegido: resuelve `@menciones`,
 * construye el prompt final (en inglés, el idioma que esperan los proveedores) y el payload nativo.
 * Nunca hace llamadas de red: solo devuelve un plan (`CompiledShot`) para que otra capa lo envíe.
 * Ver `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` §4-7 y `src/lib/r2v/registry.ts`.
 *
 * Orden de montaje del prompt. `description` es SOLO la descripción de la escena que ve el usuario
 * (encuadre, quién, dónde, qué hace, luz, con `@alias`): ni estilo, ni movimiento de cámara, ni diálogo,
 * ni etiquetas de proveedor; todo eso lo añade este compilador a partir de sus campos:
 * 1) cabecera de identificación (`"${tag} is ${Name}"` por referencia, más `"${Name} speaks using
 * ${audioTag}"` para quien hable con voz REALMENTE adjunta); 2) estilo visual de la serie;
 * 3) movimiento de cámara (`camera_motion`), justo detrás del estilo; 4) en un "continue",
 * estado inicial y pose mantenida; 5) recuento de personajes; 6) `description` con cada `@alias` →
 * `"${Name} from ${tag}"` la primera vez y el nombre solo después; 7) diálogo/voz en off, idioma,
 * turnos y restricción de habla extra; 8) cierre de consistencia y estilo + banda sonora.
 */
import { spokenText } from "@/lib/pronunciation";
import { voiceFxPhrase } from "@/lib/voice-fx";
import type { SeriesGraph, StoryNode, Shot, ShotBeat, DialogueLine, Character } from "@/lib/types";
import { extractMentions } from "@/lib/elements/alias";
import { buildShotActionText, HOLD_POSE_SENTENCE, resolveEffectiveProduction, videoStyleForShot } from "@/lib/production";
import { defaultFirstFrameMode, effectiveFirstFrameMode, getR2VModel, resolveEntryForTransport, transportForModel, providerIdForTransport, type R2VModelEntry, type R2VRefRule, type R2VTransport } from "@/lib/r2v/registry";
import { buildReferenceItems, checkVoiceReferences, splitWarnings, withShotLocation, type ReferencePlanItem, type VoiceCheckResult } from "@/lib/r2v/validator";
import { languagePhraseForCode } from "@/lib/r2v/language";
import { hasFreshReference } from "@/lib/voice-reference";
import type { StartState } from "@/lib/continuity-check";
import {
  PROP_SHEET_APPEARANCE, SHEET_APPEARANCE, characterHeightM, heightsSentence, memoryAxis, memoryCharacterLine, memoryFraming, memoryPropAliases,
  memoryPropLine, memoryPropsOnScreen, memorySetLine, memoryStartText, sceneLightChange, sceneMemoryFor, sceneStateAt,
  sceneStateEndLines, sceneStateStartBlock,
} from "@/lib/scene-memory";
import type { SceneMemory } from "@/lib/types";

export interface CompiledShot {
  prompt: string;
  payload: Record<string, unknown>;
  endpoint: string;
  transport: R2VTransport;
  modelId: string;
  aliasMap: Record<string, string>;
  refs: ReferencePlanItem[];
  /**
   * Avisos DUROS: alias/hoja que el plano necesita y no se pudo anclar, o una voz pedida por
   * referencia (`audio_mode:"references"`) que no se pudo honrar. Quien someta el job debe tratar
   * esto como fallo de envío (`error_code:"blocked"`), NO como generación degradada silenciosa.
   */
  blockers: string[];
  voiceCheck: VoiceCheckResult;
  /** Quién habla en el plano y qué voz se adjunta (o no): fila «Audio» del panel Referencias. */
  voices: VoicePlanItem[];
  /** Turno (s) de cada frase tal como va en el prompt (bloque «Diálogo» del editor). Vacío = sin turnos. */
  line_timings: { line_id: string; start: number; end: number }[];
}

/** Voz de un personaje que habla en el plano, tal como se enviaría (o no) al modelo. */
export interface VoicePlanItem {
  character_id: string;
  name: string;
  /** Etiqueta en el prompt (`<AUDIO_0>`, `[Audio 1]`); `null` si no se adjunta en esta llamada. */
  tag: string | null;
  /** Lo que se mandaría: voice_id del proveedor o URL de la muestra; `null` si falta. */
  value: string | null;
  format: "voice_id" | "url" | null;
  attached: boolean;
  /** Muestra de ElevenLabs del personaje (para escucharla aunque el modelo use voice_id). */
  sample_url: string | null;
  /** Voz de Grok elegida, si la hay (para enseñar su preview). */
  xai_voice_id: string | null;
}

/**
 * URL del audio que se manda como REFERENCIA de voz: el recorte de ≤ 8 s si corresponde a la muestra
 * actual (Seedance limita la suma a ~30 s por plano), o la muestra completa si aún no hay recorte.
 */
export function referenceAudioUrl(c: Character, rule?: { fullSample?: boolean } | null): string | null {
  const v = c.voice;
  // Modelos sin tope de duración (Muse): la muestra entera, más fiel que el recorte (22-12-2026).
  if (rule?.fullSample && v?.sample_url) return v.sample_url;
  return (hasFreshReference(v) ? v!.reference_url : v?.sample_url) ?? null;
}

/** Duración (s) de esa referencia si se conoce (solo la del recorte se guarda). */
function referenceAudioSeconds(c: Character): number | null {
  return hasFreshReference(c.voice) ? (c.voice!.reference_duration_secs ?? null) : null;
}

/** Quien habla (diálogo o narración con personaje), en orden de primera intervención. */
export function shotSpeakers(graph: SeriesGraph, orderedLines: DialogueLine[]): Character[] {
  const ids = Array.from(new Set(orderedLines.filter((l) => l.character_id).map((l) => l.character_id as string)));
  return ids.map((id) => graph.characters.find((c) => c.id === id)).filter((c): c is Character => !!c);
}

/** Plan de voces del plano. Sin `model` (flujo legacy) o sin regla de audio: nada se adjunta. */
export function planVoices(speakers: Character[], model: R2VModelEntry | null, useVoiceRefs: boolean): VoicePlanItem[] {
  const rule = model?.audio ?? null;
  const providerId = model ? providerIdForTransport(transportForModel(model)) : null;
  return speakers.map((s, idx) => {
    const value = rule ? (rule.format === "voice_id" ? s.voice?.voice_ids?.[providerId!] : referenceAudioUrl(s, rule)) ?? null : null;
    const attached = !!(rule && useVoiceRefs && value);
    return {
      character_id: s.id,
      name: s.name,
      tag: attached ? rule!.template.replace("{n}", String(idx + rule!.start)) : null,
      value,
      format: rule?.format === "voice_id" ? "voice_id" : rule ? "url" : null,
      attached,
      sample_url: s.voice?.sample_url ?? null,
      xai_voice_id: s.voice?.voice_ids?.xai ?? null,
    };
  });
}

const SHEET_LAYOUT_SENTENCE = "Do not reproduce the reference sheet layout or its white background.";
const STYLE_KEEP_SENTENCE = "Keep this style in every frame, also in shots without characters; never switch to another look.";
const SINGLE_SHOT_SENTENCE = "One single continuous shot: no cuts, transitions or scene changes.";
const NO_TEXT_SENTENCE = "No on-screen text, titles, subtitles, logos or watermarks.";
// Ojos incluidos: un efecto (destello, aura) sobre un rasgo de identidad lo cambiaba (20-12-2026: el ojo
// verde de Ofión acabó ámbar tras un destello violeta).
// Accesorios: la ficha lleva las gafas subidas y el modelo las subía solas a mitad de clip aunque la
// escena las pusiera sobre los ojos (23-12-2026, clips 1 y 17 del E1 de «Fuera de su tiempo»).
const ACCESSORY_SENTENCE =
  "Removable accessories (goggles, glasses, masks, helmets, hats, hoods) stay exactly where the scene puts them for the whole clip; they only move when the timeline has a hand move them.";
const KEEP_IDENTITY_SENTENCE =
  `Every character keeps the same face, hair, eye colour and outfit from the first to the last frame; glows, flashes and other effects never change them. ${ACCESSORY_SENTENCE}`;
const KEEP_IDENTITY_TRANSFORM_SENTENCE =
  `Every character keeps the same face, hair, eye colour and outfit from the first to the last frame, except for the transformation the scene and the timeline describe, which happens fully as written; glows, flashes and other effects change nothing else. ${ACCESSORY_SENTENCE}`;
const TRANSFORM_REF_NOTE = "only the transformation the scene describes changes them";
// Quien habla en cuadro mueve la boca: «en voz baja» o «con media sonrisa» bastaban para que el modelo
// dijera la frase con los labios cerrados (20-12-2026, primer plano de Ofión).
const VISIBLE_SPEECH_SENTENCE =
  "Whoever speaks on screen visibly opens and moves their mouth with every word, even when whispering or smiling.";
const NO_PEOPLE_SENTENCE = "No people on screen unless the scene describes them.";
// Solo habla: la música la decide `buildSoundtrackClause` al final (antes ponía «No other speech or
// music.» y luego pedía música de fondo, una contradicción que desorienta al modelo).
const NO_EXTRA_SPEECH_SENTENCE = "No other speech.";
const ALREADY_IN_PLACE_SENTENCE = "Everyone there is already in place: nobody walks in, sits down again or appears twice unless the action below says so.";
/** Ritmo de habla para repartir los turnos (el mismo presupuesto que usa el skill: ~2,5 palabras/s). */
const WORDS_PER_SECOND = 2.5;
/**
 * Silencio al final del clip tras la última frase (s). Sin él, una voz algo más lenta que ~2,5 palabras/s
 * acaba en el último fotograma y se corta: E1 de «El arca de los creadores» (24-12-2026), «Procedo a
 * detener» y «…el Arconte VOSS, viene» de Oren se cortaban con el final de sus clips de 8 s.
 */
export const SPEECH_TAIL_S = 1;

/** Qué es el fotograma del plano anterior en las referencias de un corte (y qué NO es). */
export function cutFrameReferenceSentence(tag: string): string {
  return (
    `${tag} is the LAST FRAME OF THE PREVIOUS SHOT, right before a camera cut. Use it ONLY for continuity: the set and where things are, ` +
    "the props and their state, the wardrobe and how it is worn, the light, and who stands where (keep the left-to-right order of the people). " +
    "It is NOT the first frame of this clip and NOT its framing or camera angle: do not copy its composition, and do not bring into this clip anyone from it who is not in this clip's scene."
  );
}
const LIP_SYNC_SENTENCE = "Accurate lip synchronization for the spoken dialogue.";
/** El clip SIEMPRE lleva efectos de sonido al fotograma y el ambiente del lugar; nunca música (va en el
 *  montaje). Sin esto, un plano sin diálogo podía llegar mudo y el golpe del martillo no sonaba (E1). */
const SFX_SENTENCE =
  "Sound effects synchronized with every visible action (impacts, footsteps, cloth, fire, objects) and the natural ambient sound of the place, in perfect sync with the picture.";

/** Best-effort: ¿este `shot_type` sugiere un plano cerrado donde el lip-sync importa? Vacío = permisivo (no bloquea). */
function shotTypeSuggestsCloseUp(shotType: string | null | undefined): boolean {
  const t = (shotType ?? "").trim().toLowerCase();
  if (!t) return true;
  return /close|medium|primer|medio|rostro|cara|face|busto/.test(t);
}

/** Cierra una frase de diálogo: si termina en comillas tras un punto, no añade otro. */
function endLine(text: string): string {
  const t = text.trim();
  return /[.!?…]["»”]?$/.test(t) ? t : `${t}.`;
}

/** Añade un punto final si la frase no termina ya en puntuación. */
function ensureSentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * Sustituye cada `@alias` de la descripción: `"Name from TAG"` la primera vez (dentro de ESTE texto)
 * que aparece un alias con imagen adjunta y el nombre solo después (un `[Image n]` suelto a mitad de
 * frase se confunde con la hoja de referencia; el resto del prompt también nombra). Un alias conocido pero sin imagen
 * (hoja pendiente) se sustituye solo por el nombre, nunca por el texto `@alias` crudo. Un alias
 * desconocido (no está en `refInfo`) se deja tal cual: ya queda señalado aparte como bloqueo.
 */
function substituteDescriptionAliases(description: string, refInfo: Record<string, { tag: string | null; name: string }>): string {
  const seenWithTag = new Set<string>();
  return (description ?? "").replace(/@([a-z][a-z0-9_]*)/gi, (full, aliasRaw: string) => {
    const alias = aliasRaw.toLowerCase();
    const info = refInfo[alias];
    if (!info) return full;
    if (!info.tag) return info.name;
    if (seenWithTag.has(alias)) return info.name;
    seenWithTag.add(alias);
    return `${info.name} from ${info.tag}`;
  });
}

/** `@alias` → nombre en un texto libre (el «así termina» lo escribe el planificador con alias). */
function namesForAliases(text: string, graph: SeriesGraph): string {
  return text.replace(/@([a-z][a-z0-9_]*)/gi, (_full, raw: string) => {
    const a = raw.toLowerCase();
    const hit =
      graph.characters.find((c) => c.alias?.toLowerCase() === a) ??
      graph.locations.find((l) => l.alias?.toLowerCase() === a) ??
      graph.props.find((p) => p.alias?.toLowerCase() === a);
    return hit ? hit.name : raw;
  });
}

/** «A», «A and B», «A, B and C». */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Personajes en cuadro (sin narradores): los que la descripción nombra con @alias. Un personaje fijado en
 * el plano (`character_ids`) que la descripción no nombra NO cuenta: ni se adjunta su ficha ni entra en el
 * recuento (el compilador avisa), para que el prompt no hable de quien no sale.
 */
function onScreenCharacters(graph: SeriesGraph, _shot: Shot, refs: ReferencePlanItem[]): Character[] {
  const out: Character[] = [];
  const add = (c: Character | undefined) => {
    if (c && c.kind !== "narrator" && !out.some((x) => x.id === c.id)) out.push(c);
  };
  for (const r of refs) if (r.kind === "character") add(graph.characters.find((c) => (r.alias && c.alias?.toLowerCase() === r.alias) || c.name === r.label));
  return out;
}

// «Besides…»: con solo «exactly 2» el revisor (y el modelo) leía que sobraban los figurantes que la
// escena pide (siete reyes, dos ejércitos): el recuento es de los personajes con ficha (20-12-2026).
// Manos sueltas: en el clip 9 del E1 de «Fuera de su tiempo» una mano en la palanca, en primer término,
// parecía de alguien sentado detrás del piloto (cabina de una plaza; 23-12-2026).
const EXTRAS_SENTENCE =
  "Besides them, only the extras the scene describes may appear, if any. Every visible hand or arm belongs to someone in shot and is clearly attached to their body; no stray hands or limbs.";

function headcountSentence(chars: Character[]): string {
  if (chars.length === 1) return `${chars[0].name} appears only once: never show the same person twice. ${EXTRAS_SENTENCE}`;
  return `The main characters in this shot are exactly ${chars.length}: ${listNames(chars.map((c) => c.name))}. Each of them appears only once: never show the same person twice. ${EXTRAS_SENTENCE}`;
}

/**
 * ¿El clip transforma a alguien a propósito (petrificación, vestuario que cambia, un rostro que se forma)?
 * Entonces la regla de identidad no puede pedir la misma cara y ropa de principio a fin: el modelo frenaba
 * o dejaba a medias la transformación para cumplirla (20-12-2026, hallazgo repetido del revisor).
 */
const TRANSFORM_WORDS =
  /\b(se (?:transforma|transforman|convierte|convierten|vuelve|vuelven|petrifica|petrifican|endurece|endurecen|deshace|deshacen|disuelve|disuelven|recompone|recomponen)|transformaci[oó]n|petrific\w*|convierte en|cambia de forma|toma(?:ndo)? los rasgos|adopta(?:ndo)? los rasgos|turns? into|transforms?)\b/i;

function shotTransforms(shot: Shot): boolean {
  if ((shot.wardrobe_looks ?? []).some((w) => w.looks.length > 1)) return true;
  const text = [shot.description, shot.last_frame_context, ...(shot.timeline ?? []).map((b) => b.action)].filter(Boolean).join(" ");
  return TRANSFORM_WORDS.test(text);
}

/**
 * Turno de cada línea (s): reparte el clip a ~2,5 palabras/s con una pausa corta entre réplicas, y si
 * no cabe lo comprime a la duración del clip. Solo se usa con 2 o más líneas.
 */
export function lineTimings(lines: Pick<DialogueLine, "text">[], durationSeconds: number): { start: number; end: number }[] {
  const lead = 0.3;
  const gap = 0.3;
  const spans = lines.map((l) => Math.max(1, l.text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND));
  const total = spans.reduce((a, b) => a + b, 0) + gap * (lines.length - 1);
  const room = Math.max(1, (durationSeconds || total + lead) - lead);
  const k = total > room ? room / total : 1;
  const round = (x: number) => Math.round(x * 10) / 10;
  let t = lead;
  return spans.map((span) => {
    const start = round(t);
    const end = round(t + span * k);
    t += (span + gap) * k;
    return { start, end };
  });
}

/**
 * Frase de una línea de guion hablado: narración en off, o diálogo atado a la cara (etiqueta de su
 * referencia) y a la voz (etiqueta de audio) de quien habla, con su turno si hay varias réplicas.
 */
function lineSentence(
  line: DialogueLine,
  graph: SeriesGraph,
  ctx?: { imageTag: Map<string, string>; voiceTag: Map<string, string>; timing: { start: number; end: number } | null },
): string {
  const character = line.character_id ? graph.characters.find((c) => c.id === line.character_id) ?? null : null;
  const isNarration = line.kind === "narration" || character?.kind === "narrator";
  const when = ctx?.timing ? `From ${ctx.timing.start} s to ${ctx.timing.end} s, ` : "";
  if (isNarration) {
    const voice = character && ctx?.voiceTag.get(character.id) ? ` with the voice of ${ctx.voiceTag.get(character.id)}` : "";
    return `${when}narration (voice-over${voice}${voiceFxPhrase(line.voice_fx)}): "${line.text}"`;
  }
  const speaker = character?.name ?? line.speaker ?? "Someone";
  const face = character && ctx?.imageTag.get(character.id) ? ` (the person from ${ctx.imageTag.get(character.id)})` : "";
  const voice = character && ctx?.voiceTag.get(character.id) ? `, with the voice of ${ctx.voiceTag.get(character.id)},` : "";
  return `${when}${speaker}${face}${voice} says${voiceFxPhrase(line.voice_fx)}: "${line.text}"`;
}

/**
 * Turnos y silencio: en qué orden hablan, que cada frase la dice solo su hablante, y que quien no habla
 * tiene la boca cerrada (evita dos bocas moviéndose para una sola voz, o réplicas cruzadas).
 */
function turnTakingSentences(lines: DialogueLine[], graph: SeriesGraph, onScreen: Character[]): string[] {
  const out: string[] = [];
  const dialogue = lines.filter((l) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind !== "narration" && c?.kind !== "narrator";
  });
  const speakerIds = Array.from(new Set(dialogue.map((l) => l.character_id).filter((x): x is string => !!x)));
  const speakerNames = speakerIds.map((id) => graph.characters.find((c) => c.id === id)?.name).filter((n): n is string => !!n);
  if (dialogue.length >= 2 && speakerNames.length >= 2) {
    const order = dialogue.map((l) => graph.characters.find((c) => c.id === l.character_id)?.name ?? l.speaker ?? "Someone");
    out.push(
      `Only one person speaks at a time, in this order: ${order.join(", then ")}. Each line is spoken only by its own speaker, with their own voice; whoever is not speaking keeps their mouth closed and listens.`,
    );
  } else if (speakerNames.length === 1 && onScreen.length > 1) {
    out.push(`Only ${speakerNames[0]} speaks in this clip.`);
  }
  const silent = onScreen.filter((c) => !speakerIds.includes(c.id)).map((c) => c.name);
  if (silent.length > 0 && dialogue.length > 0) {
    out.push(`${listNames(silent)} ${silent.length === 1 ? "does" : "do"} not speak at any point and ${silent.length === 1 ? "keeps their mouth" : "keep their mouths"} closed.`);
  }
  if (lines.length > dialogue.length) out.push("The narration is a voice-over: nobody on screen speaks it or moves their lips to it.");
  return out;
}

/** Descripción textual de la voz de un personaje (ficha estructurada, o el campo legado). */
function voiceDescriptionFor(character: Character): string | null {
  return character.voice?.description || character.voice_description || null;
}

/**
 * Compila UN plano para el modelo `modelId`. Si el modelo no tiene reglas R2V registradas
 * (`getR2VModel` → `null`, o sin regla de imagen), NO es un error: se mantiene el flujo de siempre
 * (un fotograma inicial / texto, sin referencias múltiples), devolviendo `refs: []` y
 * `transport: "legacy"` para que quien someta el job sepa que debe usar el camino habitual
 * (`buildShotJobData` de `production.ts`), no este compilador.
 *
 * CONTRATO DE USO (para quien integre esto en el motor de jobs): función pura (sin red, sin escritura
 * en repo), llamada en dos momentos: (a) PREVIEW — panel "Referencias" de `ShotEditor` y `dry_run` de
 * la tool de generación, nunca cobra ni persiste; (b) ENVÍO REAL — en el paso `submit` del motor de
 * jobs, justo antes de enviar el job YA EN COLA (no al encolarlo), con los datos más recientes en ese
 * instante (así un "continue" recoge el fotograma final real del anterior, y una hoja/voz añadida
 * mientras esperaba en cola también se tiene en cuenta). Ese resultado de envío se congela en
 * `Job.request_debug` y NUNCA se recalcula al sondear/recuperar; una regeneración manual crea SIEMPRE
 * un job nuevo y vuelve a llamar a `compileShot` desde cero. Si `blockers` no está vacío (o
 * `voiceCheck.ok` es `false` bajo `audio_mode:"references"`), el envío debe tratarse como fallido con
 * `error_code:"blocked"`, no como generación degradada silenciosa.
 */
export function compileShot(opts: {
  graph: SeriesGraph;
  node: StoryNode;
  shot: Shot;
  lines: DialogueLine[];
  modelId: string;
  previousShotLastFrameUrl?: string | null;
  /**
   * Modo Start & end frame: el clip va de una imagen inicial a una final (las pone quien envía, no el
   * compilador, como `image` + `last_frame`). Solo viajan los dos fotogramas y las voces de referencia:
   * ninguna imagen de referencia (fichas, localización, objetos). El inicio no es el encadenado y no se
   * pide «mantener la pose» del plano anterior.
   */
  firstLast?: boolean;
  /**
   * Estado con el que empieza un plano "continue" (ver `startStateFor` en `continuity-check.ts`): lo
   * observado en el último fotograma real del anterior o su «así termina» previsto. Va al principio del
   * prompt para que el modelo no vuelva a «traer» a quien ya está en cuadro (personaje duplicado).
   */
  startState?: StartState | null;
  /**
   * Corte dentro de la misma escena con el último fotograma REAL del plano anterior como referencia de
   * continuidad (no como primer fotograma): decorado, objetos, vestuario y quién está a qué lado. `observed`
   * es lo que el verificador vio en él. Ver `cutContinuityFrame` en continuity-check.ts (prueba A/B, 24-12-2026).
   */
  cutFrame?: { url: string; observed?: string | null } | null;
}): CompiledShot {
  const { graph, shot, modelId, previousShotLastFrameUrl, startState } = opts;
  // Pronunciación de la serie (Callahan → Cálajan): el modelo dice la frase como se pronuncia.
  const lines = opts.lines.map((l) => ({ ...l, text: spokenText(l.text, graph.series.pronunciations) }));
  const firstLast = opts.firstLast === true;
  const requestedModel = getR2VModel(modelId);
  // narration_mode "montage" (por defecto): la voz en off se queda FUERA del clip entero — ni frase en el
  // prompt ni voz del narrador adjunta como referencia de audio («Narrador speaks using [Audio 1]»): la
  // pone el montaje en su pista. Solo con "clip" explícito va dentro (modo antiguo).
  const narrationInClip = graph.series.production_settings?.narration_mode === "clip";
  const isNarrationLine = (l: DialogueLine) =>
    l.kind === "narration" || (l.character_id ? graph.characters.find((x) => x.id === l.character_id)?.kind === "narrator" : false);
  const orderedLines = lines
    .slice()
    .sort((a, b) => a.order_index - b.order_index)
    .filter((l) => narrationInClip || !isNarrationLine(l));

  if (!requestedModel || !requestedModel.image) {
    const legacySpeakers = shotSpeakers(graph, orderedLines);
    return {
      prompt: buildShotActionText(shot),
      payload: { prompt: buildShotActionText(shot), duration_seconds: shot.duration_seconds },
      endpoint: "",
      transport: "legacy",
      modelId,
      aliasMap: {},
      refs: [],
      blockers: [], // fallback documentado, nunca un bloqueo.
      voiceCheck: checkVoiceReferences({ modelId, speakers: legacySpeakers }),
      voices: planVoices(legacySpeakers, null, false),
      line_timings: [],
    };
  }

  // Entrada REAL a usar (puede ser el hermano wiro_direct/vulcano_wiro si la variable de entorno
  // DEDALO_R2V_TRANSPORT pide el otro transporte): así `endpoint`/`transport`/límites quedan
  // siempre coherentes entre sí (ver `resolveEntryForTransport`).
  const resolved = resolveEntryForTransport(requestedModel);
  const model = resolved.image ? resolved : requestedModel;
  const imageRule = model.image ?? requestedModel.image; // requestedModel.image ya se comprobó arriba.

  const hasFirstFrame = !firstLast && !!(defaultFirstFrameMode(model) === "image_tagged" && (shot.transition ?? "continue") === "continue" && previousShotLastFrameUrl);
  const tagStart = hasFirstFrame ? imageRule.start + 1 : imageRule.start;

  // Solo hay imagen de referencia de lo que la DESCRIPCIÓN nombra con @alias (decisión del 20-12-2026):
  // ni los personajes fijados en el plano sin nombrar, ni los de la escena, ni los del texto de las frases.
  // Excepción: la localización y los objetos fijados en el plano (ver `withShotLocation`).
  // Escena montada: también lo que nombran sus planos (`timeline[].shot`/`action`), porque alguien u algo
  // puede salir solo en uno de ellos (el detalle del guante, la reacción de un tercero).
  const mentionText =
    shot.clip_kind === "scene"
      ? [shot.description ?? "", ...(shot.timeline ?? []).flatMap((b) => [b.shot ?? "", b.action])].join("\n")
      : (shot.description ?? "");
  // Memoria de la escena (plano a plano): viajan TODOS los personajes en cuadro (los fija el plano, igual que
  // en su fotograma de partida) y los objetos que llevan según la memoria, aunque la descripción no los nombre.
  const memory = firstLast ? null : sceneMemoryFor(graph, shot);
  const baseMentions = extractMentions(mentionText);
  if (memory) {
    const has = (a: string) => baseMentions.some((m) => m.toLowerCase() === a);
    for (const id of shot.character_ids ?? []) {
      const c = graph.characters.find((x) => x.id === id);
      const a = c && c.kind !== "narrator" ? c.alias?.toLowerCase() : null;
      if (a && !has(a)) baseMentions.push(a);
    }
    for (const a of memoryPropAliases(graph, memory, shot)) if (!has(a)) baseMentions.push(a);
    // El decorado viaja siempre (el plató de la escena o la hoja de su localización), aunque no se nombre.
    const locId = shot.location_id ?? opts.node.location_id ?? null;
    const locAlias = locId ? graph.locations.find((l) => l.id === locId)?.alias?.toLowerCase() : null;
    if (locAlias && !has(locAlias)) {
      const firstProp = baseMentions.findIndex((m) => graph.props.some((p) => p.alias?.toLowerCase() === m.toLowerCase()));
      baseMentions.splice(firstProp >= 0 ? firstProp : baseMentions.length, 0, locAlias);
    }
  }
  const mentions = withShotLocation(graph, shot, baseMentions);
  const built = buildReferenceItems(graph, shot, mentions, imageRule, tagStart);
  // El plató simplificado de la escena sustituye a la hoja de la localización (misma etiqueta, otra imagen).
  if (memory?.set_image_url) {
    const loc = built.items.find((r) => r.kind === "location" && r.url);
    if (loc) loc.url = memory.set_image_url;
  }
  // Start & end frame: solo los dos fotogramas (`image` + `last_frame`) y las voces; ninguna imagen de
  // referencia (fichas, localización, objetos). Los @alias quedan como nombres en el prompt y la falta de
  // una ficha no bloquea: el aspecto lo fijan los dos fotogramas.
  const refs: ReferencePlanItem[] = firstLast ? built.items.map((r) => ({ ...r, tag: null, url: null })) : built.items;
  const refBlockers = firstLast ? [] : splitWarnings(built.warnings).blockers;

  const aliasMap: Record<string, string> = {};
  for (const r of refs) if (r.alias && r.tag && r.phase !== "after") aliasMap[r.alias] = r.tag;

  // Fotograma del plano anterior (corte en la misma escena): última imagen, con su etiqueta.
  let cutFrame: { url: string; tag: string; observed: string | null } | null = null;
  if (!firstLast && !memory && opts.cutFrame?.url && (shot.transition ?? "continue") !== "continue") {
    const used = refs.filter((r) => r.tag && r.url).length;
    // Si no cabe (el modelo ya va lleno de imágenes), el corte va sin el fotograma del anterior.
    if (!imageRule.max || used + 1 <= imageRule.max) {
      cutFrame = { url: opts.cutFrame.url, tag: imageRule.template.replace("{n}", String(tagStart + used)), observed: opts.cutFrame.observed?.trim() || null };
    }
  }

  // Quien habla en el plano, en orden de primera intervención: diálogo Y narración con personaje
  // asignado (el narrador es un personaje con su propia voz). El orden fija la etiqueta de audio
  // (<AUDIO_0>, [Audio 1]…) y debe coincidir con el orden del array del payload.
  const speakers = shotSpeakers(graph, orderedLines);
  const voiceCheck = checkVoiceReferences({ modelId, speakers });
  const audioMax = model.audio?.max ?? 0;
  // Siempre por referencia salvo un "model" explícito (27-12-2026): un plano sin modo usa la voz del personaje.
  const wantsVoiceRefs = shot.audio_mode !== "model";
  const tooManyVoices = wantsVoiceRefs && !!model.audio && speakers.length > audioMax;
  const useVoiceRefs = wantsVoiceRefs && voiceCheck.ok && !!model.audio && !tooManyVoices;

  // La voz "por referencia" es una petición EXPLÍCITA del director: si no se puede honrar, no basta
  // con caer a describirla en texto (eso ya lo hace `buildPrompt`) — además es un bloqueo, porque el
  // resultado no sería lo que se pidió.
  const blockers: string[] = refBlockers.map((w) => w.message);
  if (wantsVoiceRefs && !voiceCheck.ok) {
    blockers.push(
      voiceCheck.issues.length > 0
        ? `Se pidió voz por referencia para este plano pero falta para: ${voiceCheck.issues.map((i) => i.character_name).join(", ")}.`
        : "Se pidió voz por referencia para este plano pero este modelo no admite voces de referencia: elige «Voz del modelo» u otro modelo.",
    );
  }
  // Una NARRACIÓN sin personaje no tiene voz que adjuntar: el modelo se inventa una distinta en cada
  // clip. El narrador es un personaje con su voz (decisión del proyecto). Un DIÁLOGO sin ficha es un
  // personaje puntual (sale en un solo plano, decisión del 23-12-2026): habla con la voz que ponga el
  // modelo, que no tiene que coincidir con ningún otro clip; no bloquea.
  const voiceless = orderedLines.filter((l) => !l.character_id && l.kind === "narration");
  const voicelessMsg =
    `${voiceless.length === 1 ? "Una frase no tiene" : `${voiceless.length} frases no tienen`} personaje que la diga ` +
    `(«${voiceless[0]?.text.slice(0, 40) ?? ""}…»): sin voz de referencia, el modelo se inventa la voz y cambia de un clip a otro. ` +
    "Crea el narrador como personaje con su voz y asígnale la frase.";
  if (voiceless.length > 0 && wantsVoiceRefs) blockers.push(voicelessMsg);
  // Suma de duraciones de las referencias de audio (Seedance: ~30 s). Solo se conoce la de los recortes;
  // si falta alguna, no se bloquea (el envío lo rellena antes con ensureVoiceReference).
  const maxTotal = model.audio?.maxTotalSeconds;
  if (useVoiceRefs && maxTotal && model.audio?.format !== "voice_id") {
    const secs = speakers.map(referenceAudioSeconds);
    const total = secs.reduce<number>((a, b) => a + (b ?? 0), 0);
    if (secs.every((x) => x != null) && total > maxTotal) {
      blockers.push(
        `Las voces de referencia suman ${total.toFixed(1)} s y este modelo admite como mucho ${maxTotal} s en total ` +
          `(${speakers.map((sp, k) => `${sp.name} ${secs[k]!.toFixed(1)} s`).join(", ")}): divide el plano o usa otro modelo.`,
      );
    }
  }
  if (tooManyVoices) {
    blockers.push(
      `Este modelo admite ${audioMax} voz(ces) de referencia por plano y aquí hablan ${speakers.length} ` +
        `(${speakers.map((s) => s.name).join(", ")}): divide el plano o usa otro modelo.`,
    );
  }

  const builder = clipKindFor(shot) === "scene" ? buildScenePrompt : memory ? buildCompactPrompt : promptStyleFor(graph.series) === "compact" ? buildCompactPrompt : buildPrompt;
  const { prompt, timings } = builder({
    graph, shot, lines: orderedLines, refs, speakers, useVoiceRefs, audioRule: model.audio, firstLast,
    hasInputFrame: !!previousShotLastFrameUrl, startState: firstLast ? null : (startState ?? null), cutFrame,
    frameTaggedBySubmit: frameTaggedBySubmit(model, !!previousShotLastFrameUrl && !hasFirstFrame, refs.filter((r) => r.tag && r.url).length),
    memory,
  });
  // Ratio y resolución EFECTIVOS (plano → ajustes de producción → serie), como el job y el coste. Sin
  // esto, un plano sin ratio propio cogía el primero de la lista del modelo: en Grok, «1:1» (vídeo
  // cuadrado en una serie 9:16; visto el 15-12-2026 con «Guardianes del Santuario»).
  const effective = resolveEffectiveProduction(shot, graph.series);
  const payloadShot = { ...shot, resolution: effective.resolution, aspect_ratio: effective.aspect_ratio };
  const payload = buildPayload({ model, shot: payloadShot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl: hasFirstFrame ? previousShotLastFrameUrl ?? null : null, extraImageUrl: cutFrame?.url ?? null });

  return {
    prompt,
    payload,
    endpoint: model.endpoint,
    transport: transportForModel(model),
    modelId,
    aliasMap,
    refs,
    blockers,
    voiceCheck,
    voices: planVoices(speakers, model, useVoiceRefs),
    line_timings: timings,
  };
}

/** Para qué sirve cada referencia de imagen: qué debe conservar el modelo y qué puede cambiar. */
function referenceRole(r: ReferencePlanItem): string {
  if (r.kind === "character")
    return "keep the face, hair, body proportions and outfit exactly; pose, expression and the position of removable accessories (goggles, masks, helmets, hats) follow the scene, not this sheet";
  if (r.kind === "location")
    return "keep its architecture, layout and landmarks exactly; use it as the identity of the place, not as the composition of the shot, and take the time of day and light from the scene, not from this image";
  return "keep its shape, colours and materials exactly";
}

/** Segundos con un decimal como mucho («2», «2.5»). */
function secs(x: number): string {
  return String(Math.round(x * 10) / 10);
}

/** Posición de la primera mención de un personaje (por @alias o por nombre) en un texto; -1 si no sale. */
function mentionAt(text: string, c: Character): number {
  const t = text.toLowerCase();
  const hits = [c.alias ? t.indexOf(`@${c.alias.toLowerCase()}`) : -1, t.indexOf(c.name.toLowerCase())].filter((i) => i >= 0);
  return hits.length ? Math.min(...hits) : -1;
}

/** Preposición justo antes de una mención: ese personaje es complemento («junto a @elian», «hacia @voss»), no quien habla. */
const OBJECT_BEFORE = /\b(a|al|de|del|con|hacia|para|ante|sobre|contra|tras|entre|por|to|at|with|of|toward|towards|from|behind)\s*$/i;

/** Última mención de un personaje como SUJETO (no tras una preposición) en un texto; -1 si no la hay. */
function lastMentionAt(text: string, c: Character): number {
  const t = text.toLowerCase();
  let best = -1;
  for (const needle of [c.alias ? `@${c.alias.toLowerCase()}` : null, c.name.toLowerCase()]) {
    if (!needle) continue;
    for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + 1)) {
      if (i > best && !OBJECT_BEFORE.test(t.slice(Math.max(0, i - 12), i))) best = i;
    }
  }
  return best;
}

/** Verbos de habla: el tramo en que el planificador escribe que alguien «dice», «grita»… */
// Ampliado el 20-12-2026: «pronuncia el juramento», «recita», «lanza su grito» no se reconocían y la frase
// caía al principio del clip, en un tramo de silencio (el revisor lo marcaba en casi todos los clips).
// Sin palabras que también son acción o cosa («llama», «ruge», «repite», «sentencia»).
const SPEECH_VERB =
  /\b(dice|dicen|diciendo|habla|hablan|hablando|grita|gritan|gritando|grito|responde|contesta|pregunta|exclama|susurra|susurrando|murmura|murmurando|musita|replica|anuncia|narra|pronuncia|pronunciando|recita|recitando|lee|leyendo|explica|explicando|avisa|saluda|jura|declara|proclama|suplica|ruega|reza|insiste|advierte|amenaza|confiesa|interrumpe|balbucea|canta|dicta|dictan|dictando|dictamina|ordena|ordenando|afirma|informa|comunica|espeta|añade|concluye|says|speaks|shouts|replies|answers|asks|whispers|calls|recites|states|declares|announces|tells|orders)\b/i;

/**
 * Tramo marcado como silencio: ahí no va ninguna frase (E1 clip 10, 28-12-2026: «Silencio: las ranuras de
 * @voss laten» se llevaba «Identidad confirmada…» y el plano siguiente, «dicta su veredicto», salía sin texto).
 */
const SILENT_BEAT = /\b(silencio|en silencio|sin hablar|sin decir nada|calla|callado|callada|silence|silent|without a word)\b/i;

const SOFT_VOICE = /(voz baja|entre dientes|susurr|media sonrisa|murmur|musit)/i;
const MOVES_MOUTH = /(mueve|moviendo|abre|abriendo)[^.;]{0,25}(labios|boca)/i;

/** Tramo de habla en voz baja sin boca que se mueve → «…, y quien habla mueve los labios». */
export function withVisibleSpeech(action: string): string {
  if (!SPEECH_VERB.test(action) || !SOFT_VOICE.test(action) || MOVES_MOUTH.test(action)) return action;
  return `${action.trim().replace(/[.;]+$/, "")}, y quien habla lo hace moviendo los labios`;
}

/**
 * Cuánto encaja un tramo con la frase de un personaje: 3 = es quien habla en él; 2 = es quien
 * hace la acción (el primer personaje que nombra el tramo); 1 = solo lo nombra; 0 = no lo nombra.
 */
function beatScore(action: string, c: Character | null | undefined, cast: Character[]): number {
  if (!c) return 0;
  const at = mentionAt(action, c);
  if (at < 0) return 0;
  const verb = action.search(SPEECH_VERB);
  if (verb >= 0) {
    // Quien habla es el personaje nombrado más cerca ANTES del verbo («@a se ríe y @b le contesta» → b).
    let speaker: Character | null = null;
    let pos = -1;
    // La ÚLTIMA mención de cada uno antes del verbo («@oren agarra a @elian; … @oren dice» → Oren; 28-12-2026).
    const before = action.slice(0, verb);
    for (const x of cast) {
      const i = lastMentionAt(before, x);
      if (i > pos) [speaker, pos] = [x, i];
    }
    if (speaker?.id === c.id) return 3;
  }
  const first = Math.min(...cast.map((x) => mentionAt(action, x)).filter((i) => i >= 0));
  return at === first ? 2 : 1;
}

/**
 * Turno (s) de cada frase. Si las frases tienen plano asignado (`beat_index`, lo normal desde el
 * 28-12-2026), cada una empieza en el suyo. Las antiguas sin plano: la frase de un personaje empieza en el tramo (desde el
 * de la frase anterior) que mejor encaja con ella (ver `beatScore`: el que dice que habla, si no el
 * que protagoniza, si no el que lo nombra), para que lo que se dice caiga cuando el planificador lo
 * puso; sin tramo que lo nombre, sigue a la anterior. Sin línea de tiempo, el reparto de siempre
 * (`lineTimings`), y solo con 2 o más frases. null = sin turnos.
 */
export function alignLineTimings(
  lines: DialogueLine[],
  beats: ShotBeat[] | null | undefined,
  durationSeconds: number,
  graph: SeriesGraph,
): { start: number; end: number }[] | null {
  if (lines.length === 0) return null;
  const base = lineTimings(lines, durationSeconds);
  if (!beats?.length) return lines.length >= 2 ? base : null;
  const duration = durationSeconds || base[base.length - 1].end;
  const round = (x: number) => Math.round(x * 10) / 10;
  let cursor = base[0].start;
  // Plano ASIGNADO por el planificador (28-12-2026, decisión del usuario: «hay que poner el diálogo en la
  // escena con lo que va a decir… no hagamos un mapeo de palabras»): cada frase empieza en SU plano.
  if (lines.some((l) => typeof l.beat_index === "number")) {
    return lines.map((l, k) => {
      const span = Math.max(0.8, base[k].end - base[k].start);
      const j = typeof l.beat_index === "number" ? Math.min(Math.max(0, l.beat_index), beats.length - 1) : null;
      let start = j !== null ? Math.max(cursor, beats[j].from + 0.2) : cursor;
      const limit = duration - SPEECH_TAIL_S >= cursor + span ? duration - SPEECH_TAIL_S : duration;
      start = Math.min(start, Math.max(cursor, limit - span));
      const end = Math.min(duration, start + span);
      cursor = end + 0.3;
      return { start: round(start), end: round(end) };
    });
  }
  // Frases antiguas sin plano asignado: se deduce del texto de cada plano (aproximado; el compilador lo avisa).
  let beatIdx = 0;
  const used = new Set<number>();
  return lines.map((l, k) => {
    const span = Math.max(0.8, base[k].end - base[k].start);
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    let best = -1;
    let bestScore = 0;
    for (let j = beatIdx; j < beats.length; j++) {
      // Un tramo que ya tiene frase cede ante uno posterior donde ese personaje vuelve a hablar (E1 clip 5:
      // la segunda frase de Oren se quedaba en el plano de la primera aunque el plano 4 dice «dice su orden»).
      const raw = SILENT_BEAT.test(beats[j].action) ? 0 : beatScore(beats[j].action, c, graph.characters);
      // A igualdad, el plano que ENCUADRA a quien habla («Close-up of @voss») gana al general de la puerta
      // (E1 clip 8, 28-12-2026: la frase de VOSS caía en el plano 1, mientras entraba, y no en su primer plano).
      const framed = raw > 0 && raw < 3 && c && beats[j].shot && mentionAt(beats[j].shot!, c) >= 0 ? 0.25 : 0;
      const score = (used.has(j) ? raw - 0.5 : raw) + framed;
      if (score > bestScore) {
        best = j;
        bestScore = score;
        if (score === 3) break;
      }
    }
    let start = cursor;
    if (best >= 0) {
      start = Math.max(cursor, beats[best].from + 0.2);
      beatIdx = best;
      used.add(best);
    }
    // Sin pasar del final menos el silencio de cola (si cabe; si no, hasta el final y lo avisa el compilador).
    const limit = duration - SPEECH_TAIL_S >= cursor + span ? duration - SPEECH_TAIL_S : duration;
    start = Math.min(start, Math.max(cursor, limit - span));
    const end = Math.min(duration, start + span);
    cursor = end + 0.3;
    return { start: round(start), end: round(end) };
  });
}

/**
 * Formato del prompt (v5, 26-12-2026: «hagámoslo como Buzzy»): "compact" (por defecto) = prompt corto de
 * ~150-250 palabras; "sections" = el de secciones REFERENCES…CONSTRAINTS de antes (más largo). Con prompts
 * largos (~2.400 palabras reales, prueba del 26-12) Muse se inventaba el decorado; con ~210 acertaba.
 */
export function promptStyleFor(series: Pick<SeriesGraph["series"], "production_settings">): "compact" | "sections" {
  return series.production_settings?.prompt_style === "sections" ? "sections" : "compact";
}

/**
 * Transformación con dos hojas (29-12-2026): la de partida y la del final, cada una con su momento. Sin la
 * de partida Muse inventaba la ropa de antes y, mientras se encajaba la armadura, el cuerpo desaparecía.
 */
function withPhase(line: string, r: ReferencePlanItem): string {
  if (r.phase === "before") return line.replace(/^(\S+ is [^:]+):/, "$1 at the START of the clip, before the transformation:");
  if (r.phase === "after") return line.replace(/^(\S+ is [^:]+):/, "$1 at the END of the clip, after the transformation:");
  return line;
}

/** Una frase por personaje que se transforma: de qué hoja a qué hoja, con el cuerpo siempre entero y visible. */
export function transformationLines(refs: ReferencePlanItem[], graph: SeriesGraph): string[] {
  const out: string[] = [];
  for (const before of refs.filter((r) => r.phase === "before" && r.tag)) {
    const after = refs.find((r) => r.phase === "after" && r.alias === before.alias && r.tag);
    if (!after) continue;
    const name = graph.characters.find((c) => c.alias?.toLowerCase() === before.alias)?.name ?? before.label;
    out.push(
      `${name} transforms on screen from ${before.tag} to ${after.tag}: the new pieces appear and lock one by one onto ${name}'s visible body, over the starting outfit; ` +
        `the face, hair and whole body stay solid and fully visible the whole time (glow or flames around them, never instead of them), and the clip ends exactly as ${after.tag}.`,
    );
  }
  return out;
}

/** Instrucción de uso de cada referencia, clara y corta (como Buzzy: una línea por imagen). */
function compactReferenceLine(r: ReferencePlanItem, transforms: boolean): string {
  // La hoja es sagrada (29-12-2026): el aspecto sale de la imagen, el texto nunca lo describe.
  if (r.kind === "character") return withPhase(`${r.tag} is ${r.label}: ${SHEET_APPEARANCE}${transforms && !r.phase ? " (only the transformation in the action changes it)" : ""}.`, r);
  if (r.kind === "location") return `${r.tag} is ${r.label}: the same place, layout and materials; the camera sees only the part this shot needs.`;
  return `${r.tag} is ${r.label}: ${PROP_SHEET_APPEARANCE}.`;
}

/**
 * Disposición fija del decorado (27-12-2026): una frase de la localización («puerta metálica en la pared
 * opuesta a la ventana redonda…») que va pegada a su referencia. Sin ella el modelo coloca la puerta, la
 * mesa o el asiento donde le parece en cada plano (E1, clip 5: puerta junto a la ventana).
 */
function withLocationLayout(line: string, r: ReferencePlanItem, graph: SeriesGraph): string {
  if (r.kind !== "location" || !r.alias) return line;
  const layout = graph.locations.find((l) => l.alias === r.alias)?.layout?.trim();
  return layout ? `${line} Fixed layout: ${ensureSentence(layout)}` : line;
}

/** Altura en metros de la ficha: vive en `scene-memory.ts` (la usa también el fotograma de la memoria). */
export { characterHeightM };

/**
 * Línea de escala (27-12-2026, E1 clip 9: Oren, de 2,1 m, salía como un enano junto a VOSS): las alturas de
 * quienes salen, de más alto a más bajo. La hoja sobre fondo blanco no da escala y «same build» tampoco.
 * Solo con dos o más personajes con altura conocida.
 */
function heightsLine(onScreen: Character[]): { line: string | null; missing: string[] } {
  const known = onScreen.map((c) => ({ c, h: characterHeightM(c) }));
  const withH = known.filter((x): x is { c: Character; h: number } => x.h != null).sort((a, b) => b.h - a.h);
  const missing = known.filter((x) => x.h == null).map((x) => x.c.name);
  if (withH.length < 2) return { line: null, missing: withH.length ? missing : [] };
  const fmt = (h: number) => (h < 1 ? `${Math.round(h * 100)} cm` : `${h.toFixed(h * 10 === Math.round(h * 10) ? 1 : 2)} m`);
  return { line: `Heights: ${withH.map((x) => `${x.c.name} ${fmt(x.h)}`).join(", ")}; keep these proportions in every shot.`, missing };
}

/** Qué NO usar de las hojas, una vez para todas (Buzzy: «no uses el fondo blanco ni la hoja»). */
const COMPACT_SHEET_RULE =
  "From each reference use only the person, place or object: never its white background, several views, grid or labels. Pose, expression and light come from this shot.";

/** La voz descrita en ≤ ~25 palabras: las primeras frases enteras que quepan (edad, registro, timbre). */
function shortVoice(d: string): string {
  const sentences = d.replace(/\s+/g, " ").trim().split(/(?<=[.;])\s/);
  let out = "";
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (out && next.split(" ").length > 25) break;
    out = next;
  }
  return out.replace(/[.;]\s*$/, "");
}

/** Primera frase del medio del estilo (sin la paleta, la luz ni los detalles): una línea, como Buzzy. */
function compactStyleLine(series: SeriesGraph["series"], hasCharacters: boolean): string | null {
  const medium = series.visual_style_spec?.medium?.trim();
  if (medium) return ensureSentence(medium.replace(/\.+$/, ""));
  const style = videoStyleForShot(series, { hasCharacters });
  if (!style) return series.genre?.trim() ? ensureSentence(series.genre.trim()) : null;
  const first = style.look.split(/(?<=\.)\s/)[0] ?? style.look;
  return ensureSentence(first);
}

function memoryPropShortLine(tag: string | null, owner: string, name: string, description: string | null): string {
  const head = tag ? `${tag} is ${owner}'s ${name}` : `${owner}'s ${name}`;
  // Con hoja, su aspecto sale de la imagen; sin hoja, la descripción de la memoria es lo único que hay.
  const look = tag ? PROP_SHEET_APPEARANCE : description?.trim() ? description.trim().replace(/\.+$/, "") : "the same shape, size, colours and materials";
  return `${head}: ${look}. Only ONE exists; which hand has it is in the scene state.`;
}

/**
 * Líneas de referencia desde la MEMORIA DE LA ESCENA: el plató con su disposición y su luz, cada personaje con
 * el vestuario y el estado fijos de la escena, y cada objeto con su mano POR POSICIÓN EN PANTALLA. Los objetos
 * de la memoria sin hoja adjunta van como texto, en la línea de su dueño.
 */
function memoryReferenceLines(taggedRefs: ReferencePlanItem[], graph: SeriesGraph, shot: Shot, memory: SceneMemory, transforms: boolean, layoutInState = false): string[] {
  const lines: string[] = [];
  const onScreenIds = new Set(shot.character_ids ?? []);
  const owned = memoryPropsOnScreen(memory, graph.characters.filter((c) => onScreenIds.has(c.id)));
  const usedProps = new Set<string>();
  for (const r of taggedRefs) {
    const tag = r.tag as string;
    if (r.kind === "location") {
      lines.push(layoutInState ? `${tag} is ${r.label}: the same place, layout and materials (the fixed set is in the scene state below).` : memorySetLine(tag, r.label, memory, graph, false));
      continue;
    }
    if (r.kind === "character") {
      const c = graph.characters.find((x) => x.alias?.toLowerCase() === r.alias);
      // La hoja que viaja (la del vestuario del plano) da todo el aspecto; la memoria solo la colocación y el estado.
      // Hoja del final de una transformación: solo qué es; la colocación y el estado ya van con la de partida.
      lines.push(c && r.phase !== "after" ? withPhase(memoryCharacterLine(tag, c, memory, graph, r.look), r) : compactReferenceLine(r, transforms));
      continue;
    }
    const hit = owned.find((o) => o.prop.ref?.replace(/^@/, "").toLowerCase() === r.alias);
    if (hit) {
      usedProps.add(hit.prop.name);
      // Con estado de escena, en qué mano va lo dice el estado (con su lado del cuadro): aquí solo qué es.
      lines.push(layoutInState ? memoryPropShortLine(tag, hit.owner.name, hit.prop.name, hit.prop.description ?? null) : memoryPropLine(tag, hit.owner, hit.prop, graph));
    } else lines.push(compactReferenceLine(r, transforms));
  }
  for (const o of owned) {
    if (usedProps.has(o.prop.name)) continue;
    lines.push(layoutInState ? memoryPropShortLine(null, o.owner.name, o.prop.name, o.prop.description ?? null) : memoryPropLine(null, o.owner, o.prop, graph));
  }
  return lines;
}

/**
 * Prompt CORTO (v5, como Buzzy): una línea por referencia con su uso, el estilo en una línea, el eje en una
 * frase, la cámara, la acción (descripción + 1-2 tramos), cómo acaba, el diálogo literal con su turno, el
 * sonido y las reglas mínimas. Sin repetir nada en varias secciones.
 */
function buildCompactPrompt(opts: Parameters<typeof buildPrompt>[0]): ReturnType<typeof buildPrompt> {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, firstLast, hasInputFrame, startState, cutFrame, memory } = opts;
  const out: string[] = [];
  const taggedRefs = refs.filter((r) => r.tag);
  const onScreen = onScreenCharacters(graph, shot, refs);
  const transforms = shotTransforms(shot);
  const narrationOnly = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind === "narration" || c?.kind === "narrator";
  };

  // Estado de la escena al empezar (28-12-2026): va en su propio bloque, antes de la acción.
  const stateAt = memory ? sceneStateAt(graph, shot) : null;
  const lightChange = memory ? sceneLightChange(graph, shot) : null;

  // 1. Referencias: qué es cada imagen y qué usar de ella.
  const refLines = memory
    ? memoryReferenceLines(taggedRefs, graph, shot, memory, transforms, !!stateAt)
    : taggedRefs.map((r) => withLocationLayout(compactReferenceLine(r, transforms), r, graph));
  if (taggedRefs.length) refLines.push(COMPACT_SHEET_RULE);
  refLines.push(...transformationLines(taggedRefs, graph));
  if (memory) {
    const h = heightsSentence(onScreen);
    if (h) refLines.push(h);
  }
  if (cutFrame) refLines.push(`${cutFrame.tag} is the last frame of the previous shot: keep the same set, positions, props, wardrobe and light; this is a new camera angle, do not copy its framing.`);
  if (useVoiceRefs && audioRule) speakers.forEach((s, idx) => refLines.push(`${s.name} speaks with the voice in ${audioRule.template.replace("{n}", String(idx + audioRule.start))} (only its timbre: never say the words of that audio).`));
  if (refLines.length) out.push(refLines.join("\n"));

  // 2. Estilo (una línea), eje, cámara.
  const head: string[] = [];
  const style = compactStyleLine(graph.series, onScreen.length > 0);
  if (style) head.push(`Style: ${style} Same look in every frame.`);
  if (memory) {
    if (!stateAt) head.push(`Camera axis: ${memoryAxis(memory, graph)}`);
  } else if (shot.axis?.trim()) head.push(`Axis: ${ensureSentence(namesForAliases(shot.axis.trim(), graph))}`);
  if (shot.camera_motion?.trim()) head.push(`Camera: ${ensureSentence(shot.camera_motion.trim())}`);
  if (head.length) out.push(head.join("\n"));
  if (memory && stateAt) out.push(sceneStateStartBlock(graph, memory, stateAt, lightChange));

  // 3. Acción: inicio encadenado, descripción con las etiquetas, tramos, final.
  const action: string[] = [];
  const continues = !firstLast && (shot.transition ?? "continue") === "continue";
  if (memory) {
    // Memoria: el fotograma de partida (compuesto desde la memoria o el último del anterior) va como primer
    // fotograma; aquí, el encuadre y el estado de ese instante, para que nada «salte» al arrancar.
    const framing = memoryFraming(shot, graph);
    if (framing) action.push(`Shot: ${framing}`);
    if (continues && hasInputFrame) action.push("At the start: the clip opens exactly on the previous clip's last frame; nobody enters again or repeats an action.");
    else if (!stateAt) {
      const st = memoryStartText(graph, shot, memory);
      if (st) action.push(`At the start: ${st}`);
    }
  } else if (continues && hasInputFrame) action.push("Start: the clip opens exactly on the input image (the previous clip's last frame); nobody enters again or repeats an action.");
  else if (continues && startState?.text.trim()) action.push(`Start: ${ensureSentence(namesForAliases(startState.text.trim(), graph))}`);
  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias && r.phase !== "after") refInfo[r.alias] = { tag: r.tag, name: r.label };
  const desc = ensureSentence(substituteDescriptionAliases(shot.description ?? "", refInfo));
  const only = onScreen.length === 1 ? ` Only ${onScreen[0].name} is in the shot.` : onScreen.length > 1 ? ` Only ${listNames(onScreen.map((c) => c.name))} are in the shot, each one once.` : "";
  if (desc.trim()) action.push(`${memory ? "Action" : "Shot"}: ${desc}${only}`);
  const beats = (shot.timeline ?? []).filter((b) => b.action?.trim());
  for (const b of beats) action.push(`${secs(b.from)}-${secs(b.to)} s: ${ensureSentence(namesForAliases(b.action.trim(), graph))}`);
  const endState = memory ? sceneStateEndLines(graph, stateAt, shot.state_after, lightChange) : [];
  if (endState.length) action.push(`At the end:\n${endState.join("\n")}`);
  else if (shot.last_frame_context?.trim()) action.push(`${memory ? "At the end" : "End"}: ${ensureSentence(namesForAliases(shot.last_frame_context.trim(), graph))}`);
  if (action.length) out.push(action.join("\n"));

  // 4. Diálogo literal con su turno (la narración va en el montaje, salvo narration_mode "clip").
  let lineTimingsOut: { line_id: string; start: number; end: number }[] = [];
  const narrationMode = graph.series.production_settings?.narration_mode ?? "montage";
  const linesForClip = narrationMode === "montage" ? lines.filter((l) => !narrationOnly(l)) : lines;
  if (linesForClip.length > 0) {
    const timings = alignLineTimings(linesForClip, shot.timeline, shot.duration_seconds, graph);
    lineTimingsOut = timings ? linesForClip.map((l, k) => ({ line_id: l.id, start: timings[k].start, end: timings[k].end })) : [];
    const lang = languagePhraseForCode(graph.series.language);
    const body = linesForClip.map((l, k) => {
      const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
      const t = timings?.[k];
      const when = t ? ` (${secs(t.start)}-${secs(t.end)} s)` : "";
      if (narrationOnly(l)) return `Voice-over${when}${voiceFxPhrase(l.voice_fx)}: "${l.text}"`;
      return `${c?.name ?? l.speaker ?? "Someone"}${when}${voiceFxPhrase(l.voice_fx)}: "${l.text}"`;
    });
    const rules: string[] = [`Spoken in ${lang}, word for word; nobody says anything else.`];
    const dialogue = linesForClip.filter((l) => !narrationOnly(l));
    const speakerIds = new Set(dialogue.map((l) => l.character_id).filter(Boolean));
    const silent = onScreen.filter((c) => !speakerIds.has(c.id)).map((c) => c.name);
    if (dialogue.length) rules.push("Whoever speaks moves their lips; one person at a time.");
    if (silent.length && dialogue.length) rules.push(`${listNames(silent)} ${silent.length === 1 ? "does" : "do"} not speak.`);
    const lastEnd = timings?.length ? timings[timings.length - 1].end : null;
    if (lastEnd !== null && shot.duration_seconds && lastEnd <= shot.duration_seconds - SPEECH_TAIL_S + 0.05) rules.push(`Silence after ${secs(lastEnd)} s.`);
    if (!useVoiceRefs) {
      for (const c of speakers) {
        const d = voiceDescriptionFor(c);
        if (d) rules.push(`${c.name}'s voice: ${shortVoice(d)}.`);
      }
    }
    out.push(`Dialogue:\n${body.join("\n")}\n${rules.join(" ")}`);
  }

  // 5. Sonido y reglas mínimas.
  out.push(
    [
      `Sound: ${shot.sound?.trim() ? `${ensureSentence(shot.sound.trim())} ` : memory?.sound?.trim() ? `${ensureSentence(memory.sound.trim())} ` : ""}Sound effects in sync with the action and the ambience of the place; no music.`,
      `One continuous shot, no cuts. No on-screen text.${onScreen.length === 0 && lines.every(narrationOnly) ? " No people." : ""}`,
    ].join("\n"),
  );
  const prompt = out.join("\n\n");
  return { prompt, timings: lineTimingsOut };
}

/**
 * Tipo de clip (rama v5_escena_montada): "scene" = ESCENA MONTADA (varios planos dentro de una generación);
 * "shot" = plano a plano (una toma continua). Solo `Shot.clip_kind` manda: los planos antiguos son "shot".
 */
export function clipKindFor(shot: Pick<Shot, "clip_kind">): "scene" | "shot" {
  return shot.clip_kind === "scene" ? "scene" : "shot";
}

/** ¿Antepondrá el envío «@ImageN is the first frame of the video…»? Mismas condiciones que `placeFirstFrame`. */
function frameTaggedBySubmit(model: R2VModelEntry, hasFrame: boolean, refsCount: number): boolean {
  if (!hasFrame || !model.image) return false;
  const mode = effectiveFirstFrameMode(model);
  if (mode === "in_refs") return refsCount + 1 <= (model.image.max ?? Infinity);
  return mode === "wiro_input_image" && refsCount > 0 && !!model.framesTaggedAfterRefs;
}

/**
 * Prompt de una ESCENA MONTADA (rama v5_escena_montada, 26-12-2026: «hagámoslo como Buzzy o WaveSpeed»):
 * una sola generación con varios planos dentro, que el modelo corta solo. Orden:
 * 1. la escena (dónde, quién, qué pasa, la luz) y, en un "continue", de dónde arranca;
 * 2. las referencias, una línea de uso por imagen, y las voces;
 * 3. estilo y eje;
 * 4. los planos: «Shot n (a-b s): <encuadre>. <acción>» con la frase de quien habla en su plano;
 * 5. lo técnico: cómo se dicen las frases, el montaje (cortes secos, cada plano otro tamaño o ángulo, mismo
 *    sitio y posiciones), el sonido sin música y sin subtítulos ni texto.
 */
function buildScenePrompt(opts: Parameters<typeof buildPrompt>[0]): ReturnType<typeof buildPrompt> {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, firstLast, hasInputFrame, frameTaggedBySubmit, startState, cutFrame, memory } = opts;
  const out: string[] = [];
  const taggedRefs = refs.filter((r) => r.tag);
  const onScreen = onScreenCharacters(graph, shot, refs);
  const transforms = shotTransforms(shot);
  // Memoria + estado de escena (28-12-2026): el bloque de estado va antes de la acción y lo escribe el código.
  const stateAt = memory ? sceneStateAt(graph, shot) : null;
  const lightChange = memory ? sceneLightChange(graph, shot) : null;
  const narrationOnly = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind === "narration" || c?.kind === "narrator";
  };
  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias && r.phase !== "after") refInfo[r.alias] = { tag: r.tag, name: r.label };
  const withTags = (t: string) => substituteDescriptionAliases(t, refInfo);

  // 1. La escena.
  const scene: string[] = [];
  const desc = ensureSentence(withTags(shot.description ?? ""));
  const only = onScreen.length === 1 ? ` Only ${onScreen[0].name} appears.` : onScreen.length > 1 ? ` Only ${listNames(onScreen.map((c) => c.name))} appear, each one once.` : "";
  if (desc.trim()) scene.push(`Scene: ${desc}${only}`);
  const continues = !firstLast && (shot.transition ?? "continue") === "continue";
  // Si el envío ya dice «@ImageN is the first frame of the video…», no se repite (27-12-2026, prueba PCHAIN).
  if (continues && hasInputFrame && memory) scene.push("Start: the action carries on from that image; nothing that already happened is repeated.");
  else if (continues && hasInputFrame) scene.push(frameTaggedBySubmit ? "Start: nobody enters again or repeats an action." : "Start: the first shot opens exactly on the input image (the previous clip's last frame); nobody enters again or repeats an action.");
  else if (continues && startState?.text.trim()) scene.push(`Start: ${ensureSentence(namesForAliases(startState.text.trim(), graph))}`);
  if (scene.length) out.push(scene.join("\n"));

  // 2. Referencias y voces.
  const refLines = memory
    ? memoryReferenceLines(taggedRefs, graph, shot, memory, transforms, !!stateAt)
    : taggedRefs.map((r) =>
        withLocationLayout(compactReferenceLine(r, transforms).replace("the camera sees only the part this shot needs", "each shot sees only the part it needs"), r, graph),
      );
  if (taggedRefs.length) refLines.push(COMPACT_SHEET_RULE.replace("come from this shot", "come from each shot"));
  refLines.push(...transformationLines(taggedRefs, graph));
  const heights = heightsLine(onScreen);
  if (heights.line) refLines.push(heights.line);
  if (cutFrame) refLines.push(`${cutFrame.tag} is the last frame of the previous clip: keep the same set, positions, props, wardrobe and light; do not copy its framing.`);
  if (useVoiceRefs && audioRule) speakers.forEach((s, idx) => refLines.push(`${s.name} speaks with the voice in ${audioRule.template.replace("{n}", String(idx + audioRule.start))} (only its timbre: never say the words of that audio).`));
  if (refLines.length) out.push(refLines.join("\n"));

  // 3. Estilo y eje.
  const head: string[] = [];
  const style = compactStyleLine(graph.series, onScreen.length > 0);
  if (style) head.push(`Style: ${style} Same look in every shot.`);
  if (memory) {
    if (!stateAt) head.push(`Camera axis: ${memoryAxis(memory, graph)} Keep it in every shot.`);
  } else if (shot.axis?.trim()) head.push(`Axis: ${ensureSentence(namesForAliases(shot.axis.trim(), graph))} Keep it in every shot.`);
  if (head.length) out.push(head.join("\n"));
  if (memory && stateAt) out.push(sceneStateStartBlock(graph, memory, stateAt, lightChange));

  // 4. Los planos, con la frase de cada uno dentro.
  const beats = (shot.timeline ?? []).filter((b) => b.action?.trim());
  let lineTimingsOut: { line_id: string; start: number; end: number }[] = [];
  const narrationMode = graph.series.production_settings?.narration_mode ?? "montage";
  const linesForClip = narrationMode === "montage" ? lines.filter((l) => !narrationOnly(l)) : lines;
  const timings = linesForClip.length ? alignLineTimings(linesForClip, beats, shot.duration_seconds, graph) ?? lineTimings(linesForClip, shot.duration_seconds) : null;
  if (timings) lineTimingsOut = linesForClip.map((l, k) => ({ line_id: l.id, start: timings[k].start, end: timings[k].end }));
  const spoken = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    if (narrationOnly(l)) return `Voice-over${voiceFxPhrase(l.voice_fx)}: "${l.text}"`;
    return `${c?.name ?? l.speaker ?? "Someone"} says${voiceFxPhrase(l.voice_fx)}: "${l.text}"`;
  };
  const beatOf = (t: number) => {
    const idx = beats.findIndex((b) => t >= b.from - 0.05 && t < b.to);
    return idx >= 0 ? idx : beats.length - 1;
  };
  const byBeat = new Map<number, DialogueLine[]>();
  linesForClip.forEach((l, k) => {
    // El plano ASIGNADO; las antiguas sin plano, donde cae el MEDIO de la frase.
    const t = timings?.[k];
    const j = !beats.length ? -1 : typeof l.beat_index === "number" ? Math.min(Math.max(0, l.beat_index), beats.length - 1) : beatOf(t ? (t.start + t.end) / 2 : 0);
    byBeat.set(j, [...(byBeat.get(j) ?? []), l]);
  });
  const shotLines = beats.map((b, k) => {
    // En los planos, solo el nombre: la etiqueta de la imagen ya va en la escena y en las referencias.
    const framing = b.shot?.trim() ? `${ensureSentence(namesForAliases(b.shot.trim(), graph))} ` : "";
    const said = (byBeat.get(k) ?? []).map(spoken).join(" ");
    return `Shot ${k + 1} (${secs(b.from)}-${secs(b.to)} s): ${framing}${ensureSentence(namesForAliases(b.action.trim(), graph))}${said ? ` ${said}` : ""}`;
  });
  const loose = byBeat.get(-1) ?? [];
  if (loose.length) shotLines.push(...loose.map(spoken));
  const endState = memory ? sceneStateEndLines(graph, stateAt, shot.state_after, lightChange) : [];
  if (endState.length) shotLines.push(`AT THE END OF THE CLIP:\n${endState.join("\n")}`);
  else if (shot.last_frame_context?.trim()) shotLines.push(`End: ${ensureSentence(namesForAliases(shot.last_frame_context.trim(), graph))}`);
  if (memory && shotLines.length) shotLines.unshift(beats.length >= 2 ? `ACTION (one continuous moment seen from ${beats.length} camera angles):` : "ACTION:");
  if (shotLines.length) out.push(shotLines.join("\n"));

  // 5. Lo técnico.
  const tech: string[] = [];
  if (linesForClip.length) {
    const rules: string[] = [`Dialogue spoken in ${languagePhraseForCode(graph.series.language)}, word for word, in the shot where it is written; nobody says anything else.`];
    const dialogue = linesForClip.filter((l) => !narrationOnly(l));
    if (dialogue.length) rules.push("Whoever speaks moves their lips; one person at a time.");
    const speakerIds = new Set(dialogue.map((l) => l.character_id).filter(Boolean));
    const silent = onScreen.filter((c) => !speakerIds.has(c.id)).map((c) => c.name);
    if (silent.length && dialogue.length) rules.push(`${listNames(silent)} ${silent.length === 1 ? "does" : "do"} not speak.`);
    if (!useVoiceRefs) {
      for (const c of speakers) {
        const d = voiceDescriptionFor(c);
        if (d) rules.push(`${c.name}'s voice: ${shortVoice(d)}.`);
      }
    }
    tech.push(rules.join(" "));
  }
  tech.push(
    beats.length >= 2
      ? memory
        ? `Editing: ${beats.length} shots, hard cuts at the times above. Every cut is another camera angle of the SAME moment: the action carries on across the cut without any jump, and everyone keeps the place, posture, hands, props, wardrobe and light of the scene state, changing only what the action says.`
        : `Editing: ${beats.length} shots, hard cuts at the times above, each a different size from the same side of the set; layout, positions, props, wardrobe and light never change.`
      : "Editing: one continuous shot.",
  );
  const sceneSound = shot.sound?.trim() || memory?.sound?.trim() || "";
  tech.push(`Sound: ${sceneSound ? `${ensureSentence(sceneSound)} ` : ""}Synced sound effects and ambience; no music.`);
  tech.push(`No subtitles, no on-screen text, no logos.${onScreen.length === 0 && lines.every(narrationOnly) ? " No people." : ""}`);
  out.push(tech.join("\n"));
  const prompt = out.join("\n\n");
  return { prompt, timings: lineTimingsOut };
}

/**
 * Prompt del clip por SECCIONES con título (decisión del 20-12-2026: «hay mucha literatura junta»). Cada
 * sección solo aparece si aporta algo a ESTE plano (relevancia), y nada se dice dos veces:
 * REFERENCES (qué es y para qué sirve cada imagen, y qué voz usa cada uno) → VISUAL STYLE (solo lo que
 * toca al plano, ver `videoStyleForShot`) → CAMERA (justo detrás del estilo: los modelos ignoran lo del
 * final) → START STATE (solo en un "continue") → SCENE (recuento + descripción) → TIMELINE (tramos en
 * segundos) → END STATE («así termina») → DIALOGUE / VOICE-OVER (cada frase con su turno) → SOUND
 * (efectos y ambiente; sin música, que va en postproducción) → CONSTRAINTS (toma única, sin texto en
 * pantalla, «evitar» del estilo).
 */
function buildPrompt(opts: {
  graph: SeriesGraph;
  shot: Shot;
  lines: DialogueLine[];
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  audioRule?: R2VRefRule;
  firstLast?: boolean;
  /** El plano encadenado lleva de verdad el último fotograma del anterior como imagen de inicio. */
  hasInputFrame?: boolean;
  /** Ese fotograma viaja como una imagen etiquetada más y el envío ya antepone «@ImageN is the first frame…». */
  frameTaggedBySubmit?: boolean;
  startState?: StartState | null;
  cutFrame?: { url: string; tag: string; observed: string | null } | null;
  /** Memoria de la escena (plano a plano con `scene_memories`): el prompt se escribe desde ella. */
  memory?: SceneMemory | null;
}): { prompt: string; timings: { line_id: string; start: number; end: number }[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, firstLast, hasInputFrame, startState, cutFrame } = opts;
  const sections: string[] = [];
  const add = (title: string, body: (string | null | undefined | false)[], sep = " ") => {
    const parts = body.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
    if (parts.length) sections.push(`${title}:\n${parts.join(sep)}`);
  };
  const taggedRefs = refs.filter((r) => r.tag);
  const onScreen = onScreenCharacters(graph, shot, refs);
  let lineTimingsOut: { line_id: string; start: number; end: number }[] = [];
  const narrationOnly = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind === "narration" || c?.kind === "narrator";
  };

  // REFERENCES: qué es cada imagen y para qué sirve; qué voz usa quien habla con voz adjunta.
  const transforms = shotTransforms(shot);
  const refLines = taggedRefs.map((r) => withPhase(`${r.tag} is ${r.label}: ${referenceRole(r)}${transforms && r.kind === "character" && !r.phase ? `; ${TRANSFORM_REF_NOTE}` : ""}.`, r));
  refLines.push(...transformationLines(taggedRefs, graph));
  if (useVoiceRefs && audioRule) {
    speakers.forEach((s, idx) => refLines.push(`${s.name} speaks using ${audioRule.template.replace("{n}", String(idx + audioRule.start))}.`));
  }
  if (taggedRefs.length > 0) refLines.push(SHEET_LAYOUT_SENTENCE);
  if (cutFrame) refLines.push(cutFrameReferenceSentence(cutFrame.tag));
  add("REFERENCES", refLines, "\n");

  // VISUAL STYLE: el MISMO en todos los clips y pronto en el prompt (sin él, un plano sin personajes sale
  // fotorrealista en una serie de anime: 16-12-2026), pero solo con lo que toca al plano.
  const style = videoStyleForShot(graph.series, { hasCharacters: onScreen.length > 0 });
  if (style) {
    add("VISUAL STYLE (whole series: the rendering look is mandatory in every frame)", [ensureSentence(style.look), STYLE_KEEP_SENTENCE]);
  } else {
    if (graph.series.genre?.trim()) add("VISUAL STYLE (whole series: the rendering look is mandatory in every frame)", [ensureSentence(graph.series.genre.trim()), STYLE_KEEP_SENTENCE]);
  }

  // CAMERA, justo detrás del estilo: probado el 16/17-12-2026 con Seedance 2.5 Reference («truck right»):
  // aquí la cámara se mueve; detrás de la descripción se queda quieta.
  if (shot.camera_motion?.trim()) add("CAMERA", [ensureSentence(shot.camera_motion)]);

  // START STATE: en un "continue", dónde acabó el anterior (fotograma real o «así termina») + estados iniciales de continuidad.
  const continues = !firstLast && (shot.transition ?? "continue") === "continue";
  const continuityParts: string[] = [];
  if (continues && startState?.text.trim()) {
    continuityParts.push(
      hasInputFrame
        ? `The clip opens exactly on the input frame, where the previous clip ended: ${ensureSentence(namesForAliases(startState.text.trim(), graph))} ${ALREADY_IN_PLACE_SENTENCE}`
        : `At the start of the clip, exactly where the previous clip ended: ${ensureSentence(namesForAliases(startState.text.trim(), graph))} ${ALREADY_IN_PLACE_SENTENCE}`,
    );
  }
  if (continues && hasInputFrame) continuityParts.push(HOLD_POSE_SENTENCE);
  // Continuity states: estados iniciales de personajes, objetos y lugares (coronas, vestuario, petrificación…).
  if (shot.continuity_states?.length) {
    const states = shot.continuity_states.map((cs) => {
      const el =
        graph.characters.find((c) => c.alias?.toLowerCase() === cs.ref.toLowerCase()) ??
        graph.props.find((p) => p.alias?.toLowerCase() === cs.ref.toLowerCase()) ??
        graph.locations.find((l) => l.alias?.toLowerCase() === cs.ref.toLowerCase());
      const name = el?.name ?? cs.ref;
      return `${name}: ${cs.state}`;
    }).join("; ");
    continuityParts.push(`Initial states at the start of the clip: ${states}.`);
  }
  if (cutFrame?.observed && !continues) {
    continuityParts.push(
      `Right before this camera cut (the moment shown in ${cutFrame.tag}): ${ensureSentence(namesForAliases(cutFrame.observed, graph))} ` +
        "This clip continues that same moment from a new camera angle: same places in the set, same left-to-right order of the people, same props, wardrobe and light, unless this clip changes them on screen.",
    );
  }
  add("START STATE", continuityParts);

  // SCENE: recuento (evita clones y que alguien «llegue» dos veces) + la descripción con los @alias.
  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias && r.phase !== "after") refInfo[r.alias] = { tag: r.tag, name: r.label };
  add("SCENE", [onScreen.length > 0 ? headcountSentence(onScreen) : null, ensureSentence(substituteDescriptionAliases(shot.description ?? "", refInfo))]);

  // TIMELINE: qué pasa y cuándo (2-4 tramos que escribe el planificador). Un tramo en que alguien habla
  // «en voz baja», «entre dientes» o «con media sonrisa» sin decir que mueve la boca lleva añadido que
  // quien habla mueve los labios: el modelo decía la frase con la boca cerrada (20-12-2026, Ofión). Antes
  // era un aviso que había que corregir a mano y sobrevivía a varias rondas de QA (21-12-2026).
  const beats = (shot.timeline ?? []).filter((b) => b.action?.trim());
  add(
    `TIMELINE (${secs(shot.duration_seconds)} s)`,
    beats.map((b) => `${secs(b.from)}-${secs(b.to)} s: ${ensureSentence(withVisibleSpeech(namesForAliases(b.action.trim(), graph)))}`),
    "\n",
  );

  // END STATE: el «así termina» de ESTE clip (lo que debe entregar al siguiente).
  if (shot.last_frame_context?.trim()) {
    add("END STATE", [`The last frame of the clip shows: ${ensureSentence(namesForAliases(shot.last_frame_context.trim(), graph))}`]);
  }

  // DIALOGUE / VOICE-OVER: cada frase atada a la cara y a la voz de quien la dice, con su turno.
  // narration_mode "montage" (POR DEFECTO, también si no está definido): la narración NO va en el clip, la
  // pone el montaje en su pista (TTS). Solo con "clip" explícito va dentro como VOICE-OVER (modo antiguo).
  // Antes solo se filtraba con "montage" explícito y las series sin el campo la metían en el clip (21-12-2026).
  const narrationMode = graph.series.production_settings?.narration_mode ?? "montage";
  const linesForClip = narrationMode === "montage" ? lines.filter((l) => !narrationOnly(l)) : lines;
  if (linesForClip.length > 0) {
    const tagByCharacter = new Map<string, string>();
    for (const r of refs) {
      if (r.kind !== "character" || !r.tag) continue;
      const c = graph.characters.find((x) => x.name === r.label || (r.alias && x.alias?.toLowerCase() === r.alias));
      if (c && !tagByCharacter.has(c.id)) tagByCharacter.set(c.id, r.tag);
    }
    const voiceTagByCharacter = new Map<string, string>();
    if (useVoiceRefs && audioRule) speakers.forEach((sp, idx) => voiceTagByCharacter.set(sp.id, audioRule.template.replace("{n}", String(idx + audioRule.start))));
    const timings = alignLineTimings(linesForClip, shot.timeline, shot.duration_seconds, graph);
    lineTimingsOut = timings ? linesForClip.map((l, k) => ({ line_id: l.id, start: timings[k].start, end: timings[k].end })) : [];
    const body: string[] = linesForClip.map((l, k) => endLine(lineSentence(l, graph, { imageTag: tagByCharacter, voiceTag: voiceTagByCharacter, timing: timings?.[k] ?? null })));
    const rules: string[] = [`Natural dialogue in ${languagePhraseForCode(graph.series.language)}.`, ...turnTakingSentences(linesForClip, graph, onScreen), NO_EXTRA_SPEECH_SENTENCE];
    // Cola en silencio: que la última frase termine entera antes del final del clip.
    const lastEnd = timings?.length ? timings[timings.length - 1].end : null;
    if (lastEnd !== null && shot.duration_seconds) {
      if (lastEnd <= shot.duration_seconds - SPEECH_TAIL_S + 0.05) {
        rules.push(`All speech is finished by ${secs(lastEnd)} s, with the last word complete; from then to the end of the clip nobody speaks.`);
      }
    }
    if (!useVoiceRefs) {
      for (const c of speakers) {
        const desc = voiceDescriptionFor(c);
        if (desc) rules.push(`${c.name}'s voice: ${desc.replace(/\.\s*$/, "")}.`);
      }
    }
    // Sin diálogo en cuadro (todo narración fuera del clip o clip sin habla): no se pide labios.
    if (linesForClip.some((l) => !narrationOnly(l) && onScreen.some((c) => c.id === l.character_id))) rules.push(VISIBLE_SPEECH_SENTENCE);
    if (linesForClip.some((l) => !narrationOnly(l)) && shot.requires_lip_sync && shotTypeSuggestsCloseUp(shot.shot_type)) rules.push(LIP_SYNC_SENTENCE);
    add(linesForClip.every(narrationOnly) ? "VOICE-OVER" : "DIALOGUE", [...body, rules.join(" ")], "\n");
  }

  // SOUND: efectos y ambiente del clip. Nunca música: va en postproducción, sobre el episodio montado.
  add("SOUND", [shot.sound?.trim() ? ensureSentence(shot.sound.trim()) : null, SFX_SENTENCE, "No background music."]);

  // CONSTRAINTS: lo que nunca debe pasar en este plano.
  add("CONSTRAINTS", [
    SINGLE_SHOT_SENTENCE,
    NO_TEXT_SENTENCE,
    onScreen.length > 0 ? (transforms ? KEEP_IDENTITY_TRANSFORM_SENTENCE : KEEP_IDENTITY_SENTENCE) : null,
    onScreen.length === 0 && lines.every(narrationOnly) ? NO_PEOPLE_SENTENCE : null,
    style?.avoid ? `Avoid: ${ensureSentence(style.avoid)}` : null,
  ]);

  return { prompt: sections.join("\n\n"), timings: lineTimingsOut };
}

function buildPayload(opts: {
  model: R2VModelEntry;
  shot: Shot;
  prompt: string;
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  previousShotLastFrameUrl: string | null;
  /** Fotograma del plano anterior como referencia de continuidad tras un corte: va el ÚLTIMO. */
  extraImageUrl?: string | null;
}): Record<string, unknown> {
  const { model, shot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl } = opts;
  const payload: Record<string, unknown> = { ...(model.defaults ?? {}), prompt };

  const imageUrls = refs.filter((r) => r.tag && r.url).map((r) => r.url as string);
  if (previousShotLastFrameUrl) imageUrls.unshift(previousShotLastFrameUrl);
  if (opts.extraImageUrl) imageUrls.push(opts.extraImageUrl);
  if (model.image && imageUrls.length > 0) {
    payload[model.image.field] =
      model.image.format === "url_object" ? imageUrls.map((u) => ({ url: u })) : imageUrls;
  }

  const audioRule = model.audio;
  if (audioRule && useVoiceRefs) {
    const providerId = providerIdForTransport(transportForModel(model));
    const audioValues = speakers
      .map((s) => (audioRule.format === "voice_id" ? s.voice?.voice_ids?.[providerId] : referenceAudioUrl(s, audioRule)))
      .filter((v): v is string => !!v);
    if (audioValues.length > 0) {
      // max 1 (Seedance vía Vulcano: `audio` es UNA URL, como documenta la guía) → valor suelto, no array.
      payload[audioRule.field] =
        audioRule.format === "voice_id"
          ? audioValues.map((v) => ({ voice_id: v }))
          : audioRule.max === 1
            ? audioValues[0]
            : audioValues;
    }
  }

  const duration = Math.min(Math.max(shot.duration_seconds || model.durations.min, model.durations.min), model.durations.max);
  payload.duration = duration;
  payload.duration_seconds = duration;

  if (shot.resolution && model.resolutions.includes(shot.resolution)) payload.resolution = shot.resolution;
  else if (model.resolutions.length > 0) payload.resolution = model.resolutions[0];

  if (shot.aspect_ratio && model.aspectRatios.includes(shot.aspect_ratio)) payload.aspect_ratio = shot.aspect_ratio;
  else if (model.aspectRatios.length > 0) payload.aspect_ratio = model.aspectRatios[0];

  return payload;
}
