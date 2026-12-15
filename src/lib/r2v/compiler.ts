/**
 * Compilador determinista de un PLANO a la petición R2V del modelo elegido: resuelve `@menciones`,
 * construye el prompt final (en inglés, el idioma que esperan los proveedores) y el payload nativo.
 * Nunca hace llamadas de red: solo devuelve un plan (`CompiledShot`) para que otra capa lo envíe.
 * Ver `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` §4-7 y `src/lib/r2v/registry.ts`.
 *
 * Orden de montaje del prompt (fijado con el Director; `description` nunca lleva diálogo ni
 * etiquetas de proveedor, solo acción/encuadre/luz con `@alias`): 1) cabecera de identificación
 * (`"${tag} is ${Name}"` por alias en su primera aparición, más `"${Name} speaks using ${audioTag}"`
 * para quien hable con voz REALMENTE adjunta); 2) `description` con cada `@alias` → `"${Name} from
 * ${tag}"` la primera vez dentro del texto, `${tag}` a secas después; 3) cámara aparte y DESPUÉS de
 * la descripción (incluida la pose mantenida si "continue") — a propósito NO se reutiliza
 * `buildShotActionText`/`withCameraMotionFirst` de `production.ts`, esa convención de cámara
 * antepuesta es solo del flujo legacy/i2v; 4-5) diálogo/voz en off, línea de idioma y restricción de
 * habla extra; 6) cierre de consistencia + banda sonora.
 */
import type { SeriesGraph, StoryNode, Shot, DialogueLine, Character } from "@/lib/types";
import { extractMentions } from "@/lib/elements/alias";
import { buildShotActionText, buildSoundtrackClause, HOLD_POSE_SENTENCE, resolveEffectiveProduction } from "@/lib/production";
import { getR2VModel, resolveEntryForTransport, transportForModel, providerIdForTransport, type R2VModelEntry, type R2VRefRule, type R2VTransport } from "@/lib/r2v/registry";
import { buildReferenceItems, checkVoiceReferences, splitWarnings, type ReferencePlanItem, type VoiceCheckResult } from "@/lib/r2v/validator";
import { languagePhraseForCode } from "@/lib/r2v/language";
import { hasFreshReference } from "@/lib/voice-reference";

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
const NO_EXTRA_SPEECH_SENTENCE = "No other speech or music.";
const LIP_SYNC_SENTENCE = "Accurate lip synchronization for the spoken dialogue.";

/** Best-effort: ¿este `shot_type` sugiere un plano cerrado donde el lip-sync importa? Vacío = permisivo (no bloquea). */
function shotTypeSuggestsCloseUp(shotType: string | null | undefined): boolean {
  const t = (shotType ?? "").trim().toLowerCase();
  if (!t) return true;
  return /close|medium|primer|medio|rostro|cara|face|busto/.test(t);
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

/** Frase de una línea de guion hablado: narración en off, o diálogo con el nombre de quien habla. */
function lineSentence(line: DialogueLine, graph: SeriesGraph): string {
  const character = line.character_id ? graph.characters.find((c) => c.id === line.character_id) ?? null : null;
  const isNarration = line.kind === "narration" || character?.kind === "narrator";
  if (isNarration) return `Narration (voice-over): "${line.text}"`;
  const speaker = character?.name ?? line.speaker ?? "Someone";
  return `${speaker} says: "${line.text}"`;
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
}): CompiledShot {
  const { graph, shot, lines, modelId, previousShotLastFrameUrl } = opts;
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

  const hasFirstFrame = !!(model.supportsFirstFrame && (shot.transition ?? "continue") === "continue" && previousShotLastFrameUrl);
  const tagStart = hasFirstFrame ? imageRule.start + 1 : imageRule.start;

  const mentionText = [shot.description ?? "", ...orderedLines.map((l) => l.text)].join("\n");
  const mentions = extractMentions(mentionText);
  const { items: refs, warnings: refWarningsRaw } = buildReferenceItems(graph, shot, mentions, imageRule, tagStart);
  const refWarnings = splitWarnings(refWarningsRaw);

  const aliasMap: Record<string, string> = {};
  for (const r of refs) if (r.alias && r.tag) aliasMap[r.alias] = r.tag;

  // Quien habla en el plano, en orden de primera intervención: diálogo Y narración con personaje
  // asignado (el narrador es un personaje con su propia voz). El orden fija la etiqueta de audio
  // (<AUDIO_0>, [Audio 1]…) y debe coincidir con el orden del array del payload.
  const speakers = shotSpeakers(graph, orderedLines);
  const voiceCheck = checkVoiceReferences({ modelId, speakers });
  const audioMax = model.audio?.max ?? 0;
  const tooManyVoices = shot.audio_mode === "references" && !!model.audio && speakers.length > audioMax;
  const useVoiceRefs = shot.audio_mode === "references" && voiceCheck.ok && !!model.audio && !tooManyVoices;

  // La voz "por referencia" es una petición EXPLÍCITA del director: si no se puede honrar, no basta
  // con caer a describirla en texto (eso ya lo hace `buildPrompt`) — además es un bloqueo, porque el
  // resultado no sería lo que se pidió.
  const blockers: string[] = refWarnings.blockers.map((w) => w.message);
  if (shot.audio_mode === "references" && !voiceCheck.ok && voiceCheck.issues.length > 0) {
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

  const { prompt, warnings: promptWarnings } = buildPrompt({ graph, shot, lines: orderedLines, refs, speakers, useVoiceRefs, audioRule: model.audio });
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
}): { prompt: string; warnings: string[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule } = opts;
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

  // 2) Descripción con @alias sustituidos ("Name from TAG" la primera vez, TAG después).
  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias) refInfo[r.alias] = { tag: r.tag, name: r.label };
  parts.push(substituteDescriptionAliases(shot.description ?? "", refInfo));

  // 3) Cámara, aparte y DESPUÉS de la descripción (incluida la pose mantenida si el plano "continue").
  if ((shot.transition ?? "continue") === "continue") parts.push(HOLD_POSE_SENTENCE);
  if (shot.camera_motion?.trim()) parts.push(ensureSentence(shot.camera_motion));

  // 4-5) Diálogo/voz en off + idioma (una sola línea) + restricción de habla extra.
  if (lines.length > 0) {
    for (const l of lines) parts.push(lineSentence(l, graph));
    parts.push(`Natural dialogue in ${languagePhraseForCode(graph.series.language)}.`);
    parts.push(NO_EXTRA_SPEECH_SENTENCE);

    if (!useVoiceRefs) {
      for (const c of speakers) {
        const desc = voiceDescriptionFor(c);
        if (desc) parts.push(`${c.name}'s voice: ${desc}.`);
      }
    }

    if (shot.requires_lip_sync && shotTypeSuggestsCloseUp(shot.shot_type)) parts.push(LIP_SYNC_SENTENCE);
  } else if (shot.requires_lip_sync) {
    // Sin diálogo no hay labios que sincronizar; se avisa para que quien revise el plano lo note.
    warnings.push("El plano pide lip-sync pero no tiene líneas de diálogo: no se añade la instrucción de sincronía.");
  }

  // 6) Cierre de consistencia + banda sonora.
  if (taggedRefs.length > 0) parts.push(CONSISTENCY_FOOTER);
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
