/**
 * Compilación del "guion técnico" de una escena para la generación de vídeo.
 *
 * La fuente de verdad sigue siendo la estructura (serie, nodo, planos, personajes,
 * localizaciones). De ahí ensamblamos el prompt que se manda al provider — leyenda de
 * referencias ("Image N = …") + beats con timecodes + reglas de idioma — igual que el
 * guion técnico de Buzzy, pero generado automáticamente.
 */
import type { SeriesGraph, StoryNode, Shot, GenerationMode, DialogueLine } from "@/lib/types";
import type { ProviderCapabilities, ModelCapabilities } from "@/lib/providers/types";

export interface SceneRef {
  label: string;
  url: string;
  kind: "character" | "location" | "object" | "upload";
  note?: string;
}

const CHAR_NOTE = "Use the face, hair and clothes. Do not use the white background or the multi-view sheet.";
const LOC_NOTE = "Use the place and its light. Do not use the nine-grid or the angle labels.";
const OBJ_NOTE = "Use the object. Do not use the white background or the four-view sheet.";

/** Imágenes de referencia que aparecen en la escena: personajes, localización, objetos y subidas. */
export function collectSceneReferences(graph: SeriesGraph, node: StoryNode, uploads: SceneRef[] = []): SceneRef[] {
  const refs: SceneRef[] = [];
  const seen = new Set<string>();
  const add = (r: SceneRef) => { if (r.url && !seen.has(r.url)) { seen.add(r.url); refs.push(r); } };

  // Personajes que aparecen en la escena (por diálogos o por planos). Fallback: todos los que tienen imagen.
  const shotsOfNode = graph.shots.filter((s) => s.node_id === node.id);
  const charIds = new Set<string>([
    ...graph.lines.filter((l) => l.node_id === node.id && l.character_id).map((l) => l.character_id as string),
    ...shotsOfNode.flatMap((s) => s.character_ids ?? []),
  ]);
  let chars = graph.characters.filter((c) => charIds.has(c.id) && c.base_image_url);
  if (chars.length === 0) chars = graph.characters.filter((c) => c.base_image_url);
  for (const c of chars) add({ label: c.name, url: c.base_image_url as string, kind: "character", note: CHAR_NOTE });

  // Localización de la escena (imagen base + ángulos/assets adicionales de la misma localización).
  const loc = node.location_id ? graph.locations.find((l) => l.id === node.location_id) : null;
  if (loc?.image_url) add({ label: loc.name, url: loc.image_url, kind: "location", note: LOC_NOTE });
  for (const u of loc?.ref_image_urls ?? []) add({ label: `${loc!.name} (ángulo)`, url: u, kind: "location", note: LOC_NOTE });

  // Objetos / referencias sueltas que ya traen los planos.
  for (const s of shotsOfNode) for (const u of s.reference_image_urls ?? []) add({ label: "objeto/referencia", url: u, kind: "object", note: OBJ_NOTE });

  // Subidas manuales de esta sesión.
  for (const u of uploads) add(u);

  return refs;
}

/** Duración total de la escena (suma de planos; 10s si no hay planos). */
export function sceneDurationSecs(shots: Shot[]): number {
  const total = shots.reduce((acc, s) => acc + (s.duration_seconds || 0), 0);
  return total > 0 ? total : 10;
}

/**
 * Modo sugerido (solo valor por defecto; el usuario SIEMPRE puede cambiarlo en el selector).
 * Tener N referencias no implica un modo: 2 imágenes pueden ser Omni o Start&end según decida el usuario.
 * - ≥2 → Omni Reference (r2v); 1 → imagen inicial (i2v); 0 → solo texto (t2v).
 */
export function suggestedMode(refCount: number): GenerationMode {
  if (refCount >= 2) return "r2v";
  if (refCount === 1) return "i2v";
  return "t2v";
}

/** Línea del prompt que explica al provider qué hace el modo elegido con las referencias. */
export function modeClause(mode: GenerationMode, refCount: number): string {
  switch (mode) {
    case "r2v":
      return refCount > 0
        ? `All ${refCount} reference images (Image 1..${refCount}) are sent as visual references; keep faces, wardrobe, objects and places consistent with them.`
        : "Omni Reference mode: attach reference images to anchor identity (none attached yet).";
    case "first_last":
      return "Start & end frame mode: the clip STARTS on Image 1 (first frame) and ENDS on Image 2 (last frame), interpolating the motion between them.";
    case "i2v":
      return "The clip starts from Image 1 as the initial frame.";
    case "t2v":
    default:
      return "";
  }
}

/** Etiqueta legible de cada modo. */
export const MODE_LABELS: Record<GenerationMode, string> = {
  r2v: "Omni Reference",
  first_last: "Start & end frame",
  i2v: "Imagen inicial",
  t2v: "Solo texto",
};

/** Ensambla el guion técnico (lo que se manda al provider), incluyendo la cláusula del modo elegido. */
export function buildTechnicalPrompt(graph: SeriesGraph, node: StoryNode, refs: SceneRef[], mode: GenerationMode): string {
  const s = graph.series;
  const shots = graph.shots.filter((sh) => sh.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const out: string[] = [];

  // Preámbulo de estilo (anclado a género/tono).
  const genre = s.genre ? ` ${s.genre}.` : "";
  const tone = s.tone ? ` Tone: ${s.tone}.` : "";
  out.push(
    `Soft photoreal drama still, live-action photography, cinematic soft light, shallow depth of field, ` +
      `natural matte skin, fine film grain, eye-level 35mm framing.${genre}${tone} ${s.aspect_ratio || "9:16"}.`,
  );

  // Leyenda de referencias.
  refs.forEach((r, i) => out.push(`Image ${i + 1} = ${r.label}. ${r.note ?? "Use it as reference."}`));

  // Cláusula del modo elegido (cómo se usan esas referencias).
  const clause = modeClause(mode, refs.length);
  if (clause) out.push(clause);

  // Render de una línea de habla: narración = voz en off (sin lip-sync); diálogo = en pantalla con {} para lip-sync.
  const lineText = (l: DialogueLine): string =>
    l.kind === "narration"
      ? `Voice-over (off-screen narrator, Spanish): "${l.text}"`
      : `${l.speaker || "Character"} (on-screen, speaking Spanish): {${l.text}}`;

  // Beats con timecodes acumulados desde la duración de cada plano; el habla de cada plano va dentro de su beat.
  if (shots.length > 0) {
    let t = 0;
    shots.forEach((sh, i) => {
      const end = t + (sh.duration_seconds || 5);
      const body = sh.motion_prompt || sh.description || sh.frame_prompt || "(sin descripción)";
      out.push(`${i + 1}. [${t}-${end}s] ${sh.shot_type ?? "shot"}: ${body}`);
      const shotLines = graph.lines.filter((l) => l.shot_id === sh.id).sort((a, b) => a.order_index - b.order_index);
      if (shotLines.length) {
        shotLines.forEach((l) => out.push(`   - ${lineText(l)}`));
      } else if (sh.dialogue) {
        out.push(`   - Speaking in Spanish: {${sh.dialogue}}`); // legacy
      }
      t = end;
    });
  } else if (node.script) {
    out.push(node.script);
  }

  // Fallback legacy: líneas del nodo sin asignar a ningún plano (datos anteriores al habla por clip).
  const nodeLines = graph.lines.filter((l) => l.node_id === node.id);
  if (nodeLines.length && !nodeLines.some((l) => l.shot_id)) {
    out.push("Dialogue / narration (scene):");
    [...nodeLines].sort((a, b) => a.order_index - b.order_index).forEach((l) => out.push(`   - ${lineText(l)}`));
  }

  // Reglas de idioma (si la serie es en español) y restricciones de salida.
  if ((s.language || "es-ES").toLowerCase().startsWith("es")) {
    out.push(
      "All actors must speak in Spanish; mouth shapes must match the Spanish syllables inside {} word by word. " +
        "Do not translate, paraphrase or speak English.",
    );
  }
  out.push("Do not add subtitles, written words, or graphic symbols.");
  out.push("No BGM.");

  return out.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Producción POR PLANO (modo montaje): cada clip tiene su propio guion técnico.
// Un modelo con tope de 5-10s no puede generar la escena entera de una vez, así
// que la unidad de producción es el plano y cada uno compila su propio prompt.
// ─────────────────────────────────────────────────────────────────────────────

/** Referencias de identidad que usa un PLANO: sus personajes + localización + objetos del plano + subidas. */
export function collectShotReferences(graph: SeriesGraph, node: StoryNode, shot: Shot, uploads: SceneRef[] = []): SceneRef[] {
  const refs: SceneRef[] = [];
  const seen = new Set<string>();
  const add = (r: SceneRef) => { if (r.url && !seen.has(r.url)) { seen.add(r.url); refs.push(r); } };

  // Personajes del plano. Prioridad: los que fija el plano (character_ids) → los que hablan en el
  // plano → como último recurso, los que aparecen en la escena (para que el modelo SIEMPRE tenga
  // las referencias de identidad del inventario, aunque el director no las haya fijado en el plano).
  const charIds = new Set<string>(shot.character_ids ?? []);
  let chars = graph.characters.filter((c) => charIds.has(c.id) && c.base_image_url);
  if (chars.length === 0) {
    const speakIds = new Set(graph.lines.filter((l) => l.shot_id === shot.id && l.character_id).map((l) => l.character_id as string));
    chars = graph.characters.filter((c) => speakIds.has(c.id) && c.base_image_url);
  }
  if (chars.length === 0) {
    const sceneCharIds = new Set<string>([
      ...graph.lines.filter((l) => l.node_id === node.id && l.character_id).map((l) => l.character_id as string),
      ...graph.shots.filter((sh) => sh.node_id === node.id).flatMap((sh) => sh.character_ids ?? []),
    ]);
    chars = graph.characters.filter((c) => sceneCharIds.has(c.id) && c.base_image_url);
  }
  for (const c of chars) add({ label: c.name, url: c.base_image_url as string, kind: "character", note: CHAR_NOTE });

  // Localización del PLANO: la propia del shot si la fija (p. ej. salón/cocina/sótano dentro de una casa),
  // o la del nodo como fallback. Adjunta su imagen base (+ ángulos) como referencia del LUGAR.
  const locId = shot.location_id ?? node.location_id ?? null;
  const loc = locId ? graph.locations.find((l) => l.id === locId) : null;
  if (loc?.image_url) add({ label: loc.name, url: loc.image_url, kind: "location", note: LOC_NOTE });
  for (const u of loc?.ref_image_urls ?? []) add({ label: `${loc!.name} (ángulo)`, url: u, kind: "location", note: LOC_NOTE });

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
  catalog_cost: 0.0336,
} as const;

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

  const provider = settings.provider ?? shot.provider ?? "grok";
  const model = settings.model ?? shot.model ?? "";
  const resolution = settings.resolution ?? shot.resolution ?? "720p";
  const generationMode = settings.generation_mode ?? shot.generation_mode ?? "i2v";
  const durationSeconds = settings.duration_seconds ?? shot.duration_seconds ?? 5;
  const aspectRatio = settings.aspect_ratio ?? shot.aspect_ratio ?? graph.series.aspect_ratio ?? "9:16";

  const modelCaps = resolveVideoModelCaps(caps, provider, model || null);
  const vulcanoModel = modelCaps?.vulcano_model ?? (model || null);

  const refsList = node ? collectShotReferences(graph, node, shot, uploads) : [];
  const httpsRefs = Array.from(
    new Set(
      [...refsList.map((r) => r.url), ...(shot.reference_image_urls ?? [])].filter(
        (u): u is string => typeof u === "string" && u.startsWith("https://"),
      ),
    ),
  );

  // Fotograma multi-referencia: cuando es imagen y hay al menos una referencia https, usa el modelo
  // por defecto del fotograma (nano-banana vía Wiro); si no, se mantiene Grok (y TextToImage si no hay refs).
  const frame = kind === "image" && httpsRefs.length > 0 ? FRAME_IMAGE_MODEL : null;

  const imageProvider = frame ? frame.vulcano_provider : provider === "auto" ? null : provider;
  const imageModel = frame ? frame.model : model || null;

  // Anclaje de época/vestuario/estética de TODA la serie: se añade a cada prompt para que la IA no
  // "modernice" ropa, atrezo ni escenario (p. ej. una boda romana saliendo como boda actual). Las
  // referencias de imagen fijan las CARAS; este texto fija el MUNDO.
  const styleSuffix = graph.series.visual_style ? `\n\nEstilo visual (obligatorio): ${graph.series.visual_style}` : "";
  // Continuidad POR CONTEXTO. El "contexto efectivo" de un plano es `shot.context` si lo fija (cambia de
  // lugar/hora/luz a propósito) o, si no, la continuidad del nodo (el contexto dominante de la escena).
  // Dos planos consecutivos con el MISMO contexto efectivo pertenecen a la misma escena: aunque cambie el
  // encuadre, deben verse en el mismo lugar, con el mismo vestuario y la acción enlazada con el plano
  // anterior. Un plano con contexto distinto es una escena nueva y no se fuerza a parecerse a los anteriores.
  const effCtx = (s: Shot | null | undefined) => (s ? (s.context ?? node?.continuity ?? null) : null);
  const contextText = effCtx(shot);
  // ¿El plano anterior (por orden, dentro del nodo) comparte contexto? → es continuación de la misma escena.
  // La comparación es TOLERANTE: normaliza mayúsculas, espacios y puntuación/separadores, para que una
  // variación menor de formato en el texto del contexto no rompa la detección de "misma escena". Además, un
  // `transition: "continue"` explícito también marca continuación directa del plano anterior.
  const normCtx = (t: string | null) =>
    (t ?? "").toLowerCase().replace(/[.,;·—\-\s]+/g, " ").trim();
  const orderedNodeShots = node ? graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index) : [];
  const myIdx = orderedNodeShots.findIndex((s) => s.id === shot.id);
  const prevShot = myIdx > 0 ? orderedNodeShots[myIdx - 1] : null;
  const continuesPrev = !!contextText && prevShot != null && normCtx(effCtx(prevShot)) === normCtx(contextText);
  const continuitySuffix = contextText
    ? `\n\nContexto de la escena (localización, hora, luz, vestuario — mantener coherente dentro de este contexto): ${contextText}` +
      (continuesPrev
        ? `\nEste plano CONTINÚA la misma escena que el plano anterior: mismo lugar, mismo vestuario y la acción enlaza directamente con lo que acababa de ocurrir (aunque cambie el encuadre o el tipo de plano).`
        : "")
    : "";

  return {
    kind,
    shot_id: shot.id,
    node_id: shot.node_id,
    provider: kind === "video" ? (provider === "auto" ? null : provider) : imageProvider,
    model: kind === "video" ? vulcanoModel : imageModel,
    payload: {
      prompt:
        kind === "image"
          ? `${shot.frame_prompt ?? frameVisualPrompt(shot.description ?? "")}${continuitySuffix}${styleSuffix}${NO_TEXT_SUFFIX}`
          : `${buildShotPrompt(shot)}${continuitySuffix}${styleSuffix}`,
      generation_mode: generationMode,
      frame_image_url: shot.frame_image_url,
      last_frame_url: shot.last_frame_url,
      reference_image_urls: httpsRefs,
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
