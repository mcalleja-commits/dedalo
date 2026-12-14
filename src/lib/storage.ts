/**
 * Persistencia permanente de assets generados.
 *
 * Los proveedores (Vulcano) devuelven URLs TEMPORALES de su CDN (`cdn.vulcano-ai.com/temp/…?Expires=…`)
 * que caducan a las pocas horas. Si las guardamos tal cual, las imágenes/vídeos dejan de verse.
 * Aquí descargamos el asset y lo subimos a S3 con acceso público, devolviendo una URL permanente.
 *
 * ## Estructura de rutas (obligatoria para todo lo que pertenezca a un proyecto)
 * Todo asset de una serie va bajo `<DEDALO_S3_PREFIX>/projects/<project_id>/<carpeta>/<fichero>`
 * (`project_id` = `Series.id`). Carpetas exactas (ver `AssetFolder`):
 *   - `character`      retratos y hojas de personaje (incluidas las de vestuarios/variantes)
 *   - `localizations`  imágenes y hojas de localizaciones
 *   - `props`          imágenes y hojas de objetos
 *   - `clips`          fotogramas compuestos, fotogramas iniciales/finales extraídos, vídeos de
 *                       clip y el montaje del episodio (`episode-<código>.mp4`)
 *   - `cover`          portada de la serie
 *   - `voices`         muestras de voz de personajes (ElevenLabs `eleven_v3`, ver `generate_character_voice`)
 * Fuera de `projects/` solo quedan `styles/` (catálogo de estilos, `scripts/visual-styles`) y
 * `share/` (exports públicos) — ninguno de los dos pasa por `persistAsset`/`buildAssetKey`.
 * `buildAssetKey` es la única función que debe construir estas rutas (pura, sin I/O: la prueba
 * la ejercita directamente sin subir nada).
 *
 * Configuración por entorno:
 *   DEDALO_S3_BUCKET       nombre del bucket (p. ej. test-mcalleja-contents)
 *   DEDALO_S3_PUBLIC_BASE  base pública (p. ej. https://test-mcalleja-contents.s3.amazonaws.com)
 *   DEDALO_S3_PREFIX       prefijo opcional dentro del bucket (por defecto "dedalo")
 *   DEDALO_S3_ACL          ACL opcional (p. ej. "public-read"); si el bucket usa policy, déjalo vacío
 *   DEDALO_S3_PROFILE      perfil de ~/.aws a usar SOLO para S3 (p. ej. "s3-b2c"); si se omite, usa la
 *                          cadena por defecto (las env AWS_*, que aquí son las de Bedrock). Permite que
 *                          S3 y el LLM usen credenciales/cuentas distintas sin meter el secreto en el repo.
 *   DEDALO_S3_REGION       región del bucket de assets (puede diferir de AWS_REGION)
 *
 * Si no está configurado, o el asset no es temporal, o falla la subida, se devuelve la URL original
 * (nunca rompe la generación).
 */
import { S3Client, PutObjectCommand, type ObjectCannedACL } from "@aws-sdk/client-s3";
import { fromIni } from "@aws-sdk/credential-providers";
import { randomUUID } from "crypto";
import { writeFile, mkdir, readFile } from "fs/promises";
import path from "path";

// Backend de persistencia: "local" guarda en public/assets (permanente en disco del server),
// "s3" sube al bucket público. Por defecto local hasta que S3 tenga permisos.
const STORE = (process.env.DEDALO_ASSET_STORE || "local").trim().toLowerCase();
const BUCKET = process.env.DEDALO_S3_BUCKET || "";
const PUBLIC_BASE = (process.env.DEDALO_S3_PUBLIC_BASE || "").replace(/\/$/, "");
const PREFIX = (process.env.DEDALO_S3_PREFIX || "dedalo").replace(/^\/|\/$/g, "");
const ACL = (process.env.DEDALO_S3_ACL || "").trim();
// Región del bucket de assets; puede diferir de AWS_REGION (que usa Bedrock para el LLM).
const REGION = process.env.DEDALO_S3_REGION || process.env.AWS_REGION || "us-east-1";
// Perfil de ~/.aws solo para S3 (opcional). Si está, el cliente S3 usa esas credenciales en lugar
// de la cadena por defecto (que aquí son las env AWS_* de Bedrock, de otra cuenta sin acceso a S3).
const PROFILE = (process.env.DEDALO_S3_PROFILE || "").trim();

let _client: S3Client | null = null;
function s3(): S3Client {
  return (_client ??= new S3Client({
    region: REGION,
    ...(PROFILE ? { credentials: fromIni({ profile: PROFILE }) } : {}),
  }));
}

/** Carpetas válidas dentro de `projects/<project_id>/` (ver cabecera del fichero). */
export type AssetFolder = "character" | "localizations" | "props" | "clips" | "cover" | "voices";

/**
 * Construye la clave (key) de un asset de proyecto: `projects/<projectId>/<folder>/<filename>`.
 * Pura y sin I/O (no sube nada): el prefijo de bucket (`DEDALO_S3_PREFIX`) se añade aparte, al subir.
 */
export function buildAssetKey(projectId: string, folder: AssetFolder, filename: string): string {
  const safeProject = String(projectId).replace(/^\/+|\/+$/g, "");
  const safeFile = String(filename).replace(/^\/+/, "");
  return `projects/${safeProject}/${folder}/${safeFile}`;
}

/** ¿Hay S3 configurado? (bucket + base pública) */
export function s3Configured(): boolean {
  return !!BUCKET && !!PUBLIC_BASE;
}

/** ¿Podemos persistir assets de alguna forma? (local siempre; s3 si está configurado) */
export function storageEnabled(): boolean {
  return STORE === "local" || s3Configured();
}

/** ¿Es una URL efímera (CDN temporal con firma que caduca)? Las nuestras locales y las ya-en-S3 no lo son. */
export function isEphemeral(url?: string | null): boolean {
  if (!url) return false;
  if (PUBLIC_BASE && url.startsWith(PUBLIC_BASE)) return false; // ya está en nuestro S3
  return url.includes("cdn.vulcano") || /[?&]Expires=\d+/.test(url) || /[?&](X-Amz-Expires|Signature)=/.test(url);
}

/** ¿Sigue viva una URL efímera (su Expires está en el futuro)? Para las no-efímeras, true. */
export function isAlive(url?: string | null): boolean {
  if (!url) return false;
  const m = url.match(/[?&]Expires=(\d+)/);
  if (!m) return true; // sin Expires explícito: asumimos viva
  return Number(m[1]) * 1000 > Date.now();
}

function extFromContentType(ct: string): string | null {
  const map: Record<string, string> = {
    "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp",
    "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3",
    "audio/mp3": "mp3", "audio/wav": "wav", "audio/webm": "weba",
  };
  return map[ct.split(";")[0].trim().toLowerCase()] ?? null;
}

function extFromUrl(url: string): string | null {
  const m = url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : null;
}

function contentTypeFromExt(ext: string): string {
  const map: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav",
  };
  return map[ext.toLowerCase()] || "application/octet-stream";
}

/**
 * Garantiza que una URL sea ABSOLUTA y accesible públicamente, para incrustarla en un HTML que vive
 * fuera de este servidor (p. ej. el export en S3). Si ya es http(s) la devuelve tal cual. Si es una
 * ruta local (`/assets/…`, servida desde public/) y hay S3 configurado, lee el fichero y lo sube,
 * devolviendo la URL del CDN. Si S3 no está activo, la deja igual (en local se sirve bien). Nunca lanza.
 */
export async function ensurePublicUrl(url: string | null | undefined, kind = "share-asset"): Promise<string | null> {
  if (!url) return url ?? null;
  if (/^https?:\/\//i.test(url)) return url; // ya absoluta
  if (!url.startsWith("/")) return url; // formato no reconocido: no tocar
  if (!(STORE === "s3" && s3Configured())) return url; // dev local: la ruta relativa sirve bien aquí
  try {
    const rel = url.split("?")[0].replace(/^\/+/, "");
    const buf = await readFile(path.join(process.cwd(), "public", rel));
    const ext = extFromUrl(url) || "bin";
    const safeKind = kind.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "share-asset";
    return await putPublicObject(`${safeKind}/${randomUUID()}.${ext}`, buf, contentTypeFromExt(ext));
  } catch (e) {
    console.error(`[storage] ensurePublicUrl no pudo subir ${url}:`, e);
    return url; // nunca romper el export por esto
  }
}

/**
 * Descarga el asset de `url` y lo sube a S3 público; devuelve la URL permanente.
 * Si S3 no está configurado, la URL no es efímera, o algo falla, devuelve `url` sin tocar.
 *
 * @param url  URL de origen (CDN temporal del proveedor).
 * @param kind categoría para organizar el prefijo (p. ej. "image", "video", "character", "cover").
 */
/**
 * Sube un objeto propio (p. ej. un HTML generado) a nuestro almacenamiento público y devuelve su URL.
 * A diferencia de `persistAsset`, no descarga nada: recibe el cuerpo ya en memoria y lo guarda en la
 * `key` indicada (bajo el prefijo configurado). Si S3 no está activo, lo escribe en public/ (URL relativa).
 *
 * @param key  ruta relativa dentro del prefijo, p. ej. "share/<token>/index.html".
 * @param body contenido del objeto.
 * @param contentType MIME (p. ej. "text/html; charset=utf-8").
 */
export async function putPublicObject(key: string, body: string | Buffer, contentType: string): Promise<string> {
  const cleanKey = key.replace(/^\/+/, "");
  const buf = typeof body === "string" ? Buffer.from(body, "utf-8") : body;
  if (STORE === "s3" && s3Configured()) {
    const fullKey = `${PREFIX}/${cleanKey}`;
    await s3().send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: fullKey,
        Body: buf,
        ContentType: contentType,
        ...(ACL ? { ACL: ACL as ObjectCannedACL } : {}),
      }),
    );
    return `${PUBLIC_BASE}/${fullKey}`;
  }
  // Backend local: public/<key> → URL relativa.
  const dest = path.join(process.cwd(), "public", cleanKey);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  return `/${cleanKey}`;
}

/**
 * Descarga el asset de `url` y lo sube a almacenamiento permanente, bajo
 * `projects/<projectId>/<folder>/<filename>` (ver cabecera del fichero). Si S3 no está configurado,
 * la URL no es efímera, o algo falla, devuelve `url` sin tocar (nunca rompe la generación).
 *
 * @param url            URL de origen (CDN temporal del proveedor).
 * @param opts.projectId id de la serie dueña del asset.
 * @param opts.folder    carpeta del proyecto (`character`, `localizations`, `props`, `clips`, `cover`).
 * @param opts.filename  nombre de fichero explícito (p. ej. `episode-E2.mp4`); por defecto un uuid con
 *                       la extensión detectada del content-type/URL.
 */
export async function persistAsset(
  url: string,
  opts: { projectId: string; folder: AssetFolder; filename?: string },
): Promise<string> {
  if (!url || !storageEnabled() || !isEphemeral(url)) return url;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`descarga ${res.status}`);
    const ct = res.headers.get("content-type") || "application/octet-stream";
    const body = Buffer.from(await res.arrayBuffer());
    const ext = extFromContentType(ct) || extFromUrl(url) || "bin";
    const name = opts.filename ?? `${randomUUID()}.${ext}`;
    const key = buildAssetKey(opts.projectId, opts.folder, name);

    // Backend S3 (si está activado y configurado).
    if (STORE === "s3" && s3Configured()) {
      const fullKey = `${PREFIX}/${key}`;
      await s3().send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: fullKey,
          Body: body,
          ContentType: ct,
          ...(ACL ? { ACL: ACL as ObjectCannedACL } : {}),
        }),
      );
      return `${PUBLIC_BASE}/${fullKey}`;
    }

    // Backend local: public/<key> → URL relativa permanente.
    const dest = path.join(process.cwd(), "public", key);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, body);
    return `/${key}`;
  } catch (e) {
    console.error(`[storage] persistAsset falló (${url.slice(0, 60)}…), se mantiene la URL original:`, e);
    return url; // nunca romper la generación por un fallo de persistencia
  }
}
