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
 * `"${Name} from ${tag}"` la primera vez, `${tag}` a secas después; 7) diálogo/voz en off, idioma,
 * turnos y restricción de habla extra; 8) cierre de consistencia y estilo + banda sonora.
 */
import type { SeriesGraph, StoryNode, Shot, DialogueLine, Character } from "@/lib/types";
import { extractMentions } from "@/lib/elements/alias";
import { buildShotActionText, buildSoundtrackClause, HOLD_POSE_SENTENCE, resolveEffectiveProduction, seriesVisualStyleText } from "@/lib/production";
import { getR2VModel, resolveEntryForTransport, transportForModel, providerIdForTransport, type R2VModelEntry, type R2VRefRule, type R2VTransport } from "@/lib/r2v/registry";
import { buildReferenceItems, checkVoiceReferences, splitWarnings, type ReferencePlanItem, type VoiceCheckResult } from "@/lib/r2v/validator";
import { languagePhraseForCode } from "@/lib/r2v/language";
import { hasFreshReference } from "@/lib/voice-reference";
import type { StartState } from "@/lib/continuity-check";

export interface CompiledShot {
  prompt: string;
  payload: Record<string, unknown>;
  endpoint: string;
  transport: R2VTransport;
  modelId: string;
  aliasMap: Record<string, string>;
  refs: ReferencePlanItem[];
  /** Avisos SUAVES: el payload es utilizable tal cual (ver `ReferencePlan.warnings` en validator.ts). */
  warnings: string[];
  /**
   * Avisos DUROS: alias/hoja que el plano necesita y no se pudo anclar, o una voz pedida por
   * referencia (`audio_mode:"references"`) que no se pudo honrar. Quien someta el job debe tratar
   * esto como fallo de envío (`error_code:"blocked"`), NO como generación degradada silenciosa.
   */
  blockers: string[];
  voiceCheck: VoiceCheckResult;
  /** Quién habla en el plano y qué voz se adjunta (o no): fila «Audio» del panel Referencias. */
  voices: VoicePlanItem[];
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
export function referenceAudioUrl(c: Character): string | null {
  const v = c.voice;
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
    const value = rule ? (rule.format === "voice_id" ? s.voice?.voice_ids?.[providerId!] : referenceAudioUrl(s)) ?? null : null;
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

const CONSISTENCY_FOOTER =
  "Preserve each character's and location's identity, clothing and appearance from their reference images. Do not reproduce the reference sheet layout or its white background.";
// Solo habla: la música la decide `buildSoundtrackClause` al final (antes ponía «No other speech or
// music.» y luego pedía música de fondo, una contradicción que desorienta al modelo).
const NO_EXTRA_SPEECH_SENTENCE = "No other speech.";
const STYLE_FOOTER = "Keep the series visual style above in every frame, also in shots without characters; never switch to another look.";
const ALREADY_IN_PLACE_SENTENCE = "Everyone there is already in place: nobody walks in, sits down again or appears twice unless the action below says so.";
/** Ritmo de habla para repartir los turnos (el mismo presupuesto que usa el skill: ~2,5 palabras/s). */
const WORDS_PER_SECOND = 2.5;
const LIP_SYNC_SENTENCE = "Accurate lip synchronization for the spoken dialogue.";

/** Best-effort: ¿este `shot_type` sugiere un plano cerrado donde el lip-sync importa? Vacío = permisivo (no bloquea). */
function shotTypeSuggestsCloseUp(shotType: string | null | undefined): boolean {
  const t = (shotType ?? "").trim().toLowerCase();
  if (!t) return true;
  return /close|medium|primer|medio|rostro|cara|face|busto/.test(t);
}

/** Palabras de MOVIMIENTO de cámara en la descripción (el encuadre sí va en ella), o null. */
const CAMERA_WORDS =
  /\b(c[aá]mara|travelling|traveling|dolly|paneo|panor[aá]mica|barrido|zoom|gr[uú]a|steadicam|plano fijo|plano secuencia)\b/i;

function describesCamera(description: string | null | undefined): string | null {
  const m = (description ?? "").match(CAMERA_WORDS);
  return m ? m[0] : null;
}

/** Añade un punto final si la frase no termina ya en puntuación. */
function ensureSentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * Sustituye cada `@alias` de la descripción: `"Name from TAG"` la primera vez (dentro de ESTE texto)
 * que aparece un alias con imagen adjunta, `TAG` a secas después. Un alias conocido pero sin imagen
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
    if (seenWithTag.has(alias)) return info.tag;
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

/** Personajes en cuadro (sin narradores): los del plano y los que la descripción menciona con hoja. */
function onScreenCharacters(graph: SeriesGraph, shot: Shot, refs: ReferencePlanItem[]): Character[] {
  const out: Character[] = [];
  const add = (c: Character | undefined) => {
    if (c && c.kind !== "narrator" && !out.some((x) => x.id === c.id)) out.push(c);
  };
  for (const id of shot.character_ids ?? []) add(graph.characters.find((c) => c.id === id));
  for (const r of refs) if (r.kind === "character") add(graph.characters.find((c) => (r.alias && c.alias?.toLowerCase() === r.alias) || c.name === r.label));
  return out;
}

function headcountSentence(chars: Character[]): string {
  if (chars.length === 1) return `${chars[0].name} appears only once: never show the same person twice.`;
  return `The characters in this shot are exactly ${chars.length}: ${listNames(chars.map((c) => c.name))}. Each of them appears only once: never show the same person twice.`;
}

/**
 * Turno de cada línea (s): reparte el clip a ~2,5 palabras/s con una pausa corta entre réplicas, y si
 * no cabe lo comprime a la duración del clip. Solo se usa con 2 o más líneas.
 */
/** Segundos que necesita el habla del clip a ~2,5 palabras/s, con la entrada y las pausas entre réplicas. */
export function dialogueSecondsNeeded(lines: Pick<DialogueLine, "text">[]): number {
  if (lines.length === 0) return 0;
  const spans = lines.map((l) => Math.max(1, l.text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND));
  return Math.round((0.3 + spans.reduce((a, b) => a + b, 0) + 0.3 * (lines.length - 1)) * 10) / 10;
}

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
    return `${when}narration (voice-over${voice}): "${line.text}"`;
  }
  const speaker = character?.name ?? line.speaker ?? "Someone";
  const face = character && ctx?.imageTag.get(character.id) ? ` (the person from ${ctx.imageTag.get(character.id)})` : "";
  const voice = character && ctx?.voiceTag.get(character.id) ? `, with the voice of ${ctx.voiceTag.get(character.id)},` : "";
  return `${when}${speaker}${face}${voice} says: "${line.text}"`;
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
}): CompiledShot {
  const { graph, shot, lines, modelId, previousShotLastFrameUrl, startState } = opts;
  const firstLast = opts.firstLast === true;
  const requestedModel = getR2VModel(modelId);
  const orderedLines = lines.slice().sort((a, b) => a.order_index - b.order_index);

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
      warnings: ["Modelo sin reglas R2V registradas: se usa el flujo normal de un fotograma inicial, sin referencias múltiples."],
      blockers: [], // fallback documentado, nunca un bloqueo.
      voiceCheck: checkVoiceReferences({ modelId, speakers: legacySpeakers }),
      voices: planVoices(legacySpeakers, null, false),
    };
  }

  // Entrada REAL a usar (puede ser el hermano wiro_direct/vulcano_wiro si la variable de entorno
  // DEDALO_R2V_TRANSPORT pide el otro transporte): así `endpoint`/`transport`/límites quedan
  // siempre coherentes entre sí (ver `resolveEntryForTransport`).
  const resolved = resolveEntryForTransport(requestedModel);
  const model = resolved.image ? resolved : requestedModel;
  const imageRule = model.image ?? requestedModel.image; // requestedModel.image ya se comprobó arriba.

  const hasFirstFrame = !firstLast && !!(model.supportsFirstFrame && (shot.transition ?? "continue") === "continue" && previousShotLastFrameUrl);
  const tagStart = hasFirstFrame ? imageRule.start + 1 : imageRule.start;

  const mentionText = [shot.description ?? "", ...orderedLines.map((l) => l.text)].join("\n");
  const mentions = extractMentions(mentionText);
  const built = buildReferenceItems(graph, shot, mentions, imageRule, tagStart);
  // Start & end frame: solo los dos fotogramas (`image` + `last_frame`) y las voces; ninguna imagen de
  // referencia (fichas, localización, objetos). Los @alias quedan como nombres en el prompt y la falta de
  // una ficha no bloquea: el aspecto lo fijan los dos fotogramas.
  const refs: ReferencePlanItem[] = firstLast ? built.items.map((r) => ({ ...r, tag: null, url: null })) : built.items;
  const refWarnings = firstLast ? { blockers: [], warnings: [] } : splitWarnings(built.warnings);

  const aliasMap: Record<string, string> = {};
  for (const r of refs) if (r.alias && r.tag) aliasMap[r.alias] = r.tag;

  // Quien habla en el plano, en orden de primera intervención: diálogo Y narración con personaje
  // asignado (el narrador es un personaje con su propia voz). El orden fija la etiqueta de audio
  // (<AUDIO_0>, [Audio 1]…) y debe coincidir con el orden del array del payload.
  const speakers = shotSpeakers(graph, orderedLines);
  const voiceCheck = checkVoiceReferences({ modelId, speakers });
  const audioMax = model.audio?.max ?? 0;
  const wantsVoiceRefs = shot.audio_mode === "references";
  const tooManyVoices = wantsVoiceRefs && !!model.audio && speakers.length > audioMax;
  const useVoiceRefs = wantsVoiceRefs && voiceCheck.ok && !!model.audio && !tooManyVoices;

  // La voz "por referencia" es una petición EXPLÍCITA del director: si no se puede honrar, no basta
  // con caer a describirla en texto (eso ya lo hace `buildPrompt`) — además es un bloqueo, porque el
  // resultado no sería lo que se pidió.
  const blockers: string[] = refWarnings.blockers.map((w) => w.message);
  if (wantsVoiceRefs && !voiceCheck.ok && voiceCheck.issues.length > 0) {
    blockers.push(
      `Se pidió voz por referencia para este plano pero falta para: ${voiceCheck.issues.map((i) => i.character_name).join(", ")}.`,
    );
  }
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

  const { prompt, warnings: promptWarnings } = buildPrompt({
    graph, shot, lines: orderedLines, refs, speakers, useVoiceRefs, audioRule: model.audio, firstLast,
    hasInputFrame: !!previousShotLastFrameUrl, startState: firstLast ? null : (startState ?? null),
  });
  // Ratio y resolución EFECTIVOS (plano → ajustes de producción → serie), como el job y el coste. Sin
  // esto, un plano sin ratio propio cogía el primero de la lista del modelo: en Grok, «1:1» (vídeo
  // cuadrado en una serie 9:16; visto el 15-12-2026 con «Guardianes del Santuario»).
  const effective = resolveEffectiveProduction(shot, graph.series);
  const payloadShot = { ...shot, resolution: effective.resolution, aspect_ratio: effective.aspect_ratio };
  const payload = buildPayload({ model, shot: payloadShot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl: hasFirstFrame ? previousShotLastFrameUrl ?? null : null });

  return {
    prompt,
    payload,
    endpoint: model.endpoint,
    transport: transportForModel(model),
    modelId,
    aliasMap,
    refs,
    warnings: [...refWarnings.warnings.map((w) => w.message), ...promptWarnings],
    blockers,
    voiceCheck,
    voices: planVoices(speakers, model, useVoiceRefs),
  };
}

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
  startState?: StartState | null;
}): { prompt: string; warnings: string[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, firstLast, hasInputFrame, startState } = opts;
  const warnings: string[] = [];
  const parts: string[] = [];

  // 1) Cabecera de identificación (alias → tag) + asociación de voz para quien hable con una
  // referencia de audio realmente adjunta en esta llamada.
  const taggedRefs = refs.filter((r) => r.tag);
  for (const r of taggedRefs) parts.push(`${r.tag} is ${r.label}.`);
  if (useVoiceRefs && audioRule) {
    speakers.forEach((s, idx) => {
      const audioTag = audioRule.template.replace("{n}", String(idx + audioRule.start));
      parts.push(`${s.name} speaks using ${audioTag}.`);
    });
  }

  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias) refInfo[r.alias] = { tag: r.tag, name: r.label };

  // 1a) Estilo visual de la serie, el MISMO en todos los clips y pronto en el prompt: sin él, un clip sin
  // personajes (un plano de establecimiento) no tiene nada que le dé el estilo y sale fotorrealista en
  // una serie de anime (visto el 16-12-2026 en «Guardianes del Santuario»). Sin estilo guardado, se
  // usa el género como pista y se avisa.
  const style = seriesVisualStyleText(graph.series);
  if (style) {
    parts.push(`Visual style of the whole series, mandatory in every frame: ${ensureSentence(style)}`);
  } else {
    if (graph.series.genre?.trim()) parts.push(`Visual style of the whole series, mandatory in every frame: ${ensureSentence(graph.series.genre.trim())}`);
    warnings.push(
      "La serie no tiene estilo visual guardado (set_visual_style): cada clip puede salir con un estilo distinto" +
        (graph.series.genre?.trim() ? "; de momento se usa el género como pista." : "."),
    );
  }

  // 1b) Movimiento de cámara (`camera_motion`) JUSTO DETRÁS DEL ESTILO, nunca en la descripción: al
  // final del prompt el modelo lo ignora. Probado el 16/17-12-2026 con Seedance 2.5 Reference (mismo
  // clip, «truck right»): detrás del estilo la cámara se desliza; detrás de la descripción se queda
  // quieta. El encuadre (plano medio, primer plano…) sí va en la descripción de la escena.
  if (shot.camera_motion?.trim()) parts.push(ensureSentence(shot.camera_motion));

  // 1c) Estado inicial de un "continue": dónde acabó el anterior (fotograma real o «así termina») y, si
  // de verdad lleva el fotograma del anterior, la pose mantenida un segundo (en Start & end frame no: lo
  // fijan las dos imágenes).
  const continues = !firstLast && (shot.transition ?? "continue") === "continue";
  if (continues && startState?.text.trim()) {
    const state = ensureSentence(namesForAliases(startState.text.trim(), graph));
    parts.push(
      hasInputFrame
        ? `The clip opens exactly on the input frame, where the previous clip ended: ${state} ${ALREADY_IN_PLACE_SENTENCE}`
        : `At the start of the clip, exactly where the previous clip ended: ${state} ${ALREADY_IN_PLACE_SENTENCE}`,
    );
  }
  if (continues && hasInputFrame) parts.push(HOLD_POSE_SENTENCE);

  // La descripción es la escena (lo que ve el usuario, con su encuadre): si trae movimiento de cámara, se avisa.
  const cameraWords = describesCamera(shot.description);
  if (cameraWords) {
    warnings.push(
      `La descripción habla del movimiento de cámara («${cameraWords}»): eso va en camera_motion, que el ` +
        "compilador pone delante. Déjala con la escena y su encuadre para que no se contradigan.",
    );
  }

  // 1d) Recuento: quién sale, una sola vez cada uno (evita clones y que alguien «llegue» dos veces).
  const onScreen = onScreenCharacters(graph, shot, refs);
  if (onScreen.length > 0) parts.push(headcountSentence(onScreen));

  // 2) Descripción de la escena con @alias sustituidos ("Name from TAG" la primera vez, TAG después).
  parts.push(substituteDescriptionAliases(shot.description ?? "", refInfo));

  // 4-5) Diálogo/voz en off (cada frase atada a la cara y la voz de quien la dice, con su turno) +
  // idioma (una sola línea) + quién NO habla + restricción de habla extra.
  if (lines.length > 0) {
    const tagByCharacter = new Map<string, string>();
    for (const r of refs) {
      if (r.kind !== "character" || !r.tag) continue;
      const c = graph.characters.find((x) => x.name === r.label || (r.alias && x.alias?.toLowerCase() === r.alias));
      if (c && !tagByCharacter.has(c.id)) tagByCharacter.set(c.id, r.tag);
    }
    const voiceTagByCharacter = new Map<string, string>();
    if (useVoiceRefs && audioRule) speakers.forEach((sp, idx) => voiceTagByCharacter.set(sp.id, audioRule.template.replace("{n}", String(idx + audioRule.start))));
    const timings = lines.length >= 2 ? lineTimings(lines, shot.duration_seconds) : null;
    lines.forEach((l, k) => parts.push(lineSentence(l, graph, { imageTag: tagByCharacter, voiceTag: voiceTagByCharacter, timing: timings?.[k] ?? null })));
    const needed = dialogueSecondsNeeded(lines);
    if (shot.duration_seconds && needed > shot.duration_seconds + 0.2) {
      warnings.push(
        `El habla no cabe holgada en ${shot.duration_seconds} s: a ~2,5 palabras/s necesita ~${needed} s y los turnos se comprimen ` +
          `(se pisan o se aceleran). Alarga el clip, acorta las réplicas o repártelas en otro clip.`,
      );
    }
    parts.push(`Natural dialogue in ${languagePhraseForCode(graph.series.language)}.`);
    parts.push(...turnTakingSentences(lines, graph, onScreen));
    parts.push(NO_EXTRA_SPEECH_SENTENCE);

    if (!useVoiceRefs) {
      for (const c of speakers) {
        const desc = voiceDescriptionFor(c);
        if (desc) parts.push(`${c.name}'s voice: ${desc.replace(/\.\s*$/, "")}.`);
      }
    }

    if (shot.requires_lip_sync && shotTypeSuggestsCloseUp(shot.shot_type)) parts.push(LIP_SYNC_SENTENCE);
  } else if (shot.requires_lip_sync) {
    // Sin diálogo no hay labios que sincronizar; se avisa para que quien revise el plano lo note.
    warnings.push("El plano pide lip-sync pero no tiene líneas de diálogo: no se añade la instrucción de sincronía.");
  }

  // 6) Cierre de consistencia + banda sonora.
  if (taggedRefs.length > 0) parts.push(CONSISTENCY_FOOTER);
  if (style || graph.series.genre?.trim()) parts.push(STYLE_FOOTER);
  parts.push(buildSoundtrackClause(shot, graph.series));

  return { prompt: parts.filter((p) => p.trim().length > 0).join(" "), warnings };
}

function buildPayload(opts: {
  model: R2VModelEntry;
  shot: Shot;
  prompt: string;
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  previousShotLastFrameUrl: string | null;
}): Record<string, unknown> {
  const { model, shot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl } = opts;
  const payload: Record<string, unknown> = { ...(model.defaults ?? {}), prompt };

  const imageUrls = refs.filter((r) => r.tag && r.url).map((r) => r.url as string);
  if (previousShotLastFrameUrl) imageUrls.unshift(previousShotLastFrameUrl);
  if (model.image && imageUrls.length > 0) {
    payload[model.image.field] =
      model.image.format === "url_object" ? imageUrls.map((u) => ({ url: u })) : imageUrls;
  }

  const audioRule = model.audio;
  if (audioRule && useVoiceRefs) {
    const providerId = providerIdForTransport(transportForModel(model));
    const audioValues = speakers
      .map((s) => (audioRule.format === "voice_id" ? s.voice?.voice_ids?.[providerId] : referenceAudioUrl(s)))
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
