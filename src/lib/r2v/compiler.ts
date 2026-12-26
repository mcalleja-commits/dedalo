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
import { voiceFxPhrase } from "@/lib/voice-fx";
import type { SeriesGraph, StoryNode, Shot, ShotBeat, DialogueLine, Character, CharacterState, SceneSetup, SetItem, ShotState, ShotView } from "@/lib/types";
import { extractMentions } from "@/lib/elements/alias";
import { buildShotActionText, HOLD_POSE_SENTENCE, isDefaultLook, resolveEffectiveProduction, videoStyleForShot } from "@/lib/production";
import { framingSentence, parseFraming } from "@/lib/framing";
import { actionTouches, continuityCase, defaultForbidden, endState, enteringCharacters, keyframeGate, previousShot, sceneSetupFor, shotActions, shotCamera, storyboardActive, type ContinuityCase } from "@/lib/storyboard/state";
import { canSendFirstFrameInRefs, defaultFirstFrameMode, getR2VModel, resolveEntryForTransport, transportForModel, providerIdForTransport, type R2VModelEntry, type R2VRefRule, type R2VTransport } from "@/lib/r2v/registry";
import { buildReferenceItems, checkVoiceReferences, splitWarnings, withShotLocation, type ReferencePlanItem, type VoiceCheckResult } from "@/lib/r2v/validator";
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

/**
 * Qué es el fotograma del plano anterior en las referencias de un corte (y qué NO es). Con `ownView` (el plano
 * dice su cámara y cómo se ve desde ella) el orden de izquierda a derecha es el de START STATE: en un
 * contraplano se invierte, y pedir «el mismo orden» que en el anterior cruzaba el eje.
 */
export function cutFrameReferenceSentence(tag: string, ownView = false): string {
  return (
    `${tag} is the LAST FRAME OF THE PREVIOUS SHOT, right before a camera cut. Use it ONLY for continuity: the set and where things are, ` +
    "the props and their state, the wardrobe and how it is worn, the light, and who stands where in the set " +
    (ownView ? "(seen from this clip's camera, the left-to-right order is the one given in START STATE). " : "(keep the left-to-right order of the people). ") +
    "It is NOT the first frame of this clip and NOT its framing or camera angle: do not copy its composition, and do not bring into this clip anyone from it who is not in this clip's scene."
  );
}

/** El decorado es un inventario cerrado: el modelo rellenaba huecos con muebles y objetos nuevos. */
export const CLOSED_SET_SENTENCE =
  "The set contains only what is described here and shown in the location reference: no extra furniture or objects, and nothing is moved unless the timeline moves it.";
/** Qué es el fotograma aprobado del storyboard en las referencias de un plano B/C (storyboard visual). */
export function keyframeReferenceSentence(tag: string): string {
  return (
    `${tag} is the OPENING COMPOSITION of this shot (approved storyboard frame): same set layout, camera framing, positions, ` +
    "wardrobe and accessories. The clip starts from it."
  );
}

/**
 * Continuidad planificada del plano (pura). SIEMPRE: su estado estructurado (`Shot.state`) y el decorado de su
 * escena (`SceneSetup`: distribución, cámaras, luz), que van al prompt aunque no haya storyboard visual
 * (26-12-2026: la pestaña Storyboard se quitó y la disposición de la escena se fija por texto). Solo con el
 * storyboard visual activo (`visual_storyboard: "on"`, en desuso): el caso A/B/C, si se mide contra el plan y
 * el fotograma APROBADO que va como referencia.
 */
export function storyboardPlan(
  graph: SeriesGraph,
  node: StoryNode | null | undefined,
  shot: Shot,
  firstLast = false,
): { active: boolean; case: ContinuityCase | null; planned: boolean; keyframeUrl: string | null; state: ShotState | null; setup: SceneSetup | null; warnings: string[] } {
  if (!storyboardActive(graph.series.production_settings)) {
    return { active: false, case: null, planned: false, keyframeUrl: null, state: shot.state ?? null, setup: sceneSetupFor(node ?? null, shot.scene_id), warnings: [] };
  }
  const prev = previousShot(shot, graph.shots);
  const kase = continuityCase(shot, prev);
  const planned = !firstLast && kase !== "A";
  const approved = !!(shot.keyframe?.url && shot.keyframe.approved_at);
  const warnings: string[] = [];
  if (planned) {
    const gate = keyframeGate(shot, prev);
    if (gate) warnings.push(`Storyboard visual: ${gate} Sin él, el envío se bloquea.`);
  }
  return {
    active: true,
    case: kase,
    planned,
    keyframeUrl: planned && approved ? (shot.keyframe!.url as string) : null,
    state: shot.state ?? null,
    setup: sceneSetupFor(node ?? null, shot.scene_id),
    warnings,
  };
}

/** Nombre del personaje/objeto/lugar de un `ref` del estado («@elian» → «Elian»). */
function refName(ref: string, graph: SeriesGraph): string {
  const r = ref.trim();
  return namesForAliases(r.startsWith("@") ? r : `@${r}`, graph);
}

/** Elementos del decorado al empezar: los de la escena con los cambios del plano encima (mismo `item` = se sustituye). */
function mergeSetItems(base: SetItem[] | null | undefined, over: SetItem[] | null | undefined): SetItem[] {
  const key = (s: string) => s.trim().toLowerCase();
  const out = (base ?? []).map((i) => ({ ...i }));
  for (const o of over ?? []) {
    const idx = out.findIndex((i) => key(i.item) === key(o.item));
    if (idx >= 0) out[idx] = { ...o };
    else out.push({ ...o });
  }
  return out.filter((i) => i.item?.trim() && i.state?.trim());
}

/** Estado visible de un personaje (marco en inglés, contenido del planificador en español). */
function characterStateText(c: Partial<CharacterState> & { ref: string }, graph: SeriesGraph): string {
  const g = (t: string) => namesForAliases(t, graph);
  const parts = [
    c.look !== undefined ? (isDefaultLook(c.look) ? "outfit of the reference sheet" : `outfit «${g(c.look)}»`) : null,
    c.accessories?.length ? `accessories: ${c.accessories.map(g).join(", ")}` : null,
    c.injuries?.length ? `visible marks: ${c.injuries.map(g).join(", ")}` : null,
    c.hands?.left?.trim() ? `left hand: ${g(c.hands.left)}` : null,
    c.hands?.right?.trim() ? `right hand: ${g(c.hands.right)}` : null,
    c.position?.trim() ? `position: ${g(c.position)}` : null,
    c.emotion?.trim() ? `emotion: ${g(c.emotion)}` : null,
  ].filter((p): p is string => !!p);
  return parts.length ? `${refName(c.ref, graph)}: ${parts.join("; ")}` : "";
}

/** START STATE del storyboard: decorado fijo de la escena, entorno, personajes y objetos al empezar. */
function storyboardStartParts(state: ShotState | null, setup: SceneSetup | null, graph: SeriesGraph, keyframeTag: string | null): string[] {
  const g = (t: string) => namesForAliases(t, graph);
  const out: string[] = [];
  if (setup?.layout?.trim()) out.push(`Set layout, fixed for the whole scene (never moves): ${ensureSentence(g(setup.layout.trim()))}`);
  if (setup?.lighting?.trim()) out.push(`Scene lighting, the same for the whole clip: ${ensureSentence(g(setup.lighting.trim()))}`);
  const env = mergeSetItems(setup?.environment, state?.environment);
  if (env.length) out.push(`Set details at the start: ${env.map((i) => `${g(i.item)}: ${g(i.state)}`).join("; ")}.`);
  if (setup?.layout?.trim()) out.push(CLOSED_SET_SENTENCE);
  const view = state?.view;
  if (view) {
    const seen = viewParts(view, graph);
    if (seen) out.push(`Seen from this camera at the start of the clip: ${seen}`);
  }
  if (state) {
    const chars = state.characters.map((c) => characterStateText(c, graph)).filter(Boolean);
    if (chars.length) {
      out.push(`${keyframeTag ? `At the start of the clip, as in ${keyframeTag}` : "At the start of the clip"}: ${chars.join(". ")}.`);
    }
    const props = state.props.filter((p) => p.state?.trim());
    if (props.length) out.push(`Props at the start: ${props.map((p) => `${refName(p.ref, graph)}: ${g(p.state)}`).join("; ")}.`);
  }
  return out;
}

/** «foreground: …; middle ground: …; background: …. Left to right in frame: A, B.» (null si no hay nada). */
function viewParts(v: Partial<ShotView>, graph: SeriesGraph): string | null {
  const g = (t: string) => namesForAliases(t, graph);
  const depth = [
    v.foreground?.trim() ? `foreground (closest to the camera): ${g(v.foreground.trim())}` : null,
    v.midground?.trim() ? `middle ground: ${g(v.midground.trim())}` : null,
    v.background?.trim() ? `background: ${g(v.background.trim())}` : null,
  ].filter(Boolean);
  const order = v.left_to_right?.length ? `Left to right in frame: ${v.left_to_right.map((r) => refName(r, graph)).join(", ")}.` : "";
  const text = [depth.length ? `${depth.join("; ")}.` : "", order].filter(Boolean).join(" ");
  return text || null;
}

/** Cámara del plano situada en la habitación («Camera placed by the sliding door…»), o null. */
export function cameraPlacementSentence(setup: SceneSetup | null | undefined, state: ShotState | null | undefined, graph: SeriesGraph): string | null {
  const cam = shotCamera(setup, state?.view);
  if (!cam?.position?.trim()) return null;
  return `Camera placed in the set: ${ensureSentence(namesForAliases(cam.position.trim(), graph))} Keep the set exactly as it is seen from this position.`;
}

/** END STATE del storyboard (si el plano no trae «así termina»): solo lo que cambia al acabar, ya aplicado. */
function storyboardEndText(state: ShotState, graph: SeriesGraph): string | null {
  const end = state.end;
  if (!end) return null;
  const g = (t: string) => namesForAliases(t, graph);
  const final = endState(state);
  const key = (r: string) => r.trim().toLowerCase().replace(/^@/, "");
  const parts: string[] = [];
  for (const e of end.characters ?? []) {
    const c = final.characters.find((x) => key(x.ref) === key(e.ref));
    if (!c) continue;
    // Solo los campos que el final cambia, con el valor ya aplicado (`endState`).
    const changed: Partial<CharacterState> & { ref: string } = { ref: c.ref };
    if (e.look != null) changed.look = c.look;
    if (e.accessories) changed.accessories = c.accessories;
    if (e.injuries) changed.injuries = c.injuries;
    if (e.hands) changed.hands = { left: e.hands.left != null ? c.hands.left : "", right: e.hands.right != null ? c.hands.right : "" };
    if (e.position != null) changed.position = c.position;
    if (e.emotion != null) changed.emotion = c.emotion;
    let t = characterStateText(changed, graph);
    // Quitarse algo al final también es un cambio («sin accesorios»).
    if (e.accessories && e.accessories.length === 0) t = `${t || refName(c.ref, graph)}${t ? "; " : ": "}no accessories any more`;
    if (t) parts.push(t);
  }
  for (const p of end.props ?? []) if (p.state?.trim()) parts.push(`${refName(p.ref, graph)}: ${g(p.state)}`);
  for (const i of end.environment ?? []) if (i.state?.trim()) parts.push(`${g(i.item)}: ${g(i.state)}`);
  const seen = end.view ? viewParts(end.view, graph) : null;
  if (seen) parts.push(`seen from the same camera: ${seen.replace(/\.$/, "")}`);
  return parts.length ? `${parts.join(". ")}.` : null;
}

/**
 * CONSTRAINTS del storyboard, en positivo (lo que se mantiene todo el clip) y en negativo (lo que nunca pasa):
 * vestuario, accesorios y heridas de cada personaje, las prohibiciones de serie (`defaultForbidden`) y las del
 * plano (`forbidden_changes`), y los únicos cambios permitidos (`allowed_changes`).
 */
function storyboardConstraintParts(state: ShotState, graph: SeriesGraph, timeline?: ShotBeat[] | null): string[] {
  const g = (t: string) => namesForAliases(t, graph);
  const out: string[] = [];
  const actions = shotActions(state, timeline);
  // Lo que el propio plano cambia al acabar (`end`: se quita las gafas, se cambia de ropa) no se puede exigir
  // «durante todo el clip»: solo se fija lo que sigue igual del inicio al final.
  const key = (s: string) => s.trim().toLowerCase();
  const final = endState(state);
  const lookChanges = new Set<string>();
  const stable: ShotState = {
    ...state,
    characters: state.characters.map((c) => {
      const f = final.characters.find((x) => key(x.ref) === key(c.ref)) ?? c;
      if (key(f.look) !== key(c.look)) lookChanges.add(c.ref);
      return {
        ...c,
        accessories: c.accessories.filter((a) => f.accessories.some((x) => key(x) === key(a))),
        injuries: c.injuries.filter((i) => f.injuries.some((x) => key(x) === key(i))),
      };
    }),
  };
  for (const c of stable.characters) {
    const name = refName(c.ref, graph);
    if (!lookChanges.has(c.ref)) out.push(`${name} wears ${isDefaultLook(c.look) ? "the outfit of their reference sheet" : `the «${g(c.look)}» outfit`} during the whole clip.`);
    // Un accesorio que la acción toca («se sube las gafas») no puede exigirse «igual todo el clip».
    for (const a of c.accessories) {
      out.push(
        actionTouches(actions, a)
          ? `${name} wears this as described, and it only changes when the timeline changes it on screen: ${ensureSentence(g(a))}`
          : `${name} keeps this exactly as it is during the whole clip: ${ensureSentence(g(a))}`,
      );
    }
    for (const inj of c.injuries) out.push(`${name} keeps this visible and in the same place during the whole clip: ${ensureSentence(g(inj))}`);
  }
  const allowed = state.allowed_changes.filter((x) => x?.trim());
  if (allowed.length) out.push(`The only changes in this clip are: ${allowed.map(g).join("; ")}. Everything else stays as at the start.`);
  // `defaultForbidden` pone «<ref> no cambia de vestuario» a todos: se quita para quien cambia de vestuario en el plano.
  const always = defaultForbidden(stable, actions).filter((r) => ![...lookChanges].some((ref) => r === `${ref} no cambia de vestuario`));
  out.push(`Always true in this clip: ${always.map(g).join("; ")}.`);
  const forbidden = state.forbidden_changes.filter((x) => x?.trim());
  if (forbidden.length) out.push(`Forbidden in this clip (never happens): ${forbidden.map(g).join("; ")}.`);
  return out;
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

/** Palabras de MOVIMIENTO de cámara en la descripción (el encuadre sí va en ella), o null. */
const CAMERA_WORDS =
  /\b(c[aá]mara (?:fija|est[aá]tica|se (?:mueve|acerca|aleja|detiene|eleva)|avanza|retrocede|sube|baja|gira|sigue|lenta)|travelling|traveling|dolly|paneo|panor[aá]mica|barrido|zoom|gr[uú]a|steadicam|plano fijo|plano secuencia)\b/i;

function describesCamera(description: string | null | undefined): string | null {
  const m = (description ?? "").match(CAMERA_WORDS);
  return m ? m[0] : null;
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
  // Storyboard visual: lo decide el propio compilador con `storyboardPlan` (ajuste de la serie). En un plano
  // B/C se ignora `cutFrame` y va el fotograma aprobado del plano (`shot.keyframe`) como referencia.
}): CompiledShot {
  const { graph, shot, lines, modelId, previousShotLastFrameUrl, startState } = opts;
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
      warnings: ["Modelo sin reglas R2V registradas: se usa el flujo normal de un fotograma inicial, sin referencias múltiples."],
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

  // Storyboard visual (docs/storyboard-visual-y-continuidad.md): los planos B/C se miden contra el PLAN
  // (fotograma aprobado + estado), no contra el clip anterior real; los A siguen como siempre.
  const sb = storyboardPlan(graph, opts.node, shot, firstLast);

  // «Fotograma primero» (26-12-2026, prueba de los clips 9, 12 y 16 del E1): con el storyboard activo, la
  // imagen de partida va la PRIMERA de las referencias (@Image1) y el prompt es corto. En un corte (B/C) es
  // la viñeta aprobada; en un "continue" (A), el último fotograma real del anterior. La ficha de la
  // localización no viaja: la habitación ya está en esa imagen y una segunda versión del lugar compite con ella.
  const startFrame = sb.active && !firstLast && canSendFirstFrameInRefs(model)
    ? sb.planned
      ? sb.keyframeUrl ? { url: sb.keyframeUrl, source: "keyframe" as const } : null
      : sb.case === "A" && previousShotLastFrameUrl ? { url: previousShotLastFrameUrl, source: "previous" as const } : null
    : null;
  const startFrameTag = startFrame ? imageRule.template.replace("{n}", String(imageRule.start)) : null;

  const hasFirstFrame = !startFrame && !firstLast && !!(defaultFirstFrameMode(model) === "image_tagged" && (shot.transition ?? "continue") === "continue" && previousShotLastFrameUrl);
  const tagStart = hasFirstFrame || startFrame ? imageRule.start + 1 : imageRule.start;

  // Solo hay imagen de referencia de lo que la DESCRIPCIÓN nombra con @alias (decisión del 20-12-2026):
  // ni los personajes fijados en el plano sin nombrar, ni los de la escena, ni los del texto de las frases.
  // Excepción: la localización y los objetos fijados en el plano (ver `withShotLocation`).
  const mentions = withShotLocation(graph, shot, extractMentions(shot.description ?? ""));
  const built0 = buildReferenceItems(graph, shot, mentions, imageRule, tagStart);
  const built = startFrame ? { ...built0, items: withoutLocationRefs(built0.items, imageRule, tagStart) } : built0;
  // Start & end frame: solo los dos fotogramas (`image` + `last_frame`) y las voces; ninguna imagen de
  // referencia (fichas, localización, objetos). Los @alias quedan como nombres en el prompt y la falta de
  // una ficha no bloquea: el aspecto lo fijan los dos fotogramas.
  const refs: ReferencePlanItem[] = firstLast ? built.items.map((r) => ({ ...r, tag: null, url: null })) : built.items;
  const refWarnings = firstLast ? { blockers: [], warnings: [] } : splitWarnings(built.warnings);

  const aliasMap: Record<string, string> = {};
  for (const r of refs) if (r.alias && r.tag) aliasMap[r.alias] = r.tag;

  // Fotograma del plano anterior (corte en la misma escena): última imagen, con su etiqueta. Con storyboard
  // visual, en un B/C va en su lugar el fotograma APROBADO del plano (composición de apertura).
  const cutFrameWarnings: string[] = [...sb.warnings];
  let cutFrame: { url: string; tag: string; observed: string | null } | null = null;
  let keyframe: { url: string; tag: string } | null = null;
  if (startFrame) {
    const used = refs.filter((r) => r.tag && r.url).length;
    if (imageRule.max && used + 1 > imageRule.max) {
      cutFrameWarnings.push(`No cabe la imagen de partida: el modelo admite ${imageRule.max} imágenes y ya van ${used} referencias. Quita un objeto del plano o usa otro modelo.`);
    }
  } else if (sb.planned) {
    if (sb.keyframeUrl) {
      const used = refs.filter((r) => r.tag && r.url).length;
      if (imageRule.max && used + 1 > imageRule.max) {
        cutFrameWarnings.push(`No cabe el fotograma del storyboard como referencia: el modelo admite ${imageRule.max} imágenes y ya van ${used}. Quita una referencia del plano (objeto o localización) o usa otro modelo.`);
      } else {
        keyframe = { url: sb.keyframeUrl, tag: imageRule.template.replace("{n}", String(tagStart + used)) };
      }
    }
  } else if (!firstLast && opts.cutFrame?.url && (shot.transition ?? "continue") !== "continue") {
    const used = refs.filter((r) => r.tag && r.url).length;
    if (imageRule.max && used + 1 > imageRule.max) {
      cutFrameWarnings.push(`No cabe el fotograma del plano anterior como referencia de continuidad: el modelo admite ${imageRule.max} imágenes y ya van ${used}.`);
    } else {
      cutFrame = { url: opts.cutFrame.url, tag: imageRule.template.replace("{n}", String(tagStart + used)), observed: opts.cutFrame.observed?.trim() || null };
    }
  }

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

  const { prompt, warnings: promptWarnings, timings } = startFrame && startFrameTag
    ? buildStartFramePrompt({ graph, shot, lines: orderedLines, refs, speakers, useVoiceRefs, audioRule: model.audio, frameTag: startFrameTag, source: startFrame.source, state: sb.state })
    : buildPrompt({
        graph, shot, lines: orderedLines, refs, speakers, useVoiceRefs, audioRule: model.audio, firstLast,
        hasInputFrame: !!previousShotLastFrameUrl, startState: firstLast ? null : (startState ?? null), cutFrame,
        storyboard: sb.active || sb.state || sb.setup ? { keyframeTag: keyframe?.tag ?? null, state: sb.state, setup: sb.setup } : null,
      });
  promptWarnings.push(...cutFrameWarnings);
  // Ratio y resolución EFECTIVOS (plano → ajustes de producción → serie), como el job y el coste. Sin
  // esto, un plano sin ratio propio cogía el primero de la lista del modelo: en Grok, «1:1» (vídeo
  // cuadrado en una serie 9:16; visto el 15-12-2026 con «Guardianes del Santuario»).
  const effective = resolveEffectiveProduction(shot, graph.series);
  const payloadShot = { ...shot, resolution: effective.resolution, aspect_ratio: effective.aspect_ratio };
  const payload = buildPayload({ model, shot: payloadShot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl: hasFirstFrame ? previousShotLastFrameUrl ?? null : null, extraImageUrl: keyframe?.url ?? cutFrame?.url ?? null, startFrameUrl: startFrame?.url ?? null });
  // El envío no debe volver a colocar el fotograma (ver `assembleR2VJobPayload`): ya va como @Image1.
  if (startFrame) payload.start_frame_in_refs = startFrame.source;

  return {
    prompt,
    payload,
    endpoint: model.endpoint,
    transport: transportForModel(model),
    modelId,
    aliasMap,
    refs,
    warnings: [...refWarnings.warnings.map((w) => w.message), ...promptWarnings, ...(voiceless.length > 0 && !wantsVoiceRefs ? [voicelessMsg] : [])],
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

/** Verbos de habla: el tramo en que el planificador escribe que alguien «dice», «grita»… */
// Ampliado el 20-12-2026: «pronuncia el juramento», «recita», «lanza su grito» no se reconocían y la frase
// caía al principio del clip, en un tramo de silencio (el revisor lo marcaba en casi todos los clips).
// Sin palabras que también son acción o cosa («llama», «ruge», «repite», «sentencia»).
const SPEECH_VERB =
  /\b(dice|dicen|diciendo|habla|hablan|hablando|grita|gritan|gritando|grito|responde|contesta|pregunta|exclama|susurra|susurrando|murmura|murmurando|musita|replica|anuncia|narra|pronuncia|pronunciando|recita|recitando|lee|leyendo|explica|explicando|avisa|saluda|jura|declara|proclama|suplica|ruega|reza|insiste|advierte|amenaza|confiesa|interrumpe|balbucea|canta|says|speaks|shouts|replies|answers|asks|whispers|calls|recites)\b/i;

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
    for (const x of cast) {
      const i = mentionAt(action.slice(0, verb), x);
      if (i > pos) [speaker, pos] = [x, i];
    }
    if (speaker?.id === c.id) return 3;
  }
  const first = Math.min(...cast.map((x) => mentionAt(action, x)).filter((i) => i >= 0));
  return at === first ? 2 : 1;
}

/**
 * Turno (s) de cada frase. Con línea de tiempo, la frase de un personaje empieza en el tramo (desde el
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
  let beatIdx = 0;
  return lines.map((l, k) => {
    const span = Math.max(0.8, base[k].end - base[k].start);
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    let best = -1;
    let bestScore = 0;
    for (let j = beatIdx; j < beats.length; j++) {
      const score = beatScore(beats[j].action, c, graph.characters);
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
 * «Fotograma primero»: la localización deja de ir como imagen (su nombre se queda en el texto) y las
 * etiquetas de las demás referencias se renumeran seguidas desde `tagStart` (la @Image1 es la imagen de
 * partida). Dos alias que compartían imagen siguen compartiendo etiqueta.
 */
export function withoutLocationRefs(items: ReferencePlanItem[], rule: R2VRefRule, tagStart: number): ReferencePlanItem[] {
  const remap = new Map<string, string>();
  let n = tagStart;
  return items.map((r) => {
    if (r.kind === "location") return { ...r, tag: null, url: null };
    if (!r.tag) return r;
    if (!remap.has(r.tag)) remap.set(r.tag, rule.template.replace("{n}", String(n++)));
    return { ...r, tag: remap.get(r.tag)! };
  });
}

/** Primera frase de un texto (el estilo de la serie, resumido a una línea para el prompt corto). */
function firstSentence(text: string): string {
  const m = text.trim().match(/^[\s\S]*?[.!?](\s|$)/);
  return (m ? m[0] : text).trim();
}

/**
 * Movimiento de cámara para el prompt. «Static camera» a secas no basta: los modelos acercan el encuadre poco a
 * poco (prueba del 26-12-2026, plano 1). La cámara fija se pide como trípode bloqueado, sin zoom ni acercamiento.
 */
export function cameraMotionText(motion: string | null | undefined): string | null {
  const m = motion?.trim();
  if (!m) return null;
  const k = m.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/^(static|fixed|locked|still)\b|^camara (fija|estatica|quieta)|^plano fijo/.test(k) && !/\b(then|luego|y despues|dolly|push|pan|tilt|zoom|travelling|track)/.test(k)) {
    return "Static camera locked off on a tripod: no zoom, no push-in, no pan, no drift; the framing stays exactly the same from the first to the last frame.";
  }
  return ensureSentence(m);
}

/** Frase de la imagen de partida (@Image1) del prompt corto. */
export function startFrameSentence(tag: string, source: "keyframe" | "previous"): string {
  return (
    `${tag} is the FIRST FRAME of this shot (${source === "keyframe" ? "the approved storyboard frame" : "the last frame of the previous clip"}): ` +
    "the clip opens exactly on it, with the same room, furniture, room size, camera position, framing, people, wardrobe and light, and continues from it. " +
    "Nothing in the room appears, disappears, moves or changes size unless the action below says so."
  );
}

/**
 * Prompt CORTO de «fotograma primero» (26-12-2026). La imagen de partida ya fija la habitación, la
 * disposición, el vestuario y la luz, así que el prompt solo dice lo que cambia: qué es cada imagen,
 * la cámara, la acción por tramos, el diálogo, el sonido y unas pocas reglas. Sin bloques de decorado,
 * estado ni prohibiciones largas: en la prueba de los clips 9, 12 y 16 del E1 el prompt largo (~2.400
 * palabras) hacía que Muse se inventara el cuarto; con ~200 palabras y la imagen como @Image1, no.
 */
function buildStartFramePrompt(opts: {
  graph: SeriesGraph;
  shot: Shot;
  lines: DialogueLine[];
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  audioRule?: R2VRefRule;
  frameTag: string;
  source: "keyframe" | "previous";
  state: ShotState | null;
}): { prompt: string; warnings: string[]; timings: { line_id: string; start: number; end: number }[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, frameTag, source, state } = opts;
  const sections: string[] = [];
  const add = (title: string, body: (string | null | undefined | false)[], sep = " ") => {
    const parts = body.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
    if (parts.length) sections.push(`${title}:\n${parts.join(sep)}`);
  };
  const g = (t: string) => namesForAliases(t, graph);
  const onScreen = onScreenCharacters(graph, shot, refs);
  const narrationOnly = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind === "narration" || c?.kind === "narrator";
  };

  // START FRAME + REFERENCES: la imagen de partida y, detrás, qué tomar de cada ficha (a lo Buzzy: «usa la cara,
  // el pelo y la ropa; no el fondo blanco ni la hoja»; sin eso el modelo puede copiar la hoja de vistas).
  // Quien entra durante el plano no está en la imagen de partida: entra cuando lo dice la acción.
  const entering = enteringCharacters(graph, shot);
  const entersLater = (r: ReferencePlanItem) =>
    entering.some((c) => (!!r.alias && !!c.alias && r.alias.replace(/^@/, "").toLowerCase() === c.alias.replace(/^@/, "").toLowerCase()) || r.label === c.name || r.label.startsWith(`${c.name} ·`));
  const refLines = refs
    .filter((r) => r.tag && r.url)
    .map((r) =>
      r.kind === "character"
        ? entersLater(r)
          ? `${r.tag} is ${r.label}: use the face, hair and clothes, not the white background or the multi-view layout of the sheet; they are NOT in ${frameTag}: they come in during the clip, when the action says.`
          : `${r.tag} is ${r.label}: use the face, hair and clothes, not the white background or the multi-view layout of the sheet; position and pose come from ${frameTag}.`
        : `${r.tag} is ${r.label}: use its shape, colours and materials, not the white background or the multi-view layout of the sheet.`,
    );
  if (useVoiceRefs && audioRule) speakers.forEach((sp, idx) => refLines.push(`${sp.name} speaks using ${audioRule.template.replace("{n}", String(idx + audioRule.start))}.`));

  // KEEP: accesorios y lo que llevan en las manos (el guante, el visor rojo, el destornillador…), una línea por
  // personaje. Lo que no es un objeto con ficha también (26-12-2026: el destornillador desaparecía tras el
  // corte); si la acción lo nombra, se mantiene «hasta que la acción lo cambie».
  const keepActions = state ? shotActions(state, shot.timeline) : [];
  const handItem = (side: "left" | "right", h: string | null | undefined): string[] => {
    const t = (h ?? "").trim();
    if (!t || /^(vac[ií]a|empty|libre|nada|ninguno)\.?$/i.test(t)) return [];
    if (/@/.test(t)) return [`${side} hand: ${t}`];
    return [`${side} hand: ${t}${actionTouches(keepActions, t) ? " (until the action changes it)" : ""}`];
  };
  const keep = (state?.characters ?? [])
    .map((c) => {
      const items = [...c.accessories, ...handItem("left", c.hands?.left), ...handItem("right", c.hands?.right)]
        .map((x) => x.trim())
        .filter(Boolean);
      return items.length ? `${g(c.ref.startsWith("@") ? c.ref : `@${c.ref}`)}: ${g(items.join("; "))}.` : null;
    })
    .filter((x): x is string => !!x);
  const framing = framingSentence(parseFraming(shot.shot_type));
  const beats = (shot.timeline ?? []).filter((b) => b.action?.trim());
  const actionLines = beats.length
    ? beats.map((b) => `${secs(b.from)}-${secs(b.to)} s: ${ensureSentence(withVisibleSpeech(g(b.action.trim())))}`)
    : [shot.description?.trim() ? ensureSentence(g(shot.description.trim())) : null];
  const dlg = dialogueSection({ graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, onScreen, beats, narrationOnly });
  const style = videoStyleForShot(graph.series, { hasCharacters: onScreen.length > 0 });

  // Prompt COMPACTO (a lo Buzzy, `video_prompt_style: "compact"`): unas pocas líneas seguidas, sin apartados
  // ni lista de prohibiciones (nombrar lo que no se quiere lo mete en el prompt).
  if (graph.series.production_settings?.video_prompt_style === "compact") {
    const paragraphs = [
      [startFrameSentence(frameTag, source), ...refLines].join(" "),
      keep.length ? `Throughout the clip, as in ${frameTag}: ${keep.join(" ")}` : null,
      [framing ? `${framing.charAt(0).toUpperCase()}${framing.slice(1)}.` : null, cameraMotionText(shot.camera_motion)].filter(Boolean).join(" "),
      [
        ...actionLines.filter((x): x is string => !!x),
        ...(dlg.section ? dlg.section.body.slice(0, -1) : []),
        dlg.section ? `Natural dialogue in ${languagePhraseForCode(graph.series.language)}.` : null,
        // La voz descrita sostiene la misma voz entre clips cuando no se adjunta la de referencia.
        ...(dlg.section && !useVoiceRefs
          ? speakers.map((c) => {
              const desc = voiceDescriptionFor(c);
              return desc ? `${c.name}'s voice: ${desc.replace(/\.\s*$/, "")}.` : null;
            })
          : []),
      ].filter(Boolean).join(" "),
      [
        style?.look ? ensureSentence(firstSentence(style.look)) : null,
        shot.sound?.trim() ? ensureSentence(shot.sound.trim()) : null,
        "No background music.",
        "One continuous shot with no cuts, and no on-screen text.",
      ].filter(Boolean).join(" "),
    ].filter((x): x is string => !!x && x.trim().length > 0);
    return { prompt: paragraphs.join("\n\n"), warnings: [...dlg.warnings], timings: dlg.timings };
  }

  add("START FRAME", [startFrameSentence(frameTag, source)]);
  add("REFERENCES", refLines, "\n");
  if (keep.length) add("KEEP FOR THE WHOLE CLIP (as in the first frame)", keep, "\n");
  if (shot.camera_motion?.trim() || framing) add("CAMERA", [framing ? `Opening framing (as in ${frameTag}): ${framing}.` : null, cameraMotionText(shot.camera_motion)]);
  add(`ACTION (${secs(shot.duration_seconds)} s)`, actionLines, "\n");
  if (dlg.section) add(dlg.section.title, dlg.section.body, "\n");
  add("SOUND", [shot.sound?.trim() ? ensureSentence(shot.sound.trim()) : null, "No background music."]);

  const forbidden = (state?.forbidden_changes ?? []).map((x) => g(x.trim())).filter(Boolean);
  add("RULES", [
    SINGLE_SHOT_SENTENCE,
    NO_TEXT_SENTENCE,
    onScreen.length > 0 ? headcountSentence(onScreen) : null,
    style?.look ? `Style: ${ensureSentence(firstSentence(style.look))} Keep the look of ${frameTag}.` : null,
    forbidden.length ? `Never: ${ensureSentence(forbidden.join("; "))}` : null,
  ]);

  const prompt = sections.join("\n\n");
  const warnings = [...dlg.warnings];
  const words = prompt.split(/\s+/).filter(Boolean).length;
  if (words > START_FRAME_MAX_WORDS) {
    warnings.push(
      `Prompt de «fotograma primero» largo (${words} palabras; mejor ≤ ${START_FRAME_TARGET_WORDS}): la imagen de partida ya fija la habitación, ` +
        "dónde está cada uno y el vestuario, y con mucho texto el modelo se inventa el resto. Acorta camera_motion a qué hace la cámara " +
        "y cuándo para (≤ 30 palabras) y cada tramo del timeline a la acción que cambia (≤ 30 palabras), sin repetir dónde está cada cosa.",
    );
  }
  return { prompt, warnings, timings: dlg.timings };
}

/** Prompt corto: aviso por encima de MAX palabras (objetivo, TARGET). La prueba del 26-12-2026 fue con ~210. */
export const START_FRAME_MAX_WORDS = 380;
export const START_FRAME_TARGET_WORDS = 300;

/**
 * Prompt del clip por SECCIONES con título (decisión del 20-12-2026: «hay mucha literatura junta»). Cada
 * sección solo aparece si aporta algo a ESTE plano (relevancia), y nada se dice dos veces:
 * REFERENCES (qué es y para qué sirve cada imagen, y qué voz usa cada uno) → VISUAL STYLE (solo lo que
 * toca al plano, ver `videoStyleForShot`) → CAMERA (justo detrás del estilo: los modelos ignoran lo del
 * final) → START STATE (solo en un "continue") → SCENE (recuento + descripción) → TIMELINE (tramos en
 * segundos) → END STATE («así termina») → DIALOGUE / VOICE-OVER (cada frase con su turno) → SOUND
 * (efectos y ambiente; sin música, que va en postproducción) → CONSTRAINTS (toma única, sin texto en
 * pantalla, «evitar» del estilo).
 * Con storyboard visual (`storyboardPlan`): el fotograma aprobado va en REFERENCES (B/C), el decorado de la
 * escena y el estado estructurado del plano en START STATE (en lugar de `continuity_states`), su final en END
 * STATE si no hay «así termina», y el estado en positivo y las prohibiciones en CONSTRAINTS.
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
  startState?: StartState | null;
  cutFrame?: { url: string; tag: string; observed: string | null } | null;
  /**
   * Continuidad planificada (null = el plano no tiene estado ni su escena decorado): estado estructurado del
   * plano (sustituye a `continuity_states`), decorado de su escena con sus cámaras y, solo con el storyboard
   * visual activo, la etiqueta del fotograma aprobado (B/C).
   */
  storyboard?: { keyframeTag: string | null; state: ShotState | null; setup: SceneSetup | null } | null;
}): { prompt: string; warnings: string[]; timings: { line_id: string; start: number; end: number }[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, firstLast, hasInputFrame, startState, cutFrame } = opts;
  const storyboard = opts.storyboard ?? null;
  const warnings: string[] = [];
  const sections: string[] = [];
  const add = (title: string, body: (string | null | undefined | false)[], sep = " ") => {
    const parts = body.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
    if (parts.length) sections.push(`${title}:\n${parts.join(sep)}`);
  };
  const taggedRefs = refs.filter((r) => r.tag);
  const onScreen = onScreenCharacters(graph, shot, refs);
  let lineTimingsOut: { line_id: string; start: number; end: number }[] = [];
  // Personajes del plano o de la línea de tiempo que la descripción no nombra: no se adjunta su ficha.
  const described = new Set(refs.map((r) => r.alias).filter(Boolean));
  const unnamed = new Set<string>();
  for (const id of shot.character_ids ?? []) {
    const c = graph.characters.find((x) => x.id === id);
    if (c && c.kind !== "narrator" && (!c.alias || !described.has(c.alias.toLowerCase()))) unnamed.add(c.name);
  }
  for (const b of shot.timeline ?? []) {
    for (const m of b.action.matchAll(/@([a-z][a-z0-9_]*)/gi)) {
      const a = m[1].toLowerCase();
      if (described.has(a)) continue;
      const el = graph.characters.find((x) => x.alias?.toLowerCase() === a) ?? graph.locations.find((x) => x.alias?.toLowerCase() === a) ?? graph.props.find((x) => x.alias?.toLowerCase() === a);
      if (el) unnamed.add(el.name);
    }
  }
  if (unnamed.size > 0) {
    warnings.push(
      `${[...unnamed].join(", ")} sale(n) en el plano o en la línea de tiempo pero la descripción no lo(s) nombra con @alias: ` +
        "no se adjunta su imagen de referencia. Si se ve en el clip, nómbralo en la descripción; si no, quítalo.",
    );
  }
  const narrationOnly = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    return l.kind === "narration" || c?.kind === "narrator";
  };

  // REFERENCES: qué es cada imagen y para qué sirve; qué voz usa quien habla con voz adjunta.
  const transforms = shotTransforms(shot);
  const refLines = taggedRefs.map((r) => `${r.tag} is ${r.label}: ${referenceRole(r)}${transforms && r.kind === "character" ? `; ${TRANSFORM_REF_NOTE}` : ""}.`);
  if (useVoiceRefs && audioRule) {
    speakers.forEach((s, idx) => refLines.push(`${s.name} speaks using ${audioRule.template.replace("{n}", String(idx + audioRule.start))}.`));
  }
  if (taggedRefs.length > 0) refLines.push(SHEET_LAYOUT_SENTENCE);
  const ownView = !!storyboard?.state?.view;
  if (cutFrame) refLines.push(cutFrameReferenceSentence(cutFrame.tag, ownView));
  if (storyboard?.keyframeTag) refLines.push(keyframeReferenceSentence(storyboard.keyframeTag));
  add("REFERENCES", refLines, "\n");

  // VISUAL STYLE: el MISMO en todos los clips y pronto en el prompt (sin él, un plano sin personajes sale
  // fotorrealista en una serie de anime: 16-12-2026), pero solo con lo que toca al plano.
  const style = videoStyleForShot(graph.series, { hasCharacters: onScreen.length > 0 });
  if (style) {
    add("VISUAL STYLE (whole series: the rendering look is mandatory in every frame)", [ensureSentence(style.look), STYLE_KEEP_SENTENCE]);
  } else {
    if (graph.series.genre?.trim()) add("VISUAL STYLE (whole series: the rendering look is mandatory in every frame)", [ensureSentence(graph.series.genre.trim()), STYLE_KEEP_SENTENCE]);
    warnings.push(
      "La serie no tiene estilo visual guardado (set_visual_style): cada clip puede salir con un estilo distinto" +
        (graph.series.genre?.trim() ? "; de momento se usa el género como pista." : "."),
    );
  }

  // CAMERA, justo detrás del estilo: probado el 16/17-12-2026 con Seedance 2.5 Reference («truck right»):
  // aquí la cámara se mueve; detrás de la descripción se queda quieta.
  const placement = storyboard ? cameraPlacementSentence(storyboard.setup, storyboard.state, graph) : null;
  const framing = framingSentence(parseFraming(shot.shot_type));
  if (shot.camera_motion?.trim() || placement || framing) {
    add("CAMERA", [placement, framing ? `Opening framing: ${framing}.` : null, cameraMotionText(shot.camera_motion)]);
  }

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
  // Storyboard visual: decorado fijo de la escena y estado ESTRUCTURADO del plano (sustituye a continuity_states).
  if (storyboard) continuityParts.push(...storyboardStartParts(storyboard.state, storyboard.setup, graph, storyboard.keyframeTag));
  // Continuity states: estados iniciales de personajes, objetos y lugares (coronas, vestuario, petrificación…).
  if (shot.continuity_states?.length && !storyboard?.state) {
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
        (ownView
          ? "This clip continues that same moment from a new camera angle: same places in the set, same props, wardrobe and light, unless this clip changes them on screen; the left-to-right order is the one seen from this camera (below)."
          : "This clip continues that same moment from a new camera angle: same places in the set, same left-to-right order of the people, same props, wardrobe and light, unless this clip changes them on screen."),
    );
  }
  add("START STATE", continuityParts);

  // SCENE: recuento (evita clones y que alguien «llegue» dos veces) + la descripción con los @alias.
  const cameraWords = describesCamera(shot.description);
  if (cameraWords) {
    warnings.push(
      `La descripción habla del movimiento de cámara («${cameraWords}»): eso va en camera_motion, que el ` +
        "compilador pone delante. Déjala con la escena y su encuadre para que no se contradigan.",
    );
  }
  const refInfo: Record<string, { tag: string | null; name: string }> = {};
  for (const r of refs) if (r.alias) refInfo[r.alias] = { tag: r.tag, name: r.label };
  add("SCENE", [onScreen.length > 0 ? headcountSentence(onScreen) : null, ensureSentence(substituteDescriptionAliases(shot.description ?? "", refInfo))]);

  // TIMELINE: qué pasa y cuándo (1 o 2 tramos que escribe el planificador). Un tramo en que alguien habla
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
  } else if (storyboard?.state) {
    const end = storyboardEndText(storyboard.state, graph);
    if (end) add("END STATE", [`At the end of the clip: ${end}`]);
  }

  // DIALOGUE / VOICE-OVER: ver `dialogueSection` (lo comparte el prompt corto de «fotograma primero»).
  const dlg = dialogueSection({ graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, onScreen, beats, narrationOnly });
  warnings.push(...dlg.warnings);
  lineTimingsOut = dlg.timings;
  if (dlg.section) add(dlg.section.title, dlg.section.body, "\n");

  // SOUND: efectos y ambiente del clip. Nunca música: va en postproducción, sobre el episodio montado.
  add("SOUND", [shot.sound?.trim() ? ensureSentence(shot.sound.trim()) : null, SFX_SENTENCE, "No background music."]);
  if (/\b(r[oó]tulo|t[ií]tulo|subt[ií]tulo|letras?|texto en pantalla)\b/i.test(shot.description ?? "")) {
    warnings.push("La descripción pide texto en pantalla (rótulo, título…): los modelos lo escriben mal. Pásalo a on_screen_text (se incrusta en postproducción) y quítalo de la descripción.");
  }

  // CONSTRAINTS: lo que nunca debe pasar en este plano.
  add("CONSTRAINTS", [
    SINGLE_SHOT_SENTENCE,
    NO_TEXT_SENTENCE,
    onScreen.length > 0 ? (transforms ? KEEP_IDENTITY_TRANSFORM_SENTENCE : KEEP_IDENTITY_SENTENCE) : null,
    onScreen.length === 0 && lines.every(narrationOnly) ? NO_PEOPLE_SENTENCE : null,
    style?.avoid ? `Avoid: ${ensureSentence(style.avoid)}` : null,
    // Storyboard visual: el estado del plan en positivo y en negativo (vestuario, accesorios, prohibiciones).
    ...(storyboard?.state ? storyboardConstraintParts(storyboard.state, graph, shot.timeline) : []),
  ]);

  return { prompt: sections.join("\n\n"), warnings, timings: lineTimingsOut };
}

/**
 * Sección DIALOGUE / VOICE-OVER del prompt: cada frase atada a la cara y a la voz de quien la dice, con su
 * turno, y las reglas de turnos y silencio final. La comparten `buildPrompt` y `buildStartFramePrompt`.
 */
function dialogueSection(opts: {
  graph: SeriesGraph;
  shot: Shot;
  lines: DialogueLine[];
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  audioRule?: R2VRefRule;
  onScreen: Character[];
  beats: ShotBeat[];
  narrationOnly: (l: DialogueLine) => boolean;
}): { section: { title: string; body: string[] } | null; warnings: string[]; timings: { line_id: string; start: number; end: number }[] } {
  const { graph, shot, lines, refs, speakers, useVoiceRefs, audioRule, onScreen, beats, narrationOnly } = opts;
  const warnings: string[] = [];
  let timingsOut: { line_id: string; start: number; end: number }[] = [];
  let section: { title: string; body: string[] } | null = null;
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
    timingsOut = timings ? linesForClip.map((l, k) => ({ line_id: l.id, start: timings[k].start, end: timings[k].end })) : [];
    const needed = dialogueSecondsNeeded(linesForClip);
    if (shot.duration_seconds && needed > shot.duration_seconds + 0.2) {
      warnings.push(
        `El habla no cabe holgada en ${shot.duration_seconds} s: a ~2,5 palabras/s necesita ~${needed} s y los turnos se comprimen ` +
          `(se pisan o se aceleran). Alarga el clip, acorta las réplicas o repártelas en otro clip.`,
      );
    }
    // Una frase que se sale de su tramo pisa la acción del siguiente (p. ej. sigue hablando mientras
    // otro reacciona): es un fallo de planificación, el tramo es corto para la frase.
    if (timings && beats.length) {
      linesForClip.forEach((l, k) => {
        const t = timings[k];
        const b = beats.find((x, i) => t.start >= x.from && (t.start < x.to || i === beats.length - 1));
        // La voz en off puede abarcar varios tramos: nadie la dice en cuadro.
        if (narrationOnly(l) || !b || t.end <= b.to + 0.2 || b === beats[beats.length - 1]) return;
        const who = graph.characters.find((c) => c.id === l.character_id)?.name ?? l.speaker ?? "Narrador";
        warnings.push(
          `Tramo ${secs(b.from)}-${secs(b.to)} s: la frase de ${who} («${l.text.slice(0, 40)}${l.text.length > 40 ? "…" : ""}») necesita ` +
            `~${secs(Math.round((t.end - t.start) * 10) / 10)} s y acaba en ${secs(t.end)} s, dentro del tramo siguiente: alarga este tramo o acorta la frase.`,
        );
      });
    }
    const body: string[] = linesForClip.map((l, k) => endLine(lineSentence(l, graph, { imageTag: tagByCharacter, voiceTag: voiceTagByCharacter, timing: timings?.[k] ?? null })));
    const rules: string[] = [`Natural dialogue in ${languagePhraseForCode(graph.series.language)}.`, ...turnTakingSentences(linesForClip, graph, onScreen), NO_EXTRA_SPEECH_SENTENCE];
    // Cola en silencio: que la última frase termine entera antes del final del clip.
    const lastEnd = timings?.length ? timings[timings.length - 1].end : null;
    if (lastEnd !== null && shot.duration_seconds) {
      if (lastEnd <= shot.duration_seconds - SPEECH_TAIL_S + 0.05) {
        rules.push(`All speech is finished by ${secs(lastEnd)} s, with the last word complete; from then to the end of the clip nobody speaks.`);
      } else {
        const last = linesForClip[linesForClip.length - 1];
        warnings.push(
          `La última frase («${last.text.slice(0, 40)}${last.text.length > 40 ? "…" : ""}») acaba en ${secs(lastEnd)} s de un clip de ${secs(shot.duration_seconds)} s: ` +
            `sin ${secs(SPEECH_TAIL_S)} s de silencio al final, la voz suele cortarse con el último fotograma. Alarga el clip, adelanta su tramo o acorta la frase.`,
        );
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
    section = { title: linesForClip.every(narrationOnly) ? "VOICE-OVER" : "DIALOGUE", body: [...body, rules.join(" ")] };
  } else if (shot.requires_lip_sync) {
    // Sin diálogo no hay labios que sincronizar; se avisa para que quien revise el plano lo note.
    warnings.push("El plano pide lip-sync pero no tiene líneas de diálogo: no se añade la instrucción de sincronía.");
  }

  return { section, warnings, timings: timingsOut };
}

function buildPayload(opts: {
  model: R2VModelEntry;
  shot: Shot;
  prompt: string;
  refs: ReferencePlanItem[];
  speakers: Character[];
  useVoiceRefs: boolean;
  previousShotLastFrameUrl: string | null;
  /** Fotograma del plano anterior tras un corte, o el fotograma aprobado del storyboard (B/C): va el ÚLTIMO. */
  extraImageUrl?: string | null;
  /** «Fotograma primero»: la imagen de partida, la PRIMERA de las referencias (@Image1). */
  startFrameUrl?: string | null;
}): Record<string, unknown> {
  const { model, shot, prompt, refs, speakers, useVoiceRefs, previousShotLastFrameUrl } = opts;
  const payload: Record<string, unknown> = { ...(model.defaults ?? {}), prompt };

  const imageUrls = refs.filter((r) => r.tag && r.url).map((r) => r.url as string);
  if (previousShotLastFrameUrl) imageUrls.unshift(previousShotLastFrameUrl);
  if (opts.extraImageUrl) imageUrls.push(opts.extraImageUrl);
  if (opts.startFrameUrl) imageUrls.unshift(opts.startFrameUrl);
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
