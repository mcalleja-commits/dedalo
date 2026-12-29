/**
 * Compilación del "guion técnico" de un PLANO (clip) para la generación de imagen/vídeo.
 *
 * La fuente de verdad sigue siendo la estructura (serie, nodo, plano, personajes, localizaciones,
 * objetos). De ahí ensamblamos el prompt que se manda al proveedor: descripción del plano + leyenda
 * de referencias ("Image N = …") + continuidad + estilo visual + banda sonora. La unidad de
 * producción es el plano (`buildShotJobData`), no la escena entera: un modelo con tope de 5-10s no
 * puede generar la escena de una vez.
 */
import type {
  SeriesGraph, StoryNode, Shot, GenerationMode, Character, SeriesLocation,
  Series, ModelLimits, VisualStyleSpec,
} from "@/lib/types";
import type { ProviderCapabilities, ModelCapabilities } from "@/lib/providers/types";
import { FRAME_IMAGE_COST_USD } from "@/lib/pricing/vulcano-prices";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { extractMentions } from "@/lib/elements/alias";
import { languagePhraseForCode } from "@/lib/r2v/language";
import {
  aliasesToNames, composesFromMemory, heightsSentence, memoryAxis, memoryCharacterLine, memoryFraming, memoryOnScreen,
  memoryPropLine, memoryPropsOnScreen, memorySetLine, memoryStartText, sameFramingFrame, sceneMemoryFor, sentence,
} from "@/lib/scene-memory";

export interface SceneRef {
  label: string;
  url: string;
  kind: "character" | "location" | "object" | "upload";
  note?: string;
}

const LOC_NOTE = "Use the place and its light. Do not use the nine-grid or the angle labels.";
const OBJ_NOTE = "Use the object. Do not use the white background or the four-view sheet.";

/** Imagen de referencia de un personaje: prefiere la hoja (`sheet_url`) sobre la imagen base/maestra. */
export function characterRefImage(c: Character): string | null {
  return c.sheet_url || c.base_image_url || null;
}

// ─────────────────────────────── Vestuarios ───────────────────────────────

/** Nombre reservado del vestuario por defecto en `Shot.wardrobe_looks`. */
export const DEFAULT_LOOK = "default";

const normLook = (s: string) => s.trim().toLowerCase();

/** ¿Es el vestuario por defecto? ("default", vacío o "por defecto"). */
export function isDefaultLook(look: string | null | undefined): boolean {
  const n = normLook(look ?? "");
  return n === "" || n === DEFAULT_LOOK || n === "por defecto";
}

/** Variante de vestuario de un personaje por nombre (sin distinguir mayúsculas). */
export function findWardrobeVariant(c: Character, look: string) {
  const n = normLook(look);
  return (c.wardrobe_variants ?? []).find((v) => normLook(v.name) === n) ?? null;
}

/** Vestuarios de un personaje en un plano, en orden (antes → después). Sin indicación: el por defecto. */
export function shotLooksFor(shot: Shot, characterId: string): string[] {
  const entry = (shot.wardrobe_looks ?? []).find((w) => w.character_id === characterId);
  const looks = (entry?.looks ?? []).filter((l) => typeof l === "string" && l.trim());
  return looks.length ? looks : [DEFAULT_LOOK];
}

/** Hoja de referencia de un vestuario concreto, o null si ese vestuario aún no tiene hoja. */
export function characterLookSheet(c: Character, look: string): string | null {
  if (isDefaultLook(look)) return characterRefImage(c);
  return findWardrobeVariant(c, look)?.sheet_url || null;
}

/**
 * Planos que piden un vestuario alternativo que aún no tiene hoja (se compondrían con la hoja por
 * defecto y la ropa solo descrita en texto). Para la checklist y la validación del storyboard.
 */
export function shotsMissingLookSheets(graph: SeriesGraph): { node_code: string; shot_order: number; character: string; look: string }[] {
  const out: { node_code: string; shot_order: number; character: string; look: string }[] = [];
  for (const sh of graph.shots) {
    for (const w of sh.wardrobe_looks ?? []) {
      const c = graph.characters.find((x) => x.id === w.character_id);
      if (!c) continue;
      for (const look of w.looks) {
        if (isDefaultLook(look) || characterLookSheet(c, look)) continue;
        const node = graph.nodes.find((n) => n.id === sh.node_id);
        out.push({ node_code: node?.code ?? "?", shot_order: sh.order_index, character: c.name, look });
      }
    }
  }
  return out;
}

/** Frase para el prompt del fotograma: quién es, qué lleva y su rasgo distintivo. */
function characterRefNote(c: Character, look: string, position: "only" | "before" | "after", hasOwnSheet: boolean): string {
  const variant = isDefaultLook(look) ? null : findWardrobeVariant(c, look);
  const outfit = variant ? variant.wardrobe : c.wardrobe;
  const parts: string[] = [];
  if (hasOwnSheet) {
    parts.push("Use the face, hair and clothes. Do not use the white background or the multi-view sheet.");
  } else {
    // El vestuario pedido aún no tiene hoja: la imagen solo sirve para la identidad.
    parts.push("Use only the face and hair from this image; IGNORE its clothes. Do not use the white background or the multi-view sheet.");
  }
  // Identidad en texto además de en la hoja: con varias referencias el modelo de imagen tiende a
  // homogeneizar rasgos (16-12-2026: Cástor, pelo naranja en su ficha, salió moreno en los dos fotogramas).
  if (c.hair) parts.push(`Hair (must match the sheet exactly): ${c.hair.replace(/\.$/, "")}.`);
  if (c.face) parts.push(`Face: ${c.face.replace(/\.$/, "")}.`);
  if (outfit) parts.push(`Outfit${variant ? ` "${variant.name}"` : ""}: ${outfit.replace(/\.$/, "")}.`);
  if (position === "before") parts.push("This is the outfit at the START of the shot, before the transformation.");
  if (position === "after") parts.push("This is the outfit at the END of the shot, after the transformation.");
  if (c.distinctive_trait) parts.push(`Keep the distinctive trait: ${c.distinctive_trait.replace(/\.$/, "")}.`);
  return parts.join(" ");
}

/** Imagen de referencia de una localización: prefiere la hoja (`sheet_url`) sobre la imagen maestra. */
export function locationRefImage(l: SeriesLocation): string | null {
  return l.sheet_url || l.image_url || null;
}

/** Etiqueta legible de cada modo (se usa en el selector del editor de plano, `ShotEditor.tsx`). */
export const MODE_LABELS: Record<GenerationMode, string> = {
  r2v: "Omni Reference",
  first_last: "Start & end frame",
  i2v: "Imagen inicial",
  t2v: "Solo texto",
};

/**
 * Modos de un CLIP con efecto real (los únicos del selector del editor):
 * - "r2v" · Omni Reference (por defecto): ancla personajes, lugar, objetos y voces con referencias
 *   para mantener la consistencia. Un "continue" empieza en el último fotograma del clip anterior; un
 *   "cut" no lleva fotograma inicial (solo referencias), salvo con un modelo SIN referencias, que
 *   recibe un fotograma compuesto desde las fichas (la única forma de anclarlo).
 * - "first_last" · Start & end frame: el usuario fija la imagen de inicio y la de final, y el modelo
 *   rellena el movimiento entre ambas. Lleva las MISMAS referencias que Omni Reference (siempre): el modo
 *   solo añade los dos fotogramas (`image` + `last_frame`). Solo
 *   aparece con modelos que lo admiten (`first_last_frame` en `src/config/video-models.json`).
 */
export type ClipMode = "r2v" | "first_last";
export const CLIP_MODES: ClipMode[] = ["r2v", "first_last"];

/** ¿El modelo admite Start & end frame? (lo anuncia en sus `generation_modes`). */
export function modelSupportsFirstLast(modelCaps: Pick<ModelCapabilities, "generation_modes"> | null | undefined): boolean {
  return !!modelCaps?.generation_modes?.includes("first_last");
}

/** Modos que ofrece el selector para un modelo: siempre Omni Reference, y Start & end frame si lo admite. */
export function clipModesFor(modelCaps: Pick<ModelCapabilities, "generation_modes"> | null | undefined): ClipMode[] {
  return modelSupportsFirstLast(modelCaps) ? ["r2v", "first_last"] : ["r2v"];
}

/**
 * Modo EFECTIVO del clip: "first_last" solo si está pedido y el modelo lo admite (sin catálogo a mano,
 * `modelCaps` null, se respeta lo guardado); todo lo demás —incluidos t2v/i2v antiguos o null— es "r2v".
 */
export function resolveClipMode(shot: Pick<Shot, "generation_mode">, modelCaps?: Pick<ModelCapabilities, "generation_modes"> | null): ClipMode {
  if (shot.generation_mode !== "first_last") return "r2v";
  if (!modelCaps) return "first_last";
  return modelSupportsFirstLast(modelCaps) ? "first_last" : "r2v";
}

/** ¿El modelo efectivo envía referencias (tiene reglas R2V, no el flujo legacy de un fotograma)? */
export function modelUsesReferences(provider: string | null | undefined, model: string | null | undefined): boolean {
  const entry = findR2VEntryByNativeModel({ provider, model });
  return !!entry && !!entry.image && entry.transport !== "legacy";
}

/**
 * ¿El clip menciona con `@alias` algún elemento de la serie? El compilador R2V solo adjunta como
 * referencia lo que se menciona así: un plano antiguo sin menciones no enviaría ninguna, y entonces se
 * le compone el fotograma desde las fichas (como siempre). Sin datos del grafo, se asume que sí.
 */
export function shotHasMentionReferences(
  shot: Pick<Shot, "id" | "description">,
  graph: Partial<Pick<SeriesGraph, "characters" | "locations" | "props" | "lines">>,
): boolean {
  if (!graph.characters) return true;
  const aliases = new Set(
    [...(graph.characters ?? []), ...(graph.locations ?? []), ...(graph.props ?? [])]
      .map((e) => (e as { alias?: string | null }).alias?.toLowerCase())
      .filter((a): a is string => !!a),
  );
  const text = [shot.description ?? "", ...(graph.lines ?? []).filter((l) => l.shot_id === shot.id).map((l) => l.text)].join("\n");
  return extractMentions(text).some((m) => aliases.has(m.toLowerCase()));
}

/** De dónde sale cada fotograma del clip, según su modo y su transición. */
export interface ClipFramePlan {
  mode: ClipMode;
  /** Hay que componer un fotograma nuevo (job de imagen desde las fichas) antes del vídeo. */
  composeFrame: boolean;
  /** El fotograma inicial es el último del plano anterior (cadena "continue"). */
  fromPreviousShot: boolean;
  /** Start & end frame: imágenes elegidas (null si faltan). */
  startFrameUrl: string | null;
  endFrameUrl: string | null;
  /** Lo que falta para poder generar (solo Start & end frame). Vacío = se puede generar. */
  missing: string[];
}

export function planClipFrames(
  shot: Pick<Shot, "generation_mode" | "transition" | "start_frame_url" | "end_frame_url">,
  opts: {
    modelCaps?: Pick<ModelCapabilities, "generation_modes"> | null;
    provider?: string | null;
    model?: string | null;
    hasPreviousShot?: boolean;
    /** El clip menciona elementos con `@alias` (ver `shotHasMentionReferences`). Por defecto, sí. */
    hasReferences?: boolean;
    /** Memoria de escena: primer plano de la escena o corte → fotograma compuesto desde la memoria (`composesFromMemory`). */
    memoryCompose?: boolean;
  },
): ClipFramePlan {
  const mode = resolveClipMode(shot, opts.modelCaps);
  const isContinue = (shot.transition ?? "continue") === "continue" && opts.hasPreviousShot !== false;
  if (mode === "first_last") {
    const startFrameUrl = shot.start_frame_url || null;
    const endFrameUrl = shot.end_frame_url || null;
    const fromPreviousShot = !startFrameUrl && isContinue;
    const missing: string[] = [];
    if (!startFrameUrl && !fromPreviousShot) missing.push("fotograma inicial");
    if (!endFrameUrl) missing.push("fotograma final");
    return { mode, composeFrame: false, fromPreviousShot, startFrameUrl, endFrameUrl, missing };
  }
  if (opts.memoryCompose) {
    return { mode, composeFrame: true, fromPreviousShot: false, startFrameUrl: null, endFrameUrl: null, missing: [] };
  }
  return {
    mode,
    composeFrame: !isContinue && (!modelUsesReferences(opts.provider, opts.model) || opts.hasReferences === false),
    fromPreviousShot: isContinue,
    startFrameUrl: null,
    endFrameUrl: null,
    missing: [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Producción POR PLANO (modo montaje): cada clip tiene su propio guion técnico.
// Un modelo con tope de 5-10s no puede generar la escena entera de una vez, así
// que la unidad de producción es el plano y cada uno compila su propio prompt.
// ─────────────────────────────────────────────────────────────────────────────

/** Máximo de objetos (`Prop`) cuya hoja de referencia se adjunta a un plano. */
export const MAX_PROP_REFS_PER_SHOT = 2;

/** Referencias de identidad que usa un PLANO: sus personajes + localización + objetos del plano + subidas. */
export function collectShotReferences(graph: SeriesGraph, node: StoryNode, shot: Shot, uploads: SceneRef[] = []): SceneRef[] {
  const refs: SceneRef[] = [];
  const seen = new Set<string>();
  const add = (r: SceneRef) => { if (r.url && !seen.has(r.url)) { seen.add(r.url); refs.push(r); } };

  // Personajes del plano: los que fija el plano (character_ids) o, si no fija ninguno, los que hablan en
  // él. Nunca los de toda la escena: un plano sin personajes (un establecimiento) no lleva fichas
  // (20-12-2026: el plano aéreo del santuario enseñaba las fichas de los tres chicos).
  const charIds = new Set<string>(shot.character_ids ?? []);
  let chars = graph.characters.filter((c) => charIds.has(c.id) && characterRefImage(c));
  if (chars.length === 0) {
    const speakIds = new Set(graph.lines.filter((l) => l.shot_id === shot.id && l.kind === "dialogue" && l.character_id).map((l) => l.character_id as string));
    chars = graph.characters.filter((c) => speakIds.has(c.id) && characterRefImage(c));
  }
  // Una hoja por vestuario del plano (`wardrobe_looks`, lo fija el planificador): sin indicación, la hoja
  // por defecto; con dos vestuarios (transformación), las dos, en orden antes → después. Si un vestuario
  // aún no tiene hoja, se adjunta la por defecto solo para la identidad y el texto describe la ropa.
  for (const c of chars) {
    const looks = shotLooksFor(shot, c.id);
    looks.forEach((look, idx) => {
      const position = looks.length < 2 ? "only" : idx === 0 ? "before" : "after";
      const own = characterLookSheet(c, look);
      const url = own ?? characterRefImage(c);
      if (!url) return;
      const variant = isDefaultLook(look) ? null : findWardrobeVariant(c, look);
      const lookName = variant?.name ?? (isDefaultLook(look) ? null : look);
      const label = lookName ? `${c.name} · ${lookName}${own ? "" : " (sin hoja)"}` : c.name;
      add({ label, url, kind: "character", note: characterRefNote(c, look, position, !!own) });
    });
  }

  // Localización del PLANO: la propia del shot si la fija (p. ej. salón/cocina/sótano dentro de una casa),
  // o la del nodo como fallback. Adjunta su imagen base (+ ángulos) como referencia del LUGAR.
  const locId = shot.location_id ?? node.location_id ?? null;
  const loc = locId ? graph.locations.find((l) => l.id === locId) : null;
  const locImage = loc ? locationRefImage(loc) : null;
  if (locImage) add({ label: loc!.name, url: locImage, kind: "location", note: LOC_NOTE });
  for (const u of loc?.ref_image_urls ?? []) add({ label: `${loc!.name} (ángulo)`, url: u, kind: "location", note: LOC_NOTE });

  // Objetos (Prop) del plano: hasta MAX_PROP_REFS_PER_SHOT, por su hoja de referencia (o la imagen
  // maestra si aún no tiene hoja).
  const propIds = (shot.prop_ids ?? []).slice(0, MAX_PROP_REFS_PER_SHOT);
  for (const propId of propIds) {
    const prop = graph.props.find((p) => p.id === propId);
    const propImage = prop ? prop.sheet_url || prop.image_url : null;
    if (prop && propImage) add({ label: prop.name, url: propImage, kind: "object", note: OBJ_NOTE });
  }

  // Objetos / referencias sueltas del plano + subidas manuales de esta sesión.
  for (const u of shot.reference_image_urls ?? []) add({ label: "objeto/referencia", url: u, kind: "object", note: OBJ_NOTE });
  for (const u of uploads) add(u);

  return refs;
}

/**
 * Guión de UN plano = lo que se envía al proveedor para ese clip.
 *
 * Modelo "a lo Buzzy": el guión ES la descripción de la escena en lenguaje natural
 * (qué se ve, tipo de plano, cámara, luz, acción, color, atmósfera y, si hay, el
 * diálogo anotado inline, p. ej.: murmura: "Doce años apagado… ¿por qué ahora?").
 * No se compila una plantilla técnica: se usa tal cual lo escribe el director/usuario
 * en `description`. Las referencias de identidad viajan como imágenes adjuntas aparte.
 */
export function buildShotPrompt(shot: Shot): string {
  return (shot.description || shot.motion_prompt || shot.frame_prompt || "").trim();
}

/**
 * Antepone el movimiento de cámara a la acción cuando la descripción no empieza ya por él: si va al
 * final del párrafo, el modelo de vídeo lo ignora (ver `09-planificacion-clips.md`, punto 6).
 */
export function withCameraMotionFirst(action: string, cameraMotion?: string | null): string {
  const desc = (action ?? "").trim();
  const motion = (cameraMotion ?? "").trim();
  if (!motion) return desc;
  if (!desc) return motion;
  if (desc.toLowerCase().startsWith(motion.toLowerCase())) return desc;
  return `${motion.replace(/[.\s]+$/, "")}. ${desc}`;
}

/** Frase que el backend antepone a los clips "continue" para que empalmen con el fotograma inicial. */
export const HOLD_POSE_SENTENCE =
  "Start by holding the exact pose and framing of the input frame for one second, with a static camera, then continue the action.";

/**
 * Guion de ACCIÓN de un plano (flujo legacy/i2v): movimiento de cámara antepuesto a la descripción de
 * la escena y, si el plano es "continue", la frase de pose mantenida al principio (para que el clip
 * empalme con el fotograma final del anterior).
 */
export function buildShotActionText(shot: Shot): string {
  const base = withCameraMotionFirst(buildShotPrompt(shot), shot.camera_motion);
  const isContinue = (shot.transition ?? "continue") === "continue";
  if (!isContinue) return base;
  return base ? `${HOLD_POSE_SENTENCE} ${base}` : HOLD_POSE_SENTENCE;
}

/**
 * Cláusula de banda sonora de un clip: SIEMPRE sin música. Un clip solo lleva diálogo y efectos de
 * sonido; la banda sonora va en el montaje del episodio (Eleven Music, con ducking bajo la voz). Si el
 * clip trae música propia, se suma a la del montaje y no se puede bajar porque va mezclada con el
 * diálogo (QA E1, 22-12-2026; decisión del usuario). `music_override` y `production_settings.soundtrack`
 * ya no ponen música en el clip: el estilo de la banda sonora lo usa el kit musical del montaje.
 * La música que suena DENTRO de la escena (un bardo, una radio) va en `Shot.sound` como un efecto.
 */
export function buildSoundtrackClause(
  _shot?: Pick<Shot, "music_override"> | null,
  _series?: (Pick<Series, "production_settings" | "tone"> & { music_spec?: unknown }) | null,
): string {
  return "No background music.";
}

/** Recorta una duración (segundos) a los límites del modelo de vídeo elegido, si se conocen. */
export function clampDuration(seconds: number, limits?: ModelLimits | null): number {
  if (!limits) return seconds;
  return Math.min(Math.max(seconds, limits.min_duration_seconds), limits.max_duration_seconds);
}

/**
 * Estilo visual de TODA la serie, el mismo texto en cada clip e imagen: la ficha estructurada
 * (`visual_style_spec`, compilada) si existe, si no el texto de `set_visual_style` (`visual_style`).
 * null si la serie no tiene estilo guardado.
 */
export function seriesVisualStyleText(series: Pick<Series, "visual_style" | "visual_style_spec">): string | null {
  const text = series.visual_style_spec ? compileVisualStyleSpec(series.visual_style_spec) : series.visual_style;
  return text?.trim() || null;
}

/**
 * ¿La serie es de imagen real (foto/live action)? Sin estilo guardado se asume que sí: es el
 * comportamiento histórico. Decide si los prompts de elementos pueden llevar jerga fotográfica
 * (lente, Hasselblad, RAW, film still, poros…), que en una serie dibujada arrastra la imagen a foto.
 */
export function isPhotorealStyle(series: Pick<Series, "visual_style" | "visual_style_spec"> | null | undefined): boolean {
  if (!series) return true;
  const medium = series.visual_style_spec?.medium ?? series.visual_style ?? "";
  if (!medium.trim()) return true;
  const drawn = /\b(anime|cartoon|cel[- ]?shad|cel animation|illustrat|drawn|painted|painting|2d|3d|cgi|pixar|claymation|stop[- ]motion|watercolou?r|comic|manga|pixel art|low[- ]poly|animated|animation)\b/i;
  const photo = /\b(photoreal\w*|photograph\w*|live[- ]action|film still|35mm|cinematic realism)\b/i;
  if (drawn.test(medium)) return false;
  return photo.test(medium) || !series.visual_style_spec;
}

/**
 * Añade el estilo visual de la serie a un prompt de imagen de elemento (retrato, hoja, imagen
 * maestra…), salvo que ya lo lleve. Sin estilo guardado, devuelve el prompt tal cual.
 */
export function withSeriesStyle(prompt: string, series: Pick<Series, "visual_style" | "visual_style_spec"> | null | undefined): string {
  const style = series ? seriesVisualStyleText(series) : null;
  if (!style || prompt.includes(style)) return prompt;
  const drawnNote = isPhotorealStyle(series)
    ? ""
    : " It is NOT a photograph and NOT a 3D render: keep that drawn look in the whole image.";
  return `${prompt.trim()} Visual style of the whole series, mandatory: ${style}${drawnNote}`;
}

/**
 * Compila el texto de estilo visual a partir de la ficha estructurada (`VisualStyleSpec`). Se usa
 * como alternativa a `Series.visual_style` (el texto ya compilado por `set_visual_style`) cuando hay
 * ficha estructurada: se prefiere la ficha, por si queda más al día que el texto compilado.
 */
/**
 * Estilo de la serie para UN CLIP de vídeo, solo con lo que le toca a ese plano (relevancia): medio,
 * paleta, luz, textura y «evitar» siempre; cómo se dibujan los personajes y los efectos, solo si sale
 * alguien en cuadro. Nunca las referencias de obras/estudios (`references`), la frase de identidad ni la
 * época y el vestuario (`era_world`): en el clip los fijan las referencias de imagen y la descripción.
 * Sin ficha estructurada, el texto libre de la serie tal cual. null si no hay estilo guardado.
 */
export function videoStyleForShot(
  series: Pick<Series, "visual_style" | "visual_style_spec">,
  opts: { hasCharacters: boolean },
): { look: string; avoid: string | null } | null {
  const spec = series.visual_style_spec;
  if (!spec) {
    const text = series.visual_style?.trim();
    return text ? { look: text, avoid: null } : null;
  }
  const clean = (x: string | null | undefined) => x?.trim().replace(/\.+$/, "") || null;
  const parts = [
    clean(spec.medium),
    clean(spec.texture),
    // Paleta y luz son la BASE de la serie: la hora del día y la luz que describe la escena mandan sobre
    // ellas (un amanecer no puede salir con el mar turquesa del mediodía; QA del 20-12-2026).
    spec.palette?.trim() ? `Base palette, adapted to the time of day and light the scene describes: ${clean(spec.palette)}` : null,
    // La luz de la ficha es la de por defecto: si la escena pide otra hora o luz (amanecer, noche), manda
    // la escena (20-12-2026: «amanecer dorado» salió a mediodía porque ganaba la luz base del estilo).
    spec.light?.trim() ? `Base light, only when the scene does not set its own time of day or light: ${clean(spec.light)}` : null,
    opts.hasCharacters && spec.characters?.trim() ? `Characters: ${clean(spec.characters)}` : null,
    opts.hasCharacters && spec.effects?.trim() ? `Effects: ${clean(spec.effects)}` : null,
  ].filter((p): p is string => !!p);
  if (!parts.length) return null;
  return { look: parts.map((p) => `${p}.`).join(" "), avoid: clean(spec.avoid) };
}

export function compileVisualStyleSpec(spec: VisualStyleSpec): string {
  const parts = [
    spec.medium,
    spec.palette,
    spec.light,
    spec.texture,
    spec.characters,
    spec.effects,
    spec.references,
    spec.identity,
    spec.era_world ? `Era/world: ${spec.era_world}` : null,
    spec.avoid ? `Avoid: ${spec.avoid}` : null,
  ].filter((p): p is string => !!p && p.trim().length > 0);
  return parts.join(". ");
}

export interface AllProviderCaps {
  video: (ProviderCapabilities | null)[];
  image: (ProviderCapabilities | null)[];
  audio: (ProviderCapabilities | null)[];
}

/** Resuelve el modelo de vídeo de un proveedor (Grok primero si no hay elección explícita). */
export function resolveVideoModelCaps(
  caps: AllProviderCaps | null,
  provider: string,
  model: string | null,
): ModelCapabilities | null {
  const list = (caps?.video.filter((p) => p !== null) ?? []) as ProviderCapabilities[];
  const sorted = [...list].sort((a, b) => (a.provider === "grok" ? -1 : b.provider === "grok" ? 1 : 0));
  const prov = sorted.find((p) => p.provider === provider) ?? sorted[0] ?? null;
  if (!prov) return null;
  if (!model) return prov.models[0] ?? null;
  return prov.models.find((m) => m.model === model) ?? prov.models[0] ?? null;
}

/** Ajustes de producción de vídeo resueltos para un plano: proveedor, modelo, resolución, ratio. */
export interface EffectiveProduction {
  provider: string;
  model: string;
  resolution: string;
  aspect_ratio: string;
}

/**
 * Resuelve los ajustes de producción de VÍDEO efectivos para un plano, con la jerarquía acordada:
 * el propio plano (si fija algo) > los ajustes de la serie (`Series.production_settings`). El plano
 * es el ÚNICO dueño de su proveedor/modelo/resolución/ratio: `plan_shots` los estampa desde los
 * ajustes de la serie al crear cada plano, y solo se cae a la serie si el plano los tiene vacíos
 * (planos antiguos). Se usa tanto para construir el job de generación (`buildShotJobData`) como para
 * validar duraciones (`plan_shots`) y estimar coste (`estimate_production_cost`/`estimateShotCost`):
 * así los tres sitios coinciden siempre en qué modelo manda.
 */
export function resolveEffectiveProduction(
  shot: Pick<Shot, "provider" | "model" | "resolution" | "aspect_ratio"> | null | undefined,
  series: Pick<Series, "production_settings" | "aspect_ratio">,
): EffectiveProduction {
  const ps = series.production_settings ?? null;
  return {
    provider: shot?.provider ?? ps?.provider ?? "grok",
    model: shot?.model ?? ps?.model ?? "",
    resolution: shot?.resolution ?? ps?.resolution ?? "720p",
    aspect_ratio: shot?.aspect_ratio ?? ps?.aspect_ratio ?? series.aspect_ratio ?? "9:16",
  };
}

/**
 * Límites (duración, resoluciones, ratios, precio) del modelo EFECTIVO, consultados en vivo contra
 * las capacidades de los proveedores (no el snapshot `production_settings.model_limits`, que puede
 * quedarse desfasado si un episodio o un plano elige otro modelo). Si el modelo efectivo no se
 * encuentra en el catálogo, cae al snapshot de la serie como aproximación (o null si tampoco hay).
 */
export function resolveEffectiveModelLimits(
  caps: AllProviderCaps | null,
  eff: Pick<EffectiveProduction, "provider" | "model">,
  fallback?: ModelLimits | null,
): ModelLimits | null {
  const modelCaps = resolveVideoModelCaps(caps, eff.provider, eff.model || null);
  if (!modelCaps) return fallback ?? null;
  return {
    min_duration_seconds: modelCaps.durations.min,
    max_duration_seconds: modelCaps.durations.max,
    resolutions: modelCaps.resolutions,
    aspect_ratios: modelCaps.ratios,
    native_audio: !!modelCaps.supports_audio,
    cost_per_second: modelCaps.cost_per_second ?? null,
  };
}

/** Coste estimado de UN plano: desglosado en vídeo + fotograma, o `null` si el modelo no tiene precio conocido. */
export interface ShotCostEstimate {
  /** Coste total (vídeo + fotograma), o null si el modelo efectivo no tiene precio conocido en el catálogo. */
  cost_usd: number | null;
  video_cost_usd: number | null;
  frame_cost_usd: number;
  /** true si el coste de vídeo no se pudo calcular (modelo sin precio conocido): no lo inventes. */
  unknown_price: boolean;
  effective: EffectiveProduction;
}

/**
 * Estimador de coste ÚNICO y compartido (cliente+servidor) de un plano: usa el proveedor/modelo
 * EFECTIVO del plano (`resolveEffectiveProduction`), el precio por segundo o de catálogo del modelo
 * (consultado en vivo contra `caps`), y suma el fotograma (0,0336 $, Nano Banana 3 vía Wiro) SOLO si
 * hace falta componerlo: el modo lo requiere, el plano no tiene ya uno fijado, y no está encadenado
 * ("continue", que reutiliza el último fotograma del clip anterior sin componer uno nuevo).
 */
export function estimateShotCost(shot: Shot, graph: Pick<SeriesGraph, "series">, caps: AllProviderCaps | null): ShotCostEstimate {
  const effective = resolveEffectiveProduction(shot, graph.series);
  const modelCaps = resolveVideoModelCaps(caps, effective.provider, effective.model || null);
  const duration = shot.duration_seconds || 5;
  // Modelos de transporte directo (xai_direct/imagerouter/wiro_direct) no están en el catálogo de
  // Vulcano (`caps`): si no hay precio ahí, se prueba el precio por segundo del registro R2V (solo
  // cuando está confirmado, ver `R2VModelEntry.pricePerSecond`/`verified` en `r2v/registry.ts`).
  // Precio por segundo de la resolución EFECTIVA del plano si está medido (480p suele costar menos de la
  // mitad que 720p: con un único precio, el de 720p, la estimación salía más del doble de lo real).
  const byRes = modelCaps?.cost_per_second_by_resolution ?? null;
  const resKey = effective.resolution ? Object.keys(byRes ?? {}).find((k) => k.toLowerCase() === String(effective.resolution).toLowerCase()) : undefined;
  const perSecond = resKey != null ? byRes![resKey] : (modelCaps?.cost_per_second ?? null);
  const r2vPricePerSecond =
    modelCaps?.catalog_cost == null && perSecond == null
      ? (findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model })?.pricePerSecond ?? null)
      : null;
  const videoCost =
    modelCaps?.catalog_cost != null
      ? modelCaps.catalog_cost
      : perSecond != null
        ? perSecond * duration
        : r2vPricePerSecond != null
          ? r2vPricePerSecond * duration
          : null;

  // Solo se cobra el fotograma si hay que COMPONERLO (Omni Reference en un corte con un modelo sin
  // referencias) y el plano no tiene ya uno. Start & end frame usa las imágenes elegidas: no compone.
  const framePlan = planClipFrames(shot, {
    modelCaps,
    provider: effective.provider,
    model: effective.model,
    hasReferences: shotHasMentionReferences(shot, graph as Partial<SeriesGraph>),
    memoryCompose: "nodes" in graph && "shots" in graph ? composesFromMemory(graph as SeriesGraph, shot) : false,
  });
  const needsFrameCost = framePlan.composeFrame && !shot.start_frame_url;
  const frameCost = needsFrameCost ? FRAME_IMAGE_COST_USD : 0;

  return {
    cost_usd: videoCost != null ? videoCost + frameCost : null,
    video_cost_usd: videoCost,
    frame_cost_usd: frameCost,
    unknown_price: videoCost == null,
    effective,
  };
}

export type ShotJobData = {
  kind: "image" | "video";
  shot_id: string;
  node_id: string;
  provider: string | null;
  model: string | null;
  payload: Record<string, unknown>;
};

/** Ajustes del plano (si se omiten, se toman de los campos guardados del shot). */
export interface ShotJobSettings {
  provider?: string;
  model?: string;
  resolution?: string;
  generation_mode?: GenerationMode;
  duration_seconds?: number;
  aspect_ratio?: string;
}

const NO_TEXT_SUFFIX = "\n\n(No subtitles, no captions, no on-screen text or words, no watermark.)";

/**
 * Prompt de VÍDEO de la ruta sin referencias (modelos sin entrada R2V, p. ej. Kling 4.5 Preview): los
 * `@alias` se cambian por el nombre del elemento (el modelo no recibe sus imágenes, y un `@patio` crudo
 * se confunde con la sintaxis `@image_1` de algunos modelos) y se añaden las líneas de diálogo del plano
 * con su idioma y la voz descrita en la ficha (sin esto el clip salía mudo). Los modelos con referencias
 * no usan este texto: el compilador R2V construye el suyo.
 */
function legacyVideoText(shot: Shot, graph: SeriesGraph, actionText: string): string {
  const names = new Map<string, string>();
  for (const e of [...(graph.characters ?? []), ...(graph.locations ?? []), ...(graph.props ?? [])] as { alias?: string | null; name: string }[]) {
    if (e.alias) names.set(e.alias.toLowerCase(), e.name);
  }
  const text = actionText.replace(/@([a-z][a-z0-9_]*)/gi, (full, a: string) => names.get(a.toLowerCase()) ?? full);
  const lines = (graph.lines ?? []).filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  if (lines.length === 0) return text;
  const parts: string[] = [];
  const speakers: Character[] = [];
  for (const l of lines) {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) ?? null : null;
    if (c && !speakers.includes(c)) speakers.push(c);
    const narration = l.kind === "narration" || c?.kind === "narrator";
    parts.push(narration ? `Narration (voice-over): "${l.text}"` : `${c?.name ?? l.speaker ?? "Someone"} says: "${l.text}"`);
  }
  parts.push(`Natural dialogue in ${languagePhraseForCode(graph.series.language)}.`);
  for (const c of speakers) {
    const desc = c.voice?.description || c.voice_description;
    if (desc) parts.push(`${c.name}'s voice: ${desc.replace(/\.$/, "")}.`);
  }
  return `${text} ${parts.join(" ")}`;
}

/**
 * Prompt VISUAL del fotograma: quita el DIÁLOGO hablado de la descripción. El guion anota el habla
 * como "...mueve los labios y dice/grita/susurra ... con lip-sync: {la frase}" (y a veces solo `{…}`).
 * Eso vale para el VÍDEO (lip-sync), pero en la IMAGEN el modelo lo pinta como subtítulo quemado en
 * el fotograma. Aquí eliminamos la cláusula de habla y el contenido entre llaves para que el
 * fotograma sea solo lo que se VE. La narración en voz en off ("Voz en off: …", sin llaves) también
 * se recorta porque no es nada visible.
 */
export function frameVisualPrompt(description: string): string {
  let d = description ?? "";
  // "Mueve los labios y (dice|grita|...) ... : {la frase}"  → fuera entero
  d = d.replace(/[^.¡!?]*mueve los labios[^:{]*:?\s*\{[^}]*\}/gi, "");
  // "Voz en off (…): \"…\"" o "V.O.: \"…\""  → fuera (no es visible)
  d = d.replace(/\b(voz en off|v\.?\s*o\.?)\b[^:.]*:\s*["“][^"”]*["”]/gi, "");
  // Cualquier resto entre llaves
  d = d.replace(/\{[^}]*\}/g, "");
  // Limpieza de espacios/puntuación sobrante
  return d.replace(/\s{2,}/g, " ").replace(/\s+([.,])/g, "$1").trim();
}

/**
 * Modelo por defecto para componer el FOTOGRAMA (i2i). nano-banana-3 (Wiro) fusiona varias
 * referencias de identidad (cara + localización + objetos) con alta fidelidad y respeta el 9:16,
 * a diferencia de Grok (parecido medio e ignora el ratio) o FLUX Kontext (duplica u omite sujetos).
 * Solo se usa cuando el plano tiene al menos una referencia https; sin referencias el fotograma se
 * cae a TextToImage con Grok (el modelo base de VulcanoImageProvider).
 */
const FRAME_IMAGE_MODEL = {
  vulcano_provider: "wiroai",
  model: "wiroai_dynamic", // alias del router (va en config.model)
  router_model: "google/nano-banana-3", // modelo real (owner/slug) que Wiro espera en `model`
  resolution: "2K", // Wiro exige resolution ∈ {1K,2K,4K,8K} para imagen
  catalog_cost: FRAME_IMAGE_COST_USD,
} as const;

/**
 * Fotograma de partida desde la MEMORIA DE LA ESCENA (rama v5_memoria; mismo prompt que la prueba de E1 S3 con
 * Muse, que mantuvo el guante en la misma mano en los 3 planos). Referencias, en orden: el plató (el propio de
 * la escena o la hoja de la localización), la ficha de cada personaje en cuadro (por vestuario), la hoja de los
 * objetos que llevan según la memoria y, si un plano anterior de la escena tiene el mismo encuadre, su
 * fotograma (solo para el encuadre). El prompt es el INSTANTE inicial: encuadre + estado de inicio, no la acción.
 */
export function memoryFrameJob(graph: SeriesGraph, node: StoryNode, shot: Shot): { prompt: string; urls: string[] } | null {
  const mem = sceneMemoryFor(graph, shot);
  if (!mem) return null;
  const urls: string[] = [];
  const lines: string[] = [];
  const tag = (u: string) => {
    const i = urls.indexOf(u);
    if (i >= 0) return `Image ${i + 1}`;
    urls.push(u);
    return `Image ${urls.length}`;
  };
  // Plató.
  const locId = shot.location_id ?? node.location_id ?? null;
  const loc = locId ? graph.locations.find((l) => l.id === locId) : null;
  const setUrl = mem.set_image_url || (loc ? locationRefImage(loc) : null);
  const placeName = loc?.name ?? "the place";
  if (setUrl) lines.push(memorySetLine(tag(setUrl), placeName, mem, graph, true));
  else lines.push(`${placeName}: ${sentence(aliasesToNames(mem.layout, graph))}`);
  lines.push(`Camera axis: ${memoryAxis(mem, graph)}`);
  // Personajes en cuadro (una hoja por vestuario del plano; la por defecto si el vestuario no tiene hoja).
  const onScreen = memoryOnScreen(graph, shot);
  const who: string[] = [];
  for (const c of onScreen) {
    const look = shotLooksFor(shot, c.id)[0];
    const url = (look ? characterLookSheet(c, look) : null) ?? characterRefImage(c);
    who.push(memoryCharacterLine(url ? tag(url) : null, c, mem, graph, look));
  }
  // Objetos de la memoria (con su mano por posición en pantalla).
  for (const { owner, prop } of memoryPropsOnScreen(mem, onScreen)) {
    const p = prop.ref ? graph.props.find((x) => x.alias?.toLowerCase() === prop.ref!.replace(/^@/, "").toLowerCase()) : null;
    const url = p ? p.sheet_url || p.image_url || null : null;
    who.push(memoryPropLine(url ? tag(url) : null, owner, prop, graph));
  }
  // Otros objetos fijados en el plano que la memoria no recoge.
  for (const pid of (shot.prop_ids ?? []).slice(0, MAX_PROP_REFS_PER_SHOT)) {
    const p = graph.props.find((x) => x.id === pid);
    const url = p ? p.sheet_url || p.image_url || null : null;
    if (p && url && !urls.includes(url)) who.push(`${tag(url)} is ${p.name}: the same shape, size, colours and materials.`);
  }
  if (who.length) lines.push(`${who.join(" ")} From each reference use only the person, place or object, never its background, views or labels.`);
  const h = heightsSentence(onScreen);
  if (h) lines.push(h);
  // Encuadre (y el fotograma de un plano anterior con el mismo encuadre, solo como guía de cámara).
  const framing = memoryFraming(shot, graph) ?? sentence(frameVisualPrompt(aliasesToNames(shot.description ?? "", graph)));
  const same = sameFramingFrame(graph, shot);
  const sameSentence = same ? ` Use ${tag(same)} only as the framing and layout reference of this shot (same camera, same room), not for the poses.` : "";
  const ratio = shot.aspect_ratio ?? graph.series.production_settings?.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16";
  const style = graph.series.visual_style_spec?.medium?.trim() || seriesVisualStyleText(graph.series)?.split(/(?<=\.)\s/)[0] || "photoreal film still";
  const start = memoryStartText(graph, shot, mem);
  const prompt = [
    `Vertical ${ratio} film still, the FIRST frame of a shot. Style: ${sentence(style)} Shot: ${framing}${sameSentence}`,
    "Keep exactly this framing: in a medium shot or a close-up the room is cropped, and whatever falls outside the frame is not visible.",
    ...lines,
    start ? `Exactly this moment: ${start}` : null,
    "No text, no subtitles.",
  ].filter(Boolean).join("\n");
  return { prompt, urls };
}

/**
 * Construye el payload de un job de generación (imagen/vídeo) de un plano. Centraliza el mapeo
 * ajustes → payload de Vulcano para que el editor de plano y la generación en lote del episodio
 * produzcan exactamente lo mismo. Usa `settings` si se pasan (p. ej. el estado local del editor);
 * si no, los campos guardados del shot.
 */
export function buildShotJobData(
  kind: "image" | "video",
  opts: { shot: Shot; graph: SeriesGraph; caps: AllProviderCaps | null; uploads?: SceneRef[]; settings?: ShotJobSettings },
): ShotJobData {
  const { shot, graph, caps, uploads = [], settings = {} } = opts;
  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;

  // Ajustes de producción de VÍDEO: plano (único dueño) > serie (`production_settings`, solo como
  // fallback de planos antiguos sin esos campos). Solo se usan como fallback del plano para el kind
  // "video": para "image" seguirían siendo el modelo de vídeo (no tiene sentido ahí) y rompería el
  // fotograma compuesto (que por defecto usa Nano Banana vía Wiro, no el proveedor de vídeo del plano).
  const ps = graph.series.production_settings ?? null;
  const psForVideo = kind === "video" ? ps : null;

  const provider = settings.provider ?? shot.provider ?? psForVideo?.provider ?? "grok";
  const model = settings.model ?? shot.model ?? psForVideo?.model ?? "";
  const resolution = settings.resolution ?? shot.resolution ?? psForVideo?.resolution ?? "720p";
  const generationMode = settings.generation_mode ?? shot.generation_mode ?? "i2v";
  const rawDurationSeconds = settings.duration_seconds ?? shot.duration_seconds ?? 5;

  const modelCaps = resolveVideoModelCaps(caps, provider, model || null);
  const vulcanoModel = modelCaps?.vulcano_model ?? (model || null);
  // Recorta la duración a los límites del modelo EFECTIVO (consultados en vivo, no el snapshot de la
  // serie): si el plano eligió otro modelo, sus propios límites mandan. Solo aplica a vídeo: la
  // duración de un fotograma no tiene límites de modelo.
  const effectiveLimits = kind === "video" ? resolveEffectiveModelLimits(caps, { provider, model }, ps?.model_limits) : null;
  const durationSeconds = kind === "video" ? clampDuration(rawDurationSeconds, effectiveLimits) : rawDurationSeconds;
  const aspectRatio = settings.aspect_ratio ?? shot.aspect_ratio ?? ps?.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16";

  const refsList = node ? collectShotReferences(graph, node, shot, uploads) : [];
  const httpsRefs = Array.from(
    new Set(
      [...refsList.map((r) => r.url), ...(shot.reference_image_urls ?? [])].filter(
        (u): u is string => typeof u === "string" && u.startsWith("https://"),
      ),
    ),
  );

  // Leyenda de las referencias para el fotograma: Nano Banana recibe las imágenes sin nombre, así que
  // se le dice cuál es cuál, qué vestuario lleva cada personaje (y en qué orden si se transforma) y
  // su rasgo distintivo. Va en el mismo orden que `httpsRefs`.
  const refByUrl = new Map(refsList.map((r) => [r.url, r]));
  const legendLines = httpsRefs.map((u, idx) => {
    const r = refByUrl.get(u);
    return `Image ${idx + 1}${r ? ` — ${r.label}` : ""}${r?.note ? `: ${r.note}` : ""}`;
  });
  const refsLegend = kind === "image" && legendLines.length ? `\n\nReference images, in order:\n${legendLines.join("\n")}` : "";

  // Fotograma multi-referencia: cuando es imagen y hay al menos una referencia https, usa el modelo
  // por defecto del fotograma (nano-banana vía Wiro); si no, se mantiene Grok (y TextToImage si no hay refs).
  const frame = kind === "image" && (httpsRefs.length > 0 || composesFromMemory(graph, shot)) ? FRAME_IMAGE_MODEL : null;

  const imageProvider = frame ? frame.vulcano_provider : provider === "auto" ? null : provider;
  const imageModel = frame ? frame.model : model || null;

  // Anclaje de época/vestuario/estética de TODA la serie: se añade a cada prompt para que la IA no
  // "modernice" ropa, atrezo ni escenario (p. ej. una boda romana saliendo como boda actual). Las
  // referencias de imagen fijan las CARAS; este texto fija el MUNDO. Si hay ficha estructurada
  // (`visual_style_spec`), se prefiere sobre el texto ya compilado (`visual_style`): puede estar más
  // al día. Si no hay ficha, `visual_style` (el texto que compila `set_visual_style`) sigue igual.
  const visualStyleText = seriesVisualStyleText(graph.series);
  const styleSuffix = visualStyleText ? `\n\nEstilo visual (obligatorio): ${visualStyleText}` : "";
  // Plano anterior dentro del nodo (para el encadenado). El antiguo «contexto de la escena» (continuity
  // del nodo / context del plano) se quitó el 17-12-2026: el compilador Omni Reference no lo usaba y la
  // descripción de cada clip ya lleva el lugar y la luz.
  const orderedNodeShots = node ? graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index) : [];
  const myIdx = orderedNodeShots.findIndex((s) => s.id === shot.id);
  const prevShot = myIdx > 0 ? orderedNodeShots[myIdx - 1] : null;

  // Banda sonora del clip (solo vídeo): música personalizada del plano, ajuste de la serie, o ninguna.
  const soundtrackSuffix = kind === "video" ? `\n\n${buildSoundtrackClause(shot, graph.series)}` : "";

  // Encadenado ("clips encadenados", contrato fijado en la sección 5): un clip "continue" cuyo plano
  // anterior aún no tiene fotograma final (`start_frame_url` todavía sin fijar por `applyContinuity`)
  // se encola SIN fotograma propio; el tick (`/api/jobs/tick`) espera a que el anterior tenga
  // `last_frame_url` y entonces inyecta ese fotograma como inicial. Si el plano ya tiene
  // `start_frame_url` (p. ej. la cadena ya avanzó o se regenera un clip suelto), se manda tal cual.
  //
  // Modo del clip (Omni Reference / Start & end frame, ver `planClipFrames`): decide qué fotograma
  // inicial lleva el vídeo y, en Start & end frame, el final (`last_frame`, como lo pide Vulcano).
  const memoryCompose = composesFromMemory(graph, { ...shot, generation_mode: generationMode });
  const framePlan = planClipFrames(
    { ...shot, generation_mode: generationMode },
    { modelCaps, provider, model, hasPreviousShot: !!prevShot, hasReferences: shotHasMentionReferences(shot, graph), memoryCompose },
  );
  // `frame_source` le dice al motor de jobs (`jobs/submit.ts`) si puede recoger el fotograma guardado
  // del plano: solo cuando se compone ("composed") o se encadena ("previous"); nunca en un corte de
  // Omni Reference con referencias (iría solo con ellas) ni en Start & end frame (va la imagen elegida).
  // "scene_memory": fotograma compuesto desde la memoria de la escena; el envío lo pone como PRIMER fotograma
  // detrás de las referencias (Muse: `in_refs`), no en `image` como el compuesto de los modelos sin referencias.
  const frameSource: "composed" | "previous" | "user" | "none" | "scene_memory" =
    framePlan.mode === "first_last"
      ? framePlan.fromPreviousShot ? "previous" : "user"
      : memoryCompose ? "scene_memory" : framePlan.fromPreviousShot ? "previous" : framePlan.composeFrame ? "composed" : "none";
  // Fotograma de la memoria: referencias y prompt propios (plató, fichas, objetos y la mano en pantalla).
  const memoryFrame = kind === "image" && memoryCompose && node ? memoryFrameJob(graph, node, shot) : null;
  const videoFrameUrl =
    framePlan.mode === "first_last"
      ? framePlan.startFrameUrl
      : frameSource === "none" ? null : (shot.start_frame_url ?? null);
  const dependsOnShotId =
    kind === "video" && framePlan.fromPreviousShot && prevShot && !videoFrameUrl ? prevShot.id : null;

  return {
    kind,
    shot_id: shot.id,
    node_id: shot.node_id,
    provider: kind === "video" ? (provider === "auto" ? null : provider) : imageProvider,
    model: kind === "video" ? vulcanoModel : imageModel,
    payload: {
      prompt:
        memoryFrame
          ? memoryFrame.prompt
          : kind === "image"
          ? `${shot.frame_prompt ?? frameVisualPrompt(shot.description ?? "")}${refsLegend}${styleSuffix}${NO_TEXT_SUFFIX}`
          : `${legacyVideoText(shot, graph, buildShotActionText(shot))}${styleSuffix}${soundtrackSuffix}`,
      generation_mode: kind === "video" ? framePlan.mode : generationMode,
      // `frame_image_url` es el campo de TRANSPORTE del job (el proveedor lo envía como `image`); el
      // del plano es `start_frame_url`.
      // Memoria: nunca editar un fotograma anterior (nano-banana editaría esa imagen e ignoraría las fichas).
      frame_image_url: kind === "video" ? videoFrameUrl : memoryFrame ? null : shot.start_frame_url,
      // Imagen: "scene_memory" pide al envío rehacer el prompt con el grafo de ese momento (el fotograma de un
      // plano anterior con el mismo encuadre puede no existir aún al encolar).
      frame_source: kind === "video" ? frameSource : memoryFrame ? "scene_memory" : undefined,
      // Start & end frame: imagen final (clave `last_frame` de ImageToVideo en Vulcano).
      last_frame: kind === "video" && framePlan.mode === "first_last" ? framePlan.endFrameUrl : undefined,
      last_frame_url: shot.last_frame_url,
      depends_on_shot_id: dependsOnShotId,
      reference_image_urls: memoryFrame ? memoryFrame.urls : httpsRefs,
      reference_audio_urls: shot.reference_audio_urls,
      duration_seconds: durationSeconds,
      resolution: frame ? frame.resolution : resolution,
      aspect_ratio: aspectRatio,
      // Vídeo: pide audio nativo (música/diálogo) al modelo. Grok lo ignora; los routers con sonido
      // (minimax/h3, kandinsky-video…) lo producen. Irrelevante en imagen.
      generate_audio: kind === "video" ? true : undefined,
      model: kind === "video" ? vulcanoModel : imageModel,
      vulcano_provider: kind === "video" ? (modelCaps?.vulcano_provider ?? null) : frame ? frame.vulcano_provider : null,
      router_model: kind === "video" ? (modelCaps?.router_model ?? null) : frame ? frame.router_model : null,
      catalog_cost: kind === "video" ? (modelCaps?.catalog_cost ?? null) : frame ? frame.catalog_cost : null,
    },
  };
}
