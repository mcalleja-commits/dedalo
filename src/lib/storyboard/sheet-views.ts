/**
 * La HOJA DE REFERENCIA de una localización es la verdad del decorado (26-12-2026: «los fotogramas deberían
 * ser fieles a las hojas de referencia, para eso se han hecho»). Este módulo la convierte en:
 *
 * - **Vistas**: los paneles de la hoja recortados (1 = vista general, 2 = ángulo inverso, 3 = lado izquierdo,
 *   4 = lado derecho, 5 = elemento clave, 6 = detalle; orden de `LOCATION_SHEET_PROMPT` en elements.ts). Las
 *   cuatro primeras son las CÁMARAS de las escenas en ese sitio (A-D): cada fotograma parte de la vista de su
 *   cámara, así que nadie se inventa la habitación.
 * - **Mapa de la habitación**: un modelo con visión mira las vistas y escribe qué hay en cada pared (fondo,
 *   izquierda, derecha y frente, siempre vistas desde la vista 1). Es el `layout` de las escenas: sale de la
 *   hoja, no de lo que escriba el Director, así que no puede contradecirla. Solo lo usa el planificador; al
 *   vídeo no viaja (el sitio va dentro del fotograma).
 *
 * El análisis de la imagen (rejilla) es puro y se prueba sin red; leer la hoja descarga, recorta, sube los
 * paneles y llama al modelo de visión.
 */
import type { LocationSheetViews, LocationView, RoomMap, SceneCamera, SeriesLocation } from "@/lib/types";

/** Paneles de la hoja de localización, en orden (ver `LOCATION_SHEET_PROMPT`). */
export const SHEET_PANEL_KINDS = ["wide", "reverse", "left", "right", "feature", "detail"] as const;

export interface PanelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Tramos [inicio, fin) donde `isContent[i]` es true y que miden al menos `minLen`. */
function runs(isContent: boolean[], minLen: number): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= isContent.length; i++) {
    const c = i < isContent.length && isContent[i];
    if (c && start < 0) start = i;
    if (!c && start >= 0) {
      if (i - start >= minLen) out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

/**
 * Cajas de los 6 paneles (3 columnas × 2 filas) de una hoja en escala de grises (`gray`, un byte por píxel).
 * Busca las calles blancas entre paneles (y las franjas de los rótulos); si no salen 3 columnas y 2 filas
 * claras, reparte la imagen en una rejilla igual con un margen para no coger bordes ni rótulos.
 */
export function detectSheetPanels(gray: Uint8Array, width: number, height: number): { boxes: PanelBox[]; method: "gutters" | "grid" } {
  const WHITE = 232;
  const colWhite = new Array<number>(width).fill(0);
  const rowWhite = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y++) {
    const off = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[off + x] >= WHITE) {
        colWhite[x]++;
        rowWhite[y]++;
      }
    }
  }
  // Una columna/fila es «calle» si casi toda es blanca. Dentro de una fila de paneles, las columnas se miran
  // solo en esa banda (las calles verticales no cruzan los rótulos de forma limpia).
  const rowsContent = rowWhite.map((n) => n / width < 0.8);
  const rowRuns = runs(rowsContent, Math.round(height * 0.2));
  if (rowRuns.length === 2) {
    const boxes: PanelBox[] = [];
    for (const [y0, y1] of rowRuns) {
      const band = new Array<number>(width).fill(0);
      for (let y = y0; y < y1; y++) {
        const off = y * width;
        for (let x = 0; x < width; x++) if (gray[off + x] >= WHITE) band[x]++;
      }
      const colRuns = runs(band.map((n) => n / (y1 - y0) < 0.8), Math.round(width * 0.18));
      if (colRuns.length !== 3) break;
      for (const [x0, x1] of colRuns) boxes.push(inset({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }, 0.01));
    }
    if (boxes.length === 6) return { boxes, method: "gutters" };
  }
  const cw = width / 3;
  const ch = height / 2;
  const boxes: PanelBox[] = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      boxes.push({
        left: Math.round(c * cw + cw * 0.03),
        top: Math.round(r * ch + ch * 0.05),
        width: Math.round(cw * 0.94),
        height: Math.round(ch * 0.84),
      });
    }
  }
  return { boxes, method: "grid" };
}

function inset(b: PanelBox, f: number): PanelBox {
  const dx = Math.round(b.width * f);
  const dy = Math.round(b.height * f);
  return { left: b.left + dx, top: b.top + dy, width: b.width - 2 * dx, height: b.height - 2 * dy };
}

// ───────────────────────────── Mapa de la habitación ─────────────────────────────

export const ROOM_MAP_SYSTEM =
  "Eres el jefe de decorados de una serie. Recibes las vistas de la HOJA DE REFERENCIA de un único sitio (la misma " +
  "habitación o exterior, vacío, desde varios ángulos) y escribes su mapa exacto, para que todos los planos se " +
  "rueden con cada cosa en su sitio. Solo describes lo que SE VE en las vistas: no inventes nada.\n\n" +
  "Orientación, siempre desde la VISTA 1 (vista general): «fondo» = la pared o el fondo que mira la vista 1; " +
  "«izquierda» y «derecha» = las de la vista 1; «frente» = lo que queda a espaldas de la cámara de la vista 1, que " +
  "se ve en la VISTA 2 (ángulo inverso). Ojo: en la vista 2 la izquierda y la derecha están invertidas respecto a " +
  "la vista 1 (lo que en la vista 2 sale a la derecha está en la pared IZQUIERDA del mapa). Las vistas 3 y 4 " +
  "enseñan los laterales: comprueba con ellas qué pared es cuál por los elementos que se repiten.\n\n" +
  "Devuelve SOLO un JSON, en español, con esta forma:\n" +
  '{"back":"…","left":"…","right":"…","front":"…","center":"…","light":"…",' +
  '"views":[{"view":1,"camera":"…","shows":"…"},{"view":2,"camera":"…","shows":"…"},{"view":3,"camera":"…","shows":"…"},{"view":4,"camera":"…","shows":"…"}]}\n' +
  "- back/left/right/front: qué hay en esa pared o lado, de un extremo al otro (ventanas, puertas, estanterías, " +
  "bancos, máquinas…), con su tamaño aproximado. Si en un lado hay una puerta, dilo siempre. Si un lado no se ve " +
  "en ninguna vista, «no se ve».\n" +
  "- center: lo que está en medio del espacio (mesas, bancos exentos) y hacia dónde está orientado.\n" +
  "- light: fuentes de luz que se ven y de dónde vienen.\n" +
  "- views[].camera: dónde está la cámara de esa vista y hacia qué lado del mapa mira («junto a la pared del frente, " +
  "mirando al fondo»). views[].shows: qué entra en ese encuadre, de izquierda a derecha.\n" +
  "Frases cortas y concretas. Sin texto fuera del JSON.";

/** Lee el JSON del mapa que devuelve el modelo (tolera texto alrededor). `null` si no es válido. */
export function parseRoomMap(text: string): RoomMap | null {
  const m = /\{[\s\S]*\}/.exec(text ?? "");
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const map: RoomMap = { back: s(j.back), left: s(j.left), right: s(j.right), front: s(j.front), center: s(j.center), light: s(j.light), views: [] };
    if (!map.back && !map.left && !map.right) return null;
    for (const v of Array.isArray(j.views) ? j.views : []) {
      const o = v as Record<string, unknown>;
      const n = Number(o.view);
      if (n >= 1 && n <= 4) map.views.push({ view: n, camera: s(o.camera), shows: s(o.shows) });
    }
    return map;
  } catch {
    return null;
  }
}

/** El mapa como `layout` de una escena (texto fijo del decorado, para el planificador). */
export function roomMapLayout(map: RoomMap): string {
  const parts = ["Mapa sacado de la hoja de referencia, mirando como la vista general (cámara A) hacia el fondo"];
  const add = (label: string, v: string) => {
    if (v && !/^no se ve\.?$/i.test(v)) parts.push(`${label}: ${v.replace(/\.+$/, "")}`);
  };
  add("fondo", map.back);
  add("pared izquierda", map.left);
  add("pared derecha", map.right);
  add("frente, a espaldas de la cámara A", map.front);
  add("en el centro", map.center);
  return `${parts.join(". ")}.`;
}

const CAMERA_IDS = ["A", "B", "C", "D"];
const VIEW_LABELS: Record<number, string> = { 1: "vista general", 2: "ángulo inverso", 3: "lado izquierdo", 4: "lado derecho" };

/** Cámaras de la escena: las 4 primeras vistas de la hoja (A = vista general, B = inverso, C = izquierda, D = derecha). */
export function camerasFromSheet(sv: LocationSheetViews): SceneCamera[] {
  const out: SceneCamera[] = [];
  for (const v of sv.views.filter((x) => x.index >= 1 && x.index <= 4).sort((a, b) => a.index - b.index)) {
    const info = sv.room_map?.views.find((x) => x.view === v.index);
    const where = info?.camera || VIEW_LABELS[v.index];
    const shows = info?.shows ? `; en cuadro: ${info.shows.replace(/\.+$/, "")}` : "";
    out.push({ id: CAMERA_IDS[v.index - 1], position: `${where} (${VIEW_LABELS[v.index]} de la hoja)${shows}`, view_index: v.index, view_url: v.url });
  }
  return out;
}

/** ¿La localización tiene su hoja leída (vistas recortadas y mapa) y al día con su `sheet_url`? */
export function sheetViewsReady(loc: Pick<SeriesLocation, "sheet_url" | "sheet_views"> | null | undefined): boolean {
  const sv = loc?.sheet_views;
  return !!sv && !!loc?.sheet_url && sv.sheet_url === loc.sheet_url && sv.views.length >= 4 && !!sv.room_map;
}

/** Vista de la hoja que corresponde a una cámara de la escena (null = la cámara no sale de la hoja). */
export function cameraViewUrl(cameras: SceneCamera[] | null | undefined, cameraId: string | null | undefined): string | null {
  if (!cameraId) return null;
  const k = cameraId.trim().toUpperCase();
  return cameras?.find((c) => c.id.trim().toUpperCase() === k)?.view_url ?? null;
}

/**
 * Imagen de la que parte la viñeta de un plano: la vista de la hoja de su cámara (`state.view.camera`) o, si la
 * cámara no sale de la hoja, la maestra de la escena. `null` = todavía no hay de dónde dibujarla.
 */
export function keyframeBase(
  setup: { cameras?: SceneCamera[] | null; master?: { url?: string | null } | null } | null | undefined,
  shot: { state?: { view?: { camera?: string | null } | null } | null },
): { url: string; source: "sheet_view" | "scene_master" } | null {
  const view = cameraViewUrl(setup?.cameras, shot.state?.view?.camera ?? null);
  if (view) return { url: view, source: "sheet_view" };
  return setup?.master?.url ? { url: setup.master.url, source: "scene_master" } : null;
}

/** ¿Las viñetas de esta escena salen de la hoja (todas sus cámaras son vistas) y no necesitan maestra? */
export function setupUsesSheetViews(setup: { cameras?: SceneCamera[] | null } | null | undefined): boolean {
  return !!setup?.cameras?.length && setup.cameras.every((c) => !!c.view_url);
}

// ───────────────────────────── Leer la hoja (red) ─────────────────────────────

/**
 * Descarga la hoja, recorta sus 6 paneles, los sube (carpeta `localizations`) y pide el mapa al modelo de
 * visión. Devuelve lo que hay que guardar en `SeriesLocation.sheet_views`. Sin LLM (modo demo) guarda las
 * vistas sin mapa. Lanza si la hoja no se puede descargar.
 */
export async function readLocationSheet(loc: SeriesLocation): Promise<LocationSheetViews> {
  if (!loc.sheet_url) throw new Error(`${loc.name} no tiene hoja de referencia.`);
  const sharp = (await import("sharp")).default;
  const { putPublicObject, buildAssetKey } = await import("@/lib/storage");
  const res = await fetch(loc.sheet_url);
  if (!res.ok) throw new Error(`No se pudo descargar la hoja de ${loc.name} (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  const { data, info } = await sharp(buf).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { boxes, method } = detectSheetPanels(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height);
  const stamp = Date.now().toString(36);
  const views: LocationView[] = [];
  const jpgs: Buffer[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const jpg = await sharp(buf).extract(boxes[i]).jpeg({ quality: 92 }).toBuffer();
    jpgs.push(jpg);
    const url = await putPublicObject(buildAssetKey(loc.series_id, "localizations", `${loc.id}-view${i + 1}-${stamp}.jpg`), jpg, "image/jpeg");
    views.push({ index: i + 1, kind: SHEET_PANEL_KINDS[i], url });
  }
  let room_map: RoomMap | null = null;
  let cost = 0;
  const { runOneShot } = await import("@/lib/director/llm");
  const small = await Promise.all(jpgs.slice(0, 4).map((j) => sharp(j).resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()));
  const content = [
    { type: "text" as const, text: `Sitio: ${loc.name}${loc.description ? ` — ${loc.description}` : ""}` },
    ...small.flatMap((j, i) => [
      { type: "text" as const, text: `VISTA ${i + 1} (${VIEW_LABELS[i + 1]}):` },
      { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: j.toString("base64") } },
    ]),
  ];
  const out = await runOneShot({ system: ROOM_MAP_SYSTEM, content, maxTokens: 4000, effort: "medium" }).catch((e) => {
    console.error(`[sheet-views] mapa de ${loc.name}:`, e);
    return null;
  });
  if (out) {
    room_map = parseRoomMap(out.text);
    cost = out.costUsd;
  }
  return { sheet_url: loc.sheet_url, views, room_map, method, read_at: new Date().toISOString(), cost_usd: cost };
}
