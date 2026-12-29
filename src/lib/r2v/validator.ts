/**
 * Validaciones DETERMINISTAS de R2V: ninguna función de aquí llama a un proveedor ni al repositorio;
 * reciben el `SeriesGraph` ya cargado. Las usa el compilador (`compiler.ts`), la tool `generate_shot`
 * del Director (para avisar/pedir confirmación) y la checklist (`get_series_checklist`,
 * `planos.voz_sin_referencia`) — por eso las firmas son estables, no cambiarlas sin avisar a esos
 * consumidores.
 */
import type { Character, Shot, StoryNode, SeriesGraph } from "@/lib/types";
import { extractMentions, collectAliases, type AliasedElement } from "@/lib/elements/alias";
import { characterRefImage, locationRefImage, shotLooksFor, characterLookSheet, isDefaultLook } from "@/lib/production";
import { defaultFirstFrameMode, getR2VModel, transportForModel, providerIdForTransport, type R2VRefRule } from "@/lib/r2v/registry";

export type VoiceIssueReason = "model_no_audio_refs" | "no_voice_for_provider";

export interface VoiceIssue {
  character_id: string;
  character_name: string;
  reason: VoiceIssueReason;
}

export interface VoiceCheckResult {
  ok: boolean;
  modelAcceptsAudioRefs: boolean;
  issues: VoiceIssue[];
}

/**
 * Comprueba si los personajes que hablan en un plano tienen una referencia de voz utilizable por el
 * modelo elegido. "Utilizable" depende de `R2VModelEntry.audio.format`: `voice_id` exige
 * `voice.voice_ids[providerId]`; `url`/`base64` exige `voice.sample_url`. Nunca falla por falta de
 * modelo o de reglas de audio: en ese caso `modelAcceptsAudioRefs=false` y, si hay hablantes, se
 * listan como `model_no_audio_refs` (no se adjunta nada; `compiler.ts` cae a describir la voz en
 * texto, nunca en silencio).
 */
export function checkVoiceReferences(opts: {
  modelId: string;
  speakers: Pick<Character, "id" | "name" | "voice">[];
}): VoiceCheckResult {
  const { modelId, speakers } = opts;
  const model = getR2VModel(modelId);
  const audioRule = model?.audio ?? null;

  if (!audioRule) {
    return {
      ok: speakers.length === 0,
      modelAcceptsAudioRefs: false,
      issues: speakers.map((s) => ({ character_id: s.id, character_name: s.name, reason: "model_no_audio_refs" as const })),
    };
  }

  const providerId = providerIdForTransport(transportForModel(model!));
  const issues: VoiceIssue[] = [];
  for (const s of speakers) {
    const voice = s.voice ?? null;
    const usable =
      audioRule.format === "voice_id" ? !!voice?.voice_ids?.[providerId] : !!voice?.sample_url;
    if (!usable) issues.push({ character_id: s.id, character_name: s.name, reason: "no_voice_for_provider" });
  }
  return { ok: issues.length === 0, modelAcceptsAudioRefs: true, issues };
}

export type ReferencePlanKind = "character" | "location" | "prop";

export interface ReferencePlanItem {
  tag: string | null;
  alias: string | null;
  kind: ReferencePlanKind;
  label: string;
  look?: string | null;
  url: string | null;
  /** Transformación en el plano (dos vestuarios): «before» = la hoja con la que empieza, «after» = la del final. */
  phase?: "before" | "after" | null;
}

export interface ReferencePlanWarning {
  code: string;
  message: string;
}

export interface ReferencePlan {
  items: ReferencePlanItem[];
  /** Avisos SUAVES: el payload resultante sigue siendo utilizable tal cual (p. ej. una transformación de vestuario sin par antes/después, o el desplazamiento de etiqueta del fotograma inicial). */
  warnings: ReferencePlanWarning[];
  /**
   * Avisos DUROS: el payload quedaría incompleto o incorrecto si se envía tal cual (una referencia
   * que el guion pide y no se puede anclar — alias desconocido o sin hoja todavía — o, en
   * `compiler.ts`, una petición explícita de voz por referencia que no se pudo honrar). Quien someta
   * el job (`jobs/engine.ts`, fuera de este módulo) debe tratar esto como fallo de envío
   * (`error_code:"blocked"`), no como una generación degradada silenciosa.
   */
  blockers: ReferencePlanWarning[];
}

/** Códigos de `ReferencePlanWarning` que son bloqueo duro (ver `ReferencePlan.blockers`). */
const HARD_BLOCKER_CODES = new Set(["missing_sheet", "unknown_alias"]);

/** Reparte una lista de avisos en {warnings, blockers} según su `code` (`HARD_BLOCKER_CODES`). */
export function splitWarnings(all: ReferencePlanWarning[]): { warnings: ReferencePlanWarning[]; blockers: ReferencePlanWarning[] } {
  const warnings = all.filter((w) => !HARD_BLOCKER_CODES.has(w.code));
  const blockers = all.filter((w) => HARD_BLOCKER_CODES.has(w.code));
  return { warnings, blockers };
}

/**
 * Menciones + lo que el plano tiene FIJADO y la descripción no nombra con @: su localización
 * (`shot.location_id`, delante de los objetos) y sus objetos (`shot.prop_ids`, al final).
 * El lugar siempre está en cuadro (es el decorado) y los objetos fijados «aparecen en este plano»: sin su
 * imagen el modelo los inventa. Pasó en el E1 (22-12-2026): 12 de 27 planos, casi todos primeros planos con
 * «la forja» sin @, salieron sin la ficha del lugar (el plano 19 parecía rodado al aire libre tras un plano
 * dentro de la forja), y el plano 25 sin la del medallón. Los PERSONAJES fijados sin nombrar siguen sin
 * adjuntarse (decisión del 20-12-2026: no se habla de quien no sale).
 */
export function withShotLocation(graph: SeriesGraph, shot: Shot, mentions: string[]): string[] {
  const out = [...mentions];
  const has = (a: string) => out.some((m) => m.toLowerCase() === a);
  const loc = shot.location_id ? graph.locations.find((l) => l.id === shot.location_id)?.alias?.toLowerCase() : null;
  // El lugar va ANTES del primer objeto: Muse (Wiro) falló 3 de 3 veces con [personaje, objeto, lugar] y
  // nunca con el lugar delante de los objetos (E1, plano 19, 22-12-2026).
  if (loc && !has(loc)) {
    const firstProp = out.findIndex((m) => graph.props.some((p) => p.alias?.toLowerCase() === m.toLowerCase()));
    out.splice(firstProp >= 0 ? firstProp : out.length, 0, loc);
  }
  for (const pid of shot.prop_ids ?? []) {
    const a = graph.props.find((p) => p.id === pid)?.alias?.toLowerCase();
    if (a && !has(a)) out.push(a);
  }
  // Objetos al final, también los nombrados (el plano 19 nombraba @forja después del medallón): mismo orden
  // relativo entre ellos y sin tocar el de personajes y lugares.
  const isProp = (m: string) => graph.props.some((p) => p.alias?.toLowerCase() === m.toLowerCase());
  return [...out.filter((m) => !isProp(m)), ...out.filter(isProp)];
}

/** Texto a escanear en busca de `@menciones`, en orden: descripción del plano + líneas de diálogo del plano. */
function shotMentionText(graph: SeriesGraph, shot: Shot): string {
  const lines = graph.lines
    .filter((l) => l.shot_id === shot.id)
    .sort((a, b) => a.order_index - b.order_index)
    .map((l) => l.text);
  return [shot.description ?? "", ...lines].join("\n");
}

/**
 * Resuelve un alias (ya ubicado en el índice de la serie) a su referencia visual: etiqueta a
 * mostrar, vestuario (si es personaje) y URL de la imagen/hoja. `null` = no debe generar una
 * referencia visual (narrador, o la entidad ya no existe). Compartido por `planShotReferences`
 * (panel del editor) y `compiler.ts` (payload real): así los dos coinciden siempre en qué URL usan.
 */
export function resolveAliasVisual(
  graph: SeriesGraph,
  shot: Shot,
  el: AliasedElement,
): { label: string; look: string | null; url: string | null; wardrobeWarning?: string; after?: { label: string; look: string; url: string | null } } | null {
  if (el.kind === "character") {
    const character = graph.characters.find((c) => c.id === el.id) ?? null;
    if (!character || character.kind === "narrator") return null; // sin retrato/hoja: nunca es referencia visual.
    const looks = shotLooksFor(shot, character.id);
    const look = looks[0] ?? null;
    const url = (look ? characterLookSheet(character, look) : null) ?? characterRefImage(character);
    const label = look && !isDefaultLook(look) ? `${character.name} · ${look}` : character.name;
    // Transformación (29-12-2026, Guardianes): viajan las DOS hojas, la de antes y la de después. Con solo la
    // del final, Muse inventaba la ropa de partida y el cuerpo desaparecía mientras se encajaba la armadura.
    if (looks.length > 1) {
      const endLook = looks[1];
      const endUrl = characterLookSheet(character, endLook);
      const endLabel = isDefaultLook(endLook) ? character.name : `${character.name} · ${endLook}`;
      const wardrobeWarning = endUrl ? undefined : `"${endLabel}" no tiene hoja: la transformación de ${character.name} irá solo con su hoja de partida.`;
      return { label, look, url, wardrobeWarning, after: { label: endLabel, look: endLook, url: endUrl } };
    }
    return { label, look, url };
  }
  if (el.kind === "location") {
    const location = graph.locations.find((l) => l.id === el.id) ?? null;
    if (!location) return null;
    return { label: el.name, look: null, url: locationRefImage(location) };
  }
  const prop = graph.props.find((p) => p.id === el.id) ?? null;
  if (!prop) return null;
  return { label: el.name, look: null, url: prop.sheet_url || prop.image_url || null };
}

/**
 * Construye la lista ordenada de referencias (ya resueltas y etiquetadas) a partir de una lista de
 * menciones `@alias` ya extraída (en orden de primera aparición) y la regla de imagen del modelo.
 * `tagStart` permite desplazar el índice inicial (fotograma inicial de xAI ocupando el índice 0).
 * No hace I/O ni llamadas de red: es la parte común de `planShotReferences` y `compiler.ts`.
 */
export function buildReferenceItems(
  graph: SeriesGraph,
  shot: Shot,
  mentions: string[],
  rule: R2VRefRule,
  tagStart: number = rule.start,
): { items: ReferencePlanItem[]; warnings: ReferencePlanWarning[] } {
  const warnings: ReferencePlanWarning[] = [];
  const aliasIndex = new Map<string, AliasedElement>(collectAliases(graph).map((e) => [e.alias.toLowerCase(), e]));
  const items: ReferencePlanItem[] = [];
  let maxWarned = false;
  // Solo las referencias con URL real ocupan un hueco del array del proveedor (y por tanto un
  // índice/etiqueta); las que no tienen hoja todavía quedan en la lista (para que el editor las
  // muestre) pero con `tag: null`, sin desplazar el índice de las siguientes.
  let assignedCount = 0;

  for (const alias of mentions) {
    const el = aliasIndex.get(alias);
    if (!el) {
      warnings.push({ code: "unknown_alias", message: `El alias "@${alias}" no existe en esta serie (ni personaje, ni localización, ni objeto).` });
      continue;
    }

    const resolved = resolveAliasVisual(graph, shot, el);
    if (!resolved) continue; // narrador o entidad borrada: sin referencia visual.
    if (resolved.wardrobeWarning) warnings.push({ code: "wardrobe_after_sheet_missing", message: resolved.wardrobeWarning });

    if (!resolved.url) {
      warnings.push({ code: "missing_sheet", message: `"${resolved.label}" todavía no tiene imagen/hoja de referencia: este plano se generará sin su identidad visual anclada.` });
      items.push({ tag: null, alias: el.alias, kind: el.kind, label: resolved.label, look: resolved.look, url: null });
      continue;
    }

    if (rule.max != null && assignedCount >= rule.max) {
      if (!maxWarned) {
        warnings.push({ code: "max_refs_exceeded", message: `Este modelo admite como máximo ${rule.max} referencias visuales; el resto de menciones se ignoran.` });
        maxWarned = true;
      }
      items.push({ tag: null, alias: el.alias, kind: el.kind, label: resolved.label, look: resolved.look, url: resolved.url });
      continue;
    }

    const tag = rule.template.replace("{n}", String(assignedCount + tagStart));
    assignedCount++;
    const pair = resolved.after?.url ? resolved.after : null;
    items.push({ tag, alias: el.alias, kind: el.kind, label: resolved.label, look: resolved.look, url: resolved.url, phase: pair ? "before" : null });
    if (pair) {
      const fits = rule.max == null || assignedCount < rule.max;
      const endTag = fits ? rule.template.replace("{n}", String(assignedCount + tagStart)) : null;
      if (fits) assignedCount++;
      items.push({ tag: endTag, alias: el.alias, kind: el.kind, label: pair.label, look: pair.look, url: pair.url, phase: "after" });
    }
  }

  return { items, warnings };
}

/**
 * Lista ordenada (primera aparición) de referencias que el modelo recibirá para este plano, con su
 * etiqueta (`<IMAGE_1>`, `Image 2`…) ya asignada según el registro. La usa tanto `compiler.ts` como
 * el panel "Referencias" del editor de plano (misma función, mismo orden: lo que se ve en el editor
 * es exactamente lo que se compilará).
 */
export function planShotReferences(opts: {
  graph: SeriesGraph;
  node: StoryNode;
  shot: Shot;
  modelId: string;
}): ReferencePlan {
  const { graph, shot, modelId } = opts;
  const warnings: ReferencePlanWarning[] = [];
  const model = getR2VModel(modelId);

  if (!model || !model.image) {
    warnings.push({
      code: "model_no_r2v_support",
      message: "Este modelo no tiene referencias R2V registradas: se usa el flujo normal de un fotograma inicial (i2v), sin referencias múltiples.",
    });
    return { items: [], warnings, blockers: [] }; // caso normal (fallback documentado), nunca un bloqueo.
  }

  if (defaultFirstFrameMode(model) === "image_tagged" && (shot.transition ?? "continue") === "continue") {
    warnings.push({
      code: "first_frame_may_shift_tags",
      message: "Si este plano encadena con el fotograma final del anterior, ese fotograma ocupará el primer índice y las referencias siguientes se desplazan una posición.",
    });
  }

  const mentions = withShotLocation(graph, shot, extractMentions(shotMentionText(graph, shot)));
  const built = buildReferenceItems(graph, shot, mentions, model.image);
  const split = splitWarnings([...warnings, ...built.warnings]);
  return { items: built.items, warnings: split.warnings, blockers: split.blockers };
}
