/**
 * Guion adjunto al chat del Director: se lee EN EL NAVEGADOR (sin subir el archivo ni dependencias) y
 * viaja como texto dentro del mensaje, envuelto en `<guion_adjunto nombre="…">…</guion_adjunto>`, para
 * que el Director lo lea entero (references/01-idea-y-guion.md: respeta lo escrito, completa lo que
 * falta) y la burbuja del chat lo enseñe como una ficha y no como un muro de texto.
 *
 * Formatos: .txt / .md / .fountain (texto), .fdx (Final Draft, XML) y .docx (Word: zip con
 * word/document.xml, descomprimido con `DecompressionStream`, que tienen el navegador y Node 18+).
 * PDF no: necesitaría una librería; se pide exportarlo a otro formato o pegar el texto.
 */

export const SCRIPT_ACCEPT = ".txt,.md,.markdown,.fountain,.fdx,.docx";
/** ~60.000 palabras: un guion de largometraje cabe de sobra; más es casi seguro un archivo equivocado. */
export const MAX_SCRIPT_CHARS = 400_000;

const TAG = "guion_adjunto";

export interface AttachedScript {
  name: string;
  text: string;
}

/** Mensaje para el Director: la nota del usuario (si la hay) y el guion entero, etiquetado. */
export function wrapAttachedScript(script: AttachedScript, note: string): string {
  const safeName = script.name.replace(/["<>\n]/g, "").slice(0, 120) || "guion";
  const body = script.text.replace(new RegExp(`</?${TAG}[^>]*>`, "gi"), "");
  const head = note.trim() || "Te adjunto mi guion. Léelo entero y créame la serie a partir de él.";
  return `${head}\n\n<${TAG} nombre="${safeName}">\n${body}\n</${TAG}>`;
}

/** Separa la nota y el guion de un mensaje con adjunto; `null` si el mensaje no trae guion. */
export function parseAttachedScript(message: string): { note: string; script: AttachedScript } | null {
  const m = new RegExp(`<${TAG} nombre="([^"]*)">\\n?([\\s\\S]*?)\\n?</${TAG}>`).exec(message);
  if (!m) return null;
  const note = (message.slice(0, m.index) + message.slice(m.index + m[0].length)).trim();
  return { note, script: { name: m[1] || "guion", text: m[2] } };
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

/** Texto limpio: saltos de línea unificados, sin espacios al final ni más de una línea en blanco seguida. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Final Draft (.fdx): cada `<Paragraph Type="…">` es una línea. Los personajes van en mayúsculas y las
 * escenas con una línea en blanco antes, como en un guion impreso.
 */
export function fdxToText(xml: string): string {
  const out: string[] = [];
  const paraRe = /<Paragraph\b([^>]*)>([\s\S]*?)<\/Paragraph>/g;
  for (let m = paraRe.exec(xml); m; m = paraRe.exec(xml)) {
    const type = /Type="([^"]*)"/.exec(m[1])?.[1] ?? "";
    const text = decodeXmlEntities(
      [...m[2].matchAll(/<Text\b[^>]*>([\s\S]*?)<\/Text>/g)].map((t) => t[1]).join(""),
    ).trim();
    if (!text) continue;
    if (type === "Scene Heading") out.push("", text.toUpperCase());
    else if (type === "Character") out.push("", text.toUpperCase());
    else if (type === "Parenthetical") out.push(text);
    else if (type === "Dialogue") out.push(text);
    else if (type === "Transition") out.push("", text.toUpperCase(), "");
    else out.push("", text);
  }
  return tidy(out.join("\n"));
}

/** Texto de `word/document.xml`: un párrafo por línea; tabuladores y saltos manuales respetados. */
export function docxXmlToText(xml: string): string {
  // Tab y salto manual pasan a ser texto de un run, para que no se pierdan al quedarse solo con `<w:t>`.
  const body = xml.replace(/<w:tab\/>/g, "<w:t>\t</w:t>").replace(/<w:(?:br|cr)\b[^>]*\/>/g, "<w:t>\n</w:t>");
  const paras = body.split(/<\/w:p>/);
  const lines = paras.map((p) => decodeXmlEntities([...p.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join("")));
  return tidy(lines.join("\n"));
}

/** Lee un archivo del zip por su nombre (directorio central; métodos 0 = sin comprimir, 8 = deflate). */
async function readZipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array | null> {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // Fin del directorio central: firma 0x06054b50 en los últimos 64 KB.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count && p + 46 <= bytes.length; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const method = v.getUint16(p + 10, true);
    const compSize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOff = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    const lNameLen = v.getUint16(localOff + 26, true);
    const lExtraLen = v.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const data = bytes.slice(start, start + compSize);
    if (method === 0) return data;
    if (method !== 8) return null;
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return null;
}

export async function docxToText(buf: ArrayBuffer): Promise<string> {
  const xml = await readZipEntry(buf, "word/document.xml");
  if (!xml) throw new Error("no parece un .docx válido (no encuentro el texto del documento)");
  return docxXmlToText(new TextDecoder().decode(xml));
}

/** Lee el guion de un archivo. Lanza con un mensaje para el usuario si el formato no vale o sale vacío. */
export async function readScriptFile(file: File): Promise<AttachedScript> {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  let text: string;
  if (ext === "pdf") {
    throw new Error("los PDF todavía no se pueden leer: expórtalo a .docx, .txt o .fdx, o pega el texto en el chat");
  } else if (ext === "docx") {
    text = await docxToText(await file.arrayBuffer());
  } else if (ext === "fdx") {
    text = fdxToText(await file.text());
  } else if (["txt", "md", "markdown", "fountain"].includes(ext)) {
    text = tidy(await file.text());
  } else {
    throw new Error(`formato .${ext} no admitido: usa .docx, .txt, .md, .fountain o .fdx`);
  }
  if (!text) throw new Error("el archivo no tiene texto");
  if (text.length > MAX_SCRIPT_CHARS) {
    throw new Error(`es demasiado largo (${text.length.toLocaleString("es-ES")} caracteres; máximo ${MAX_SCRIPT_CHARS.toLocaleString("es-ES")})`);
  }
  return { name: file.name, text };
}
