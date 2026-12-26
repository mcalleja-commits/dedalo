/**
 * Encuadre ESTRUCTURADO del plano (26-12-2026): tamaño, altura de la cámara y posición respecto al personaje,
 * del vocabulario de `skills/micro-series/references/10c-encuadres-y-angulos.md`. Lo fija el planificador
 * (`plan_shots`/`update_shot` → `framing`) y se guarda como etiqueta legible en `Shot.shot_type`
 * («Plano medio corto · contrapicado · tres cuartos»), sin columna nueva: `parseFraming` la vuelve a leer.
 * Lo usan el fotograma (en inglés), el vídeo (sección CAMERA) y el QA de la escena (variedad, saltos).
 */

export const FRAMING_SIZES = {
  gran_plano_general: { es: "Gran plano general", en: "extreme wide shot (the place dominates, the characters are small in it)", wide: true },
  plano_general: { es: "Plano general", en: "wide shot (the characters full body with plenty of the place around them)", wide: true },
  plano_entero: { es: "Plano entero", en: "full shot (head to feet, with room to move)", wide: true },
  plano_americano: { es: "Plano americano", en: "medium wide shot (from mid-thigh up)", wide: false },
  plano_medio: { es: "Plano medio", en: "medium shot (from the waist up)", wide: false },
  plano_medio_corto: { es: "Plano medio corto", en: "medium close-up (from the chest up)", wide: false },
  primer_plano: { es: "Primer plano", en: "close-up (the face fills most of the frame)", wide: false },
  primerisimo_primer_plano: { es: "Primerísimo primer plano", en: "extreme close-up (a single detail of the face fills the frame)", wide: false },
  plano_detalle: { es: "Plano detalle", en: "insert shot (one small object or detail, very close)", wide: false },
} as const;

export const FRAMING_ANGLES = {
  altura_ojos: { es: "a la altura de los ojos", en: "eye level" },
  altura_hombros: { es: "a la altura de los hombros", en: "shoulder level" },
  altura_cadera: { es: "a la altura de la cadera", en: "hip level" },
  ras_suelo: { es: "a ras de suelo", en: "ground level" },
  picado: { es: "picado", en: "high angle, looking down" },
  contrapicado: { es: "contrapicado", en: "low angle, looking up" },
  heroico: { es: "ángulo heroico", en: "hero angle (slightly low, clean background)" },
  vista_pajaro: { es: "vista de pájaro", en: "bird's-eye view" },
  cenital: { es: "cenital", en: "overhead top-down view" },
  vista_gusano: { es: "vista de gusano", en: "worm's-eye view" },
  holandes: { es: "plano holandés", en: "Dutch tilt (horizon slightly diagonal)" },
} as const;

export const FRAMING_SIDES = {
  frontal: { es: "frontal", en: "frontal" },
  tres_cuartos: { es: "tres cuartos", en: "three-quarter angle" },
  perfil: { es: "de perfil", en: "profile" },
  por_detras: { es: "por detrás", en: "from behind" },
  sobre_el_hombro: { es: "sobre el hombro", en: "over-the-shoulder" },
  subjetivo: { es: "plano subjetivo", en: "point of view (POV)" },
} as const;

export type FramingSize = keyof typeof FRAMING_SIZES;
export type FramingAngle = keyof typeof FRAMING_ANGLES;
export type FramingSide = keyof typeof FRAMING_SIDES;

export interface ShotFraming {
  size: FramingSize;
  angle?: FramingAngle | null;
  side?: FramingSide | null;
}

export const FRAMING_SIZE_KEYS = Object.keys(FRAMING_SIZES) as [FramingSize, ...FramingSize[]];
export const FRAMING_ANGLE_KEYS = Object.keys(FRAMING_ANGLES) as [FramingAngle, ...FramingAngle[]];
export const FRAMING_SIDE_KEYS = Object.keys(FRAMING_SIDES) as [FramingSide, ...FramingSide[]];

const SEP = " · ";

/** Etiqueta legible que se guarda en `Shot.shot_type`. */
export function framingLabel(f: ShotFraming): string {
  return [FRAMING_SIZES[f.size].es, f.angle ? FRAMING_ANGLES[f.angle].es : null, f.side ? FRAMING_SIDES[f.side].es : null]
    .filter(Boolean)
    .join(SEP);
}

const low = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Vuelve a leer la etiqueta de `shot_type`. null si no es una etiqueta de `framingLabel` (texto libre antiguo). */
export function parseFraming(shotType: string | null | undefined): ShotFraming | null {
  const parts = (shotType ?? "").split(SEP).map(low).filter(Boolean);
  if (!parts.length) return null;
  const size = (Object.keys(FRAMING_SIZES) as FramingSize[]).find((k) => low(FRAMING_SIZES[k].es) === parts[0]);
  if (!size) return null;
  const angle = (Object.keys(FRAMING_ANGLES) as FramingAngle[]).find((k) => parts.slice(1).includes(low(FRAMING_ANGLES[k].es))) ?? null;
  const side = (Object.keys(FRAMING_SIDES) as FramingSide[]).find((k) => parts.slice(1).includes(low(FRAMING_SIDES[k].es))) ?? null;
  return { size, angle, side };
}

/** Frase en inglés para el fotograma y el vídeo («medium close-up (from the chest up), low angle, looking up, three-quarter angle»). */
export function framingSentence(f: ShotFraming | null): string | null {
  if (!f) return null;
  return [FRAMING_SIZES[f.size].en, f.angle ? FRAMING_ANGLES[f.angle].en : null, f.side ? FRAMING_SIDES[f.side].en : null].filter(Boolean).join(", ");
}

/** ¿Plano abierto (sitúa a los personajes en el lugar)? */
export function isWideFraming(f: ShotFraming | null): boolean {
  return !!f && FRAMING_SIZES[f.size].wide;
}

export interface FramingFinding {
  order: number;
  severity: "warning";
  message: string;
}

/**
 * Avisos de encuadre de un episodio (nunca bloquean): plano sin encuadre, escena de 3+ planos sin ningún plano
 * abierto o con todos del mismo tamaño, y un corte entre dos planos de la misma cámara con el mismo tamaño y
 * ángulo (salto de imagen: parece un fallo de montaje).
 */
export function framingFindings(
  shots: { order_index: number; scene_id?: string | null; shot_type?: string | null; transition?: string | null; state?: { view?: { camera?: string | null } | null } | null }[],
): FramingFinding[] {
  const out: FramingFinding[] = [];
  const list = [...shots].sort((a, b) => a.order_index - b.order_index);
  for (const s of list) {
    if (!parseFraming(s.shot_type)) {
      out.push({ order: s.order_index, severity: "warning", message: `Plano ${s.order_index + 1}: falta el encuadre (framing: tamaño, ángulo y posición respecto al personaje).` });
    }
  }
  const byScene = new Map<string, typeof list>();
  for (const s of list) {
    const k = s.scene_id ?? "";
    byScene.set(k, [...(byScene.get(k) ?? []), s]);
  }
  for (const [scene, group] of byScene) {
    const framed = group.map((s) => parseFraming(s.shot_type)).filter((f): f is ShotFraming => !!f);
    if (group.length < 3 || framed.length < group.length) continue;
    const first = group[0].order_index;
    const label = scene ? `La escena ${scene}` : "La escena";
    if (!framed.some(isWideFraming)) {
      out.push({ order: first, severity: "warning", message: `${label} no tiene ningún plano abierto (general o entero): el espectador no sabe dónde está cada uno. Abre la escena o reubica con uno.` });
    }
    if (new Set(framed.map((f) => f.size)).size === 1) {
      out.push({ order: first, severity: "warning", message: `${label}: los ${group.length} planos son «${FRAMING_SIZES[framed[0].size].es}»; varía el tamaño (abierto para situar, cerrado para la emoción).` });
    }
  }
  for (let i = 1; i < list.length; i++) {
    const cur = list[i];
    const prev = list[i - 1];
    if ((cur.transition ?? "cut") === "continue" || (cur.scene_id ?? "") !== (prev.scene_id ?? "")) continue;
    const a = parseFraming(prev.shot_type);
    const b = parseFraming(cur.shot_type);
    const camA = prev.state?.view?.camera?.trim().toLowerCase();
    const camB = cur.state?.view?.camera?.trim().toLowerCase();
    if (a && b && camA && camA === camB && a.size === b.size && (a.angle ?? null) === (b.angle ?? null)) {
      out.push({
        order: cur.order_index,
        severity: "warning",
        message: `Plano ${cur.order_index + 1}: corte desde el plano ${prev.order_index + 1} con la misma cámara (${cur.state!.view!.camera}), el mismo tamaño y el mismo ángulo: parece un salto. Cambia el tamaño, el ángulo o la cámara, o encadénalo (continue).`,
      });
    }
  }
  return out;
}
