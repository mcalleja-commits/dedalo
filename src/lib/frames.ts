/**
 * Extracción del último fotograma de un clip (continuidad entre clips encadenados).
 *
 * Cuando un job de vídeo termina, el plano siguiente con `transition: "continue"` necesita
 * empezar exactamente en el último fotograma de este clip (`Shot.last_frame_url`). Aquí lo
 * extraemos con FFmpeg, lo subimos con `putPublicObject` (S3 o `public/` local, según
 * `src/lib/storage.ts`) y devolvemos su URL permanente.
 *
 * Nunca debe romper el job de vídeo que ya terminó: cualquier fallo (FFmpeg ausente, descarga,
 * extracción, subida) se registra y la función devuelve `null`. El plano simplemente se queda sin
 * `last_frame_url` y `applyContinuity` no podrá encadenar el siguiente plano hasta que se resuelva.
 */
import { exec } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, readFile, rm } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { buildAssetKey, putPublicObject } from "@/lib/storage";

const execAsync = promisify(exec);

/** ¿Hay un binario `ffmpeg` disponible en este servidor? */
async function ffmpegAvailable(): Promise<boolean> {
  try {
    await execAsync("ffmpeg -version");
    return true;
  } catch {
    return false;
  }
}

/**
 * Extrae el último fotograma de un clip de vídeo con FFmpeg y lo sube a almacenamiento permanente.
 *
 * Descarga primero el clip a un temporal (igual que `mergeClipsWithFFmpeg` en `merge.ts`) porque no
 * todos los builds de FFmpeg traen soporte TLS/HTTPS para leer la URL directamente; así el comando de
 * FFmpeg solo trabaja con un fichero local, que es la parte fácil de probar sin tocar red de nuevo.
 *
 * `-sseof -0.1`: busca 0.1s antes del final del contenedor (un `-sseof -0` o decodificar el último
 * frame exacto falla en bastantes contenedores/códecs; 0.1s antes es el margen que recomienda FFmpeg
 * para esto). `-frames:v 1`: decodifica y escribe solo ese fotograma, como JPEG.
 *
 * @param clipUrl   URL pública del clip de vídeo ya generado.
 * @param projectId id de la serie dueña del clip (carpeta `projects/<projectId>/clips/`).
 * @returns la URL pública del fotograma, o `null` si algo falla (se registra el error, nunca lanza).
 */
export async function extractLastFrame(clipUrl: string, projectId: string): Promise<string | null> {
  if (!clipUrl) return null;

  if (!(await ffmpegAvailable())) {
    console.error("[frames] ffmpeg no está disponible en este servidor; no se extrae el último fotograma.");
    return null;
  }

  const tmpDir = path.join(process.cwd(), ".tmp", `frame-${Date.now()}-${randomUUID()}`);
  await mkdir(tmpDir, { recursive: true });
  const inputPath = path.join(tmpDir, "clip.mp4");
  const outputPath = path.join(tmpDir, "frame.jpg");

  try {
    const res = await fetch(clipUrl);
    if (!res.ok) throw new Error(`descarga del clip devolvió ${res.status}`);
    await writeFile(inputPath, Buffer.from(await res.arrayBuffer()));

    // `-update 1`: escribe un único fichero de imagen en vez de esperar un patrón de secuencia
    // (sin esto, FFmpeg solo avisa y funciona igual, pero versiones futuras podrían exigirlo).
    await execAsync(`ffmpeg -y -sseof -0.1 -i "${inputPath}" -frames:v 1 -update 1 -q:v 2 "${outputPath}"`);

    const frameBuf = await readFile(outputPath);
    const key = buildAssetKey(projectId, "clips", `frame-${randomUUID()}.jpg`);
    return await putPublicObject(key, frameBuf, "image/jpeg");
  } catch (e) {
    console.error(`[frames] No se pudo extraer el último fotograma de ${clipUrl}:`, e);
    return null;
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
