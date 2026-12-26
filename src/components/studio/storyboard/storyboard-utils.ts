/**
 * Funciones puras de la vista «Storyboard» del episodio (docs/storyboard-visual-y-continuidad.md, sección
 * «Interfaz: el storyboard»): escenas con sus planos, estado de cada imagen aprobable, etiquetas cortas del
 * tipo de plano y del movimiento de cámara, cambios del plano en chips y tramo de la escena en el animático.
 */
import type { DialogueLine, Job, SceneSetup, Shot, ShotState, StoryboardImage, StoryNode, TakeReview } from "@/lib/types";
import { isActiveJobStatus } from "@/lib/types";
import { continuityCase, sceneSetupFor, type ContinuityCase } from "@/lib/storyboard/state";
import type { Tone } from "@/components/ui/primitives";
import { humanize } from "../episode/episode-utils";

/**
 * Coste orientativo de una imagen del storyboard (maestra o fotograma, nano-banana-3 a 2K): el exacto lo da
 * el diálogo. Mismo precio que usa el servidor (`STORYBOARD_IMAGE_COST_USD`, ~0,034 $; observado ~0,05 $).
 */
export const STORYBOARD_IMAGE_USD = 0.04;

/** Una escena del storyboard: su id del guion (o null si los planos no tienen escena), encabezado y planos. */
export interface StoryboardScene {
  /** `ScriptScene.id` ("S3"); null = planos sin escena. */
  id: string | null;
  /** Posición de la escena (0-based) para «Escena N». */
  index: number;
  heading: string | null;
  location_id: string | null;
  setup: SceneSetup | null;
  shots: Shot[];
}

/**
 * Escenas del episodio en orden, con sus planos: las del guion (`script_doc.scenes`) y, si no hay guion
 * estructurado, las que salen de los `scene_id` de los planos. Los planos sin escena conocida van al final.
 */
export function storyboardScenes(node: StoryNode, shots: Shot[]): StoryboardScene[] {
  const ordered = [...shots].sort((a, b) => a.order_index - b.order_index);
  const fromScript = [...(node.script_doc?.scenes ?? [])].sort((a, b) => a.order_index - b.order_index);
  const ids: { id: string; heading: string | null; location_id: string | null }[] = fromScript.length
    ? fromScript.map((s) => ({ id: s.id, heading: s.heading || null, location_id: s.location_id ?? null }))
    : [...new Set(ordered.map((s) => s.scene_id).filter((x): x is string => !!x))].map((id) => ({ id, heading: null, location_id: null }));
  const known = new Set(ids.map((s) => s.id));
  const scenes: StoryboardScene[] = ids.map((s, index) => ({
    id: s.id,
    index,
    heading: s.heading,
    location_id: s.location_id,
    setup: sceneSetupFor(node, s.id),
    shots: ordered.filter((sh) => sh.scene_id === s.id),
  }));
  const loose = ordered.filter((sh) => !sh.scene_id || !known.has(sh.scene_id));
  if (loose.length) scenes.push({ id: null, index: scenes.length, heading: null, location_id: null, setup: null, shots: loose });
  // Una escena del guion sin planos no tiene nada que validar en el storyboard.
  return scenes.filter((s) => s.shots.length > 0);
}

// ───────────────────────── Estado de una imagen aprobable ─────────────────────────

export type ImageStatus = "none" | "generating" | "pending" | "note" | "approved";

export const IMAGE_STATUS: Record<ImageStatus, { label: string; tone: Tone }> = {
  none: { label: "Sin imagen", tone: "neutral" },
  generating: { label: "Generando", tone: "info" },
  pending: { label: "Por aprobar", tone: "primary" },
  note: { label: "Con nota", tone: "warning" },
  approved: { label: "Aprobado", tone: "success" },
};

/** Estado de una maestra o un fotograma: aprobada > con nota (pendiente de rehacer) > generada > sin imagen. */
export function imageStatus(img: StoryboardImage | null | undefined, generating = false): ImageStatus {
  if (generating) return "generating";
  if (img?.url && img.approved_at) return "approved";
  if (img?.notes?.trim()) return "note";
  // El plano cambió después de dibujarla: como una nota, hay que rehacerla (prepare_storyboard).
  if (img?.url && (img as { stale?: boolean | null }).stale) return "note";
  if (img?.url) return "pending";
  return "none";
}

/** ¿Falta generarla (no hay imagen, o hay una nota para rehacerla)? */
export function needsImage(img: StoryboardImage | null | undefined): boolean {
  const st = imageStatus(img);
  return st === "none" || st === "note";
}

/**
 * ¿Hay un trabajo de imagen del storyboard en marcha para este plano o esta maestra? Busca por el destino
 * del trabajo (cualquier entidad de imagen del plano, o una del episodio con la escena en `slot`).
 */
export function storyboardJobActive(jobs: Job[], opts: { shotId?: string; nodeId?: string; sceneId?: string | null }): boolean {
  return jobs.some((j) => {
    if (j.kind !== "image" || !isActiveJobStatus(j.status)) return false;
    const entity = String(j.target?.entity ?? "");
    // Destinos del servidor: { entity: "shot_keyframe", id: shot_id } y { entity: "scene_master", id: node_id, slot: scene_id }.
    if (opts.shotId) return entity === "shot_keyframe" && (j.target?.id === opts.shotId || j.shot_id === opts.shotId);
    if (opts.nodeId && opts.sceneId) return entity === "scene_master" && (j.target?.id === opts.nodeId || j.node_id === opts.nodeId) && j.target?.slot === opts.sceneId;
    return false;
  });
}

// ───────────────────────── Etiquetas del plano ─────────────────────────

const SHOT_TYPES: [RegExp, string, string][] = [
  [/gran plano general|extreme wide|establishing/i, "GPG", "Gran plano general"],
  [/plano general|wide shot|\bwide\b/i, "PG", "Plano general"],
  [/plano americano|medium[- ]wide|knees[- ]up/i, "PA", "Plano americano"],
  [/plano medio (corto|m[aá]s cerrado)|medium close|pecho hacia arriba|chest[- ]up/i, "PMC", "Plano medio corto"],
  [/plano medio|medium (shot|two)|cintura hacia arriba|waist[- ]up/i, "PM", "Plano medio"],
  [/primer[ií]simo|extreme close/i, "PPP", "Primerísimo primer plano"],
  [/plano detalle|detail shot|\binsert\b/i, "PD", "Plano detalle"],
  [/primer plano|close[- ]?up/i, "PP", "Primer plano"],
];

/** Tipo de plano abreviado («PM») y su nombre completo, del campo o del principio de la descripción. */
export function shotTypeLabel(shot: Pick<Shot, "shot_type" | "description" | "camera_motion">): { short: string; full: string } | null {
  const sources = [shot.shot_type, shot.description?.split(/[.:;,]/)[0], shot.camera_motion?.split(/[.\n]/)[0]];
  for (const src of sources) {
    if (!src?.trim()) continue;
    const hit = SHOT_TYPES.find(([re]) => re.test(src));
    if (hit) return { short: hit[1], full: hit[2] };
  }
  return shot.shot_type?.trim() ? { short: shot.shot_type.trim(), full: shot.shot_type.trim() } : null;
}

const MOVES: [RegExp, string][] = [
  [/static|locked[- ]off|\bfixed\b|\bfijo\b|quiet[ao]|\bstill\b/i, "fijo"],
  [/zoom/i, "zoom"],
  [/dolly in|push[- ]?in|push forward|glide forward|\bavance\b|acercamiento/i, "avance"],
  [/pull[- ]?back|dolly out|retroceso/i, "retroceso"],
  [/\bpan\b|panor[aá]mica/i, "panorámica"],
  [/\btilt\b|inclinaci[oó]n/i, "inclinación"],
  [/tracking|\btruck|travel+ing/i, "travelling"],
  [/orbit|\barc\b|[oó]rbita/i, "órbita"],
  [/crane|\bjib\b|gr[uú]a/i, "grúa"],
  [/handheld|en mano/i, "en mano"],
];

/**
 * Movimiento de cámara en una o dos palabras («fijo», «panorámica → avance»), leído de la primera frase del
 * campo (`camera_motion` es un texto largo en inglés; en las siguientes frases aparecen negaciones como «no pan»).
 */
export function cameraLabel(motion: string | null | undefined): string | null {
  const head = motion?.trim().split(/\.\s|\n/)[0] ?? "";
  if (!head) return null;
  const found: { at: number; label: string }[] = [];
  for (const [re, label] of MOVES) {
    const m = re.exec(head);
    if (m && !found.some((f) => f.label === label)) found.push({ at: m.index, label });
  }
  if (found.length === 0) return null;
  return found
    .sort((a, b) => a.at - b.at)
    .slice(0, 2)
    .map((f) => f.label)
    .join(" → ");
}

/** Primera frase de diálogo del plano (de las líneas del guion hablado; si no, del campo `dialogue`). */
export function firstDialogue(shot: Shot, lines: DialogueLine[]): string | null {
  const own = lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  const d = own.find((l) => l.kind === "dialogue") ?? null;
  if (d?.text.trim()) return d.text.trim();
  return shot.dialogue?.trim() || null;
}

/** Caso de continuidad del plano respecto al anterior del episodio (A continúa · B corte · C escena nueva). */
export function shotCase(shot: Shot, prev: Shot | null): ContinuityCase {
  return continuityCase(shot, prev);
}

// ───────────────────────── Cambios del plano ─────────────────────────

const HAND = { left: "mano izda.", right: "mano dcha." } as const;

/** Lo que cambia al acabar el plano (`state.end`), en frases cortas para los chips. */
export function endChanges(state: ShotState | null | undefined, names: Record<string, string>): string[] {
  const end = state?.end;
  if (!end) return [];
  const out: string[] = [];
  for (const c of end.characters ?? []) {
    const who = humanize(c.ref, names);
    if (c.look) out.push(`${who}: se cambia a «${c.look}»`);
    if (c.accessories) out.push(`${who}: ${c.accessories.length ? c.accessories.join(", ") : "sin accesorios"}`);
    if (c.injuries) out.push(`${who}: ${c.injuries.length ? c.injuries.join(", ") : "sin heridas"}`);
    for (const side of ["left", "right"] as const) {
      const h = c.hands?.[side];
      if (h) out.push(`${who}, ${HAND[side]}: ${h}`);
    }
    if (c.position) out.push(`${who}: ${c.position}`);
    if (c.emotion) out.push(`${who}: ${c.emotion}`);
  }
  for (const p of end.props ?? []) out.push(`${humanize(p.ref, names)}: ${p.state}`);
  for (const e of end.environment ?? []) out.push(`${e.item}: ${e.state}`);
  return out.map((s) => humanize(s, names));
}

/** Resumen de un personaje al empezar el plano: vestuario, accesorios, heridas, manos y posición. */
export function characterSummary(c: ShotState["characters"][number]): string[] {
  const parts: string[] = [];
  if (c.look && c.look !== "default") parts.push(c.look);
  parts.push(...c.accessories, ...c.injuries);
  for (const side of ["left", "right"] as const) {
    const h = c.hands?.[side]?.trim();
    if (h && !/^vac[ií]a$/i.test(h)) parts.push(`${HAND[side]}: ${h}`);
  }
  if (c.position?.trim()) parts.push(c.position.trim());
  return parts;
}

// ───────────────────────── Revisión de toma ─────────────────────────

/** Última revisión de la toma ACTUAL con lista de comprobación (la de un clip anterior no cuenta). */
export function lastChecklistReview(shot: Shot): TakeReview | null {
  const reviews = shot.take_reviews ?? [];
  for (let i = reviews.length - 1; i >= 0; i--) {
    const r = reviews[i];
    if (r.clip_url !== shot.clip_video_url) continue;
    if (r.checklist?.length) return r;
  }
  return null;
}

/** «4,2 s». */
export function formatAt(sec: number | null | undefined): string | null {
  if (sec == null || !Number.isFinite(sec)) return null;
  return `${sec.toLocaleString("es-ES", { maximumFractionDigits: 1 })} s`;
}

// ───────────────────────── Animático ─────────────────────────

/**
 * Tramo de la escena dentro del último render del montaje si es un animático (fotogramas congelados con el
 * audio montado): { url, from, to } en segundos del episodio. null si no hay animático o la escena no está.
 */
export function sceneAnimatic(node: StoryNode, shotIds: string[]): { url: string; from: number; to: number } | null {
  const m = node.montage;
  const out = m?.output;
  if (!m || !out?.url || out.mode !== "animatic") return null;
  const ids = new Set(shotIds);
  let acc = 0;
  let from: number | null = null;
  let to: number | null = null;
  for (const c of m.clips) {
    const len = Math.max(0, (c.out - c.in) / (c.speed || 1));
    if (ids.has(c.shot_id)) {
      if (from == null) from = acc;
      to = acc + len;
    }
    acc += len;
  }
  if (from == null || to == null || to <= from) return null;
  return { url: out.url, from, to };
}

/**
 * Lo que pasa en la viñeta en una frase corta (vista sencilla): el primer tramo de la línea de tiempo o, si
 * no hay, la descripción; sin @alias y recortada a `max` caracteres por una palabra entera.
 */
export function shotAction(shot: Pick<Shot, "timeline" | "description">, names: Record<string, string>, max = 80): string {
  const raw = shot.timeline?.find((b) => b.action?.trim())?.action ?? shot.description ?? "";
  const text = humanize(raw.trim(), names).replace(/\s+/g, " ");
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.—-]+$/, "")}…`;
}
