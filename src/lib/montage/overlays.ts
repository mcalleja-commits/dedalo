/**
 * Generación de overlays (rótulos y subtítulos) como PNG transparentes.
 *
 * El ffmpeg local NO tiene drawtext ni libass, así que generamos los textos como PNG con sharp
 * desde SVG y los superponemos con el filtro `overlay`. Estilo cinematográfico sobrio, tipografía
 * legible, zona segura de 9:16.
 */

import sharp from "sharp";

/** Dimensiones del canvas (aspecto 9:16, típico de micro-series verticales). */
export interface CanvasDimensions {
  width: number;
  height: number;
}

/** Resultado de generar un overlay. */
export interface OverlayPNG {
  buffer: Buffer;
  width: number;
  height: number;
}

/**
 * Rótulo de localización («super», 30-12-2026) como en cine: abajo a la izquierda, sobre una franja oscura
 * degradada que lo hace legible aunque detrás haya nubes blancas; el LUGAR grande, en letra de máquina de escribir, y la FECHA
 * debajo, más pequeña, separados por un filete ámbar. «Normandía, 6 de junio de 1944» → «Normandía» / «6 de
 * junio de 1944» (parte por la primera coma). El narrador lo lee en voz en off (línea de narración del plano).
 */
export async function generateTitleOverlay(
  text: string,
  canvas: CanvasDimensions,
): Promise<OverlayPNG> {
  const W = canvas.width;
  const H = canvas.height;
  const k = W / 720; // tamaños pensados para 720 px de ancho
  const comma = text.indexOf(",");
  const place = (comma > 0 ? text.slice(0, comma) : text).trim();
  const when = comma > 0 ? text.slice(comma + 1).trim() : "";
  const x = Math.round(56 * k);
  const placeSize = Math.round(Math.min(60, Math.max(36, 620 / Math.max(8, place.length) * 1.5)) * k);
  const whenSize = Math.round(32 * k);
  const baseY = Math.round(H * 0.7);
  const bandTop = Math.round(baseY - placeSize * 2.2);
  const bandBottom = Math.round(baseY + (when ? whenSize * 2.6 : placeSize * 1.2));
  const font = "'American Typewriter', 'Courier Prime', 'Courier New', Courier, monospace";
  const svg = `
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#000" stop-opacity="0"/>
          <stop offset="0.35" stop-color="#000" stop-opacity="0.55"/>
          <stop offset="0.7" stop-color="#000" stop-opacity="0.55"/>
          <stop offset="1" stop-color="#000" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#fff" stop-opacity="1"/>
          <stop offset="0.75" stop-color="#fff" stop-opacity="0.6"/>
          <stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
        <mask id="fadeRight"><rect x="0" y="0" width="${W}" height="${H}" fill="url(#side)"/></mask>
        <filter id="shadow" x="-20%" y="-50%" width="140%" height="200%">
          <feDropShadow dx="0" dy="${Math.round(2 * k)}" stdDeviation="${Math.round(3 * k)}" flood-color="#000" flood-opacity="0.85"/>
        </filter>
      </defs>
      <rect x="0" y="${bandTop}" width="${W}" height="${bandBottom - bandTop}" fill="url(#band)" mask="url(#fadeRight)"/>
      <text x="${x}" y="${baseY}" font-family="${font}" font-size="${placeSize}" font-weight="700"
        letter-spacing="0.08em" fill="#F4F1EA" filter="url(#shadow)">${escapeXml(place)}</text>
      ${when ? `<rect x="${x}" y="${Math.round(baseY + whenSize * 0.55)}" width="${Math.round(64 * k)}" height="${Math.max(2, Math.round(3 * k))}" fill="#F0B24A" rx="1"/>
      <text x="${x}" y="${Math.round(baseY + whenSize * 1.75)}" font-family="${font}" font-size="${whenSize}" font-weight="400"
        letter-spacing="0.04em" fill="#E8E4DA" filter="url(#shadow)">${escapeXml(when)}</text>` : ""}
    </svg>
  `;

  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return { buffer, width: W, height: H };
}

/**
 * Genera un PNG transparente con un subtítulo (2 líneas máx., ~32-38 caracteres por línea).
 * Estilo: tercio inferior, caja/sombra para legibilidad, zona segura.
 */
export async function generateSubtitleOverlay(
  text: string,
  speaker: string | null,
  canvas: CanvasDimensions,
): Promise<OverlayPNG> {
  // Partir el texto en líneas si es muy largo (máx. 38 caracteres por línea)
  const lines = splitTextIntoLines(text, SUBTITLE_LINE_CHARS);
  const lineHeight = 42;
  const startY = canvas.height - 320; // zona segura del tercio inferior

  // Etiqueta de speaker si existe
  const speakerTag = speaker
    ? `<text
        x="${canvas.width / 2}"
        y="${startY - 30}"
        font-family="'Inter', 'Helvetica Neue', Arial, sans-serif"
        font-size="17"
        font-weight="700"
        letter-spacing="0.08em"
        text-anchor="middle"
        fill="#CFD8E3"
        style="text-transform: uppercase;"
      >${escapeXml(speaker)}</text>`
    : "";

  const textElements = lines
    .map(
      (line, i) => `
      <text
        x="${canvas.width / 2}"
        y="${startY + i * lineHeight}"
        font-family="'Inter', 'Helvetica Neue', Arial, sans-serif"
        font-size="34"
        font-weight="600"
        text-anchor="middle"
        fill="#FFFFFF"
        style="paint-order: stroke; stroke: rgba(0,0,0,0.9); stroke-width: 2px; stroke-linejoin: round;"
      >${escapeXml(line)}</text>
    `,
    )
    .join("\n");

  const svg = `
    <svg width="${canvas.width}" height="${canvas.height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="3"/>
          <feOffset dx="0" dy="2" result="offsetblur"/>
          <feComponentTransfer>
            <feFuncA type="linear" slope="0.95"/>
          </feComponentTransfer>
          <feMerge>
            <feMergeNode/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        ${speakerTag}
        ${textElements}
      </g>
    </svg>
  `;

  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return { buffer, width: canvas.width, height: canvas.height };
}

/**
 * Genera un PNG transparente con un título principal (apertura del episodio).
 * Estilo: tipografía serif, centrado, elegante.
 */
export async function generateEpisodeTitleOverlay(
  title: string,
  subtitle: string | null,
  canvas: CanvasDimensions,
): Promise<OverlayPNG> {
  const subtitleElement = subtitle
    ? `<text
        x="${canvas.width / 2}"
        y="680"
        font-family="'Inter', 'Helvetica Neue', Arial, sans-serif"
        font-size="20"
        font-weight="600"
        letter-spacing="0.34em"
        text-anchor="middle"
        fill="#F0B24A"
        style="text-transform: uppercase;"
      >${escapeXml(subtitle)}</text>`
    : "";

  const svg = `
    <svg width="${canvas.width}" height="${canvas.height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="8"/>
          <feOffset dx="0" dy="3" result="offsetblur"/>
          <feComponentTransfer>
            <feFuncA type="linear" slope="0.9"/>
          </feComponentTransfer>
          <feMerge>
            <feMergeNode/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <text
          x="${canvas.width / 2}"
          y="640"
          font-family="Georgia, 'Times New Roman', serif"
          font-size="72"
          font-weight="600"
          letter-spacing="0.04em"
          text-anchor="middle"
          fill="#FFFFFF"
        >${escapeXml(title)}</text>
        ${subtitleElement}
      </g>
    </svg>
  `;

  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return { buffer, width: canvas.width, height: canvas.height };
}

/**
 * Cartón de storyboard para la animática de un plano sin fotograma: número, duración, tipo de plano y
 * descripción (sin @alias). Fondo gris oscuro opaco; la zona inferior queda libre para los subtítulos.
 */
export async function generateStoryboardCard(
  info: { index: number; total: number; seconds: number; sceneId?: string | null; shotType?: string | null; camera?: string | null; description?: string | null },
  canvas: CanvasDimensions,
): Promise<Buffer> {
  const w = canvas.width;
  const s = w / 720;
  const desc = (info.description ?? "").replace(/@([\p{L}\p{N}_-]+)/gu, "$1").replace(/\s+/g, " ").trim();
  const lines = wrapLines(desc, 34, 14);
  const head = `PLANO ${info.index} / ${info.total}${info.sceneId ? ` · ${info.sceneId}` : ""} · ${info.seconds.toFixed(info.seconds % 1 ? 1 : 0)} s`;
  const sub = [info.shotType, info.camera].filter(Boolean).join(" · ");
  const lineH = Math.round(38 * s);
  const top = Math.round(300 * s);
  const svg = `
    <svg width="${w}" height="${canvas.height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#16181C"/>
      <rect x="${Math.round(56 * s)}" y="${Math.round(200 * s)}" width="${Math.round(6 * s)}" height="${Math.round(44 * s)}" fill="#F0B24A" rx="3"/>
      <text x="${Math.round(78 * s)}" y="${Math.round(236 * s)}" font-family="'Inter','Helvetica Neue',Arial,sans-serif" font-size="${Math.round(30 * s)}" font-weight="700" letter-spacing="0.08em" fill="#E8EEF5">${escapeXml(head)}</text>
      ${sub ? `<text x="${Math.round(78 * s)}" y="${Math.round(276 * s)}" font-family="'Inter','Helvetica Neue',Arial,sans-serif" font-size="${Math.round(22 * s)}" fill="#9AA4B2">${escapeXml(sub.slice(0, 60))}</text>` : ""}
      ${lines.map((l, k) => `<text x="${Math.round(56 * s)}" y="${top + (k + 1) * lineH}" font-family="'Inter','Helvetica Neue',Arial,sans-serif" font-size="${Math.round(27 * s)}" fill="#D5DAE1">${escapeXml(l)}</text>`).join("")}
    </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

/** Como splitTextIntoLines pero con un máximo de líneas configurable (con … si se corta). */
function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const word of words) {
    const t = cur ? `${cur} ${word}` : word;
    if (t.length <= maxChars) cur = t;
    else { if (cur) out.push(cur); cur = word; }
  }
  if (cur) out.push(cur);
  if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].replace(/\s*\S*$/, " …"); }
  return out;
}

/**
 * Parte un texto largo en líneas de máximo `maxChars` caracteres, cortando por espacios.
 */
function splitTextIntoLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (testLine.length <= maxChars) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);

  // Máximo 2 líneas (el resto se trunca)
  return lines.slice(0, 2);
}

/** Renglones de un subtítulo (máx. caracteres por renglón del overlay). */
export const SUBTITLE_LINE_CHARS = 38;

/**
 * Parte un subtítulo largo en tarjetas seguidas de 2 renglones como máximo (el overlay solo dibuja 2: un
 * tercero se perdía, p. ej. «…Viene mi superior: el Arconte VOSS.» salía sin «el Arconte VOSS.»). Agrupa
 * frases enteras mientras quepan; una frase que no cabe se parte por renglones. El tiempo se reparte según
 * la longitud de cada tarjeta.
 */
export function subtitleCards(text: string, from: number, to: number, maxChars = SUBTITLE_LINE_CHARS): { text: string; from: number; to: number }[] {
  const fits = (t: string) => wrapLines(t, maxChars, 99).length <= 2;
  if (fits(text)) return [{ text, from, to }];
  const sentences = text.match(/[^.!?…]+[.!?…]+[»"”)]*\s*|[^.!?…]+$/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
  const pieces: string[] = [];
  for (const sentence of sentences) {
    if (fits(sentence)) { pieces.push(sentence); continue; }
    const lines = wrapLines(sentence, maxChars, 99);
    for (let k = 0; k < lines.length; k += 2) pieces.push(lines.slice(k, k + 2).join(" "));
  }
  const cards: string[] = [];
  for (const piece of pieces) {
    const last = cards[cards.length - 1];
    if (last !== undefined && fits(`${last} ${piece}`)) cards[cards.length - 1] = `${last} ${piece}`;
    else cards.push(piece);
  }
  const total = cards.reduce((n, c) => n + c.length, 0) || 1;
  let t = from;
  return cards.map((c, k) => {
    const end = k === cards.length - 1 ? to : t + ((to - from) * c.length) / total;
    const card = { text: c, from: Math.round(t * 100) / 100, to: Math.round(end * 100) / 100 };
    t = end;
    return card;
  });
}

/**
 * Escapa caracteres especiales XML para SVG.
 */
function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
