/**
 * Merge con FFmpeg server-side.
 *
 * Concatena los clip_video_url de los planos de un nodo → escena (node.clip_video_url).
 * Decisión MVP: FFmpeg corre en el servidor de DEDALO (no sandbox externo).
 *
 * Estrategia defensiva:
 * - Si ffmpeg no está disponible, falla con un error claro (no rompe el proceso).
 * - Si las URLs son de Mock (placeholder), falla con un error claro (no intenta descargar).
 * - Usa un directorio temporal para los archivos descargados y el resultado.
 */

import { exec } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, rm, readFile } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { buildAssetKey, putPublicObject } from "@/lib/storage";

const execAsync = promisify(exec);

/**
 * Verifica si ffmpeg está disponible en el sistema.
 */
async function checkFFmpegAvailable(): Promise<boolean> {
  try {
    await execAsync("ffmpeg -version");
    return true;
  } catch {
    return false;
  }
}

/**
 * Concatena una lista de URLs de clips de vídeo con FFmpeg.
 * Devuelve la URL del resultado (o lanza error si falla).
 *
 * @param clipUrls       URLs de los clips a concatenar (en orden)
 * @param opts.projectId id de la serie (carpeta `projects/<projectId>/clips/`)
 * @param opts.filename  nombre del fichero final, p. ej. `episode-E2.mp4`
 * @returns URL pública permanente del montaje (S3 si está configurado; si no, `public/` local)
 */
export async function mergeClipsWithFFmpeg(clipUrls: string[], opts: { projectId: string; filename: string }): Promise<string> {
  const outputName = opts.filename.replace(/\.mp4$/i, "");
  // 1. Verifica que ffmpeg esté disponible
  const hasFFmpeg = await checkFFmpegAvailable();
  if (!hasFFmpeg) {
    throw new Error(
      "FFmpeg no está disponible en el servidor. Instala ffmpeg o ajusta la estrategia de merge."
    );
  }

  // 2. Verifica que las URLs no sean de Mock (placeholder)
  if (clipUrls.some((url) => url.includes("dedalo-mock.example.com"))) {
    throw new Error(
      "No se puede mergear clips de MockProvider (son placeholders). Usa proveedores reales."
    );
  }

  // 3. Crea directorio temporal
  const tmpDir = path.join(process.cwd(), ".tmp", `merge-${Date.now()}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    // 4. Descarga los clips (simplificado: asume URLs https accesibles)
    // En producción, usaríamos fetch + stream a disco
    const inputFiles: string[] = [];
    for (let i = 0; i < clipUrls.length; i++) {
      const url = clipUrls[i];
      const filePath = path.join(tmpDir, `clip-${i}.mp4`);

      // Descarga con curl (alternativa: fetch + writeFile)
      try {
        await execAsync(`curl -s -o "${filePath}" "${url}"`);
      } catch (error) {
        throw new Error(`Error descargando clip ${i} (${url}): ${error}`);
      }

      inputFiles.push(filePath);
    }

    // 5. Crea el archivo de lista de FFmpeg
    const listPath = path.join(tmpDir, "list.txt");
    const listContent = inputFiles.map((f) => `file '${f}'`).join("\n");
    await writeFile(listPath, listContent);

    // 6. Ejecuta FFmpeg: concat sin recodificación (copy codec)
    const outputPath = path.join(tmpDir, `${outputName}.mp4`);
    const ffmpegCmd = `ffmpeg -f concat -safe 0 -i "${listPath}" -c copy "${outputPath}"`;

    try {
      await execAsync(ffmpegCmd);
    } catch (error) {
      throw new Error(`FFmpeg falló al concatenar: ${error}`);
    }

    // 7. Sube el resultado a almacenamiento permanente: projects/<projectId>/clips/<filename>.
    const buf = await readFile(outputPath);
    const key = buildAssetKey(opts.projectId, "clips", opts.filename);
    const url = await putPublicObject(key, buf, "video/mp4");

    // Limpia el directorio temporal
    await rm(tmpDir, { recursive: true, force: true });

    return url;
  } catch (error) {
    // Limpia en caso de error
    if (existsSync(tmpDir)) {
      await rm(tmpDir, { recursive: true, force: true });
    }
    throw error;
  }
}
