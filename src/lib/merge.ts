/**
 * Merge con FFmpeg server-side.
 *
 * Concatena los clip_video_url de los planos de un nodo → episodio (node.clip_video_url).
 * Decisión MVP: FFmpeg corre en el servidor de DEDALO (no sandbox externo).
 *
 * Estrategia defensiva:
 * - Si ffmpeg no está disponible, falla con un error claro (no rompe el proceso).
 * - Si las URLs son de Mock (placeholder), falla con un error claro (no intenta descargar).
 * - Una descarga fallida (404, HTML de error) falla con el número de clip, no se cuela como vídeo.
 * - Antes de unir, mira cada clip con ffprobe (`concatLocalClips`):
 *   · todos iguales (códec, tamaño, fps, audio): se unen sin recodificar; a los que llegan SIN pista de
 *     audio se les pone silencio antes. Pasó el 20-12-2026 en E1 de «Los Siete Reinos»: el clip 7 vino
 *     del modelo sin audio y el montaje quedó con un hueco de 6 s en la pista de sonido (el audio se
 *     descuadraba o la reproducción se cortaba a partir de ahí).
 *   · distintos (otro modelo, otra resolución u otros fps): se recodifica todo al formato del primero.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, rm, readFile, stat } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { buildAssetKey, putPublicObject } from "@/lib/storage";

const execFileAsync = promisify(execFile);
const BIG_BUFFER = { maxBuffer: 64 * 1024 * 1024 };

async function checkFFmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"]);
    await execFileAsync("ffprobe", ["-version"]);
    return true;
  } catch {
    return false;
  }
}

/** Lo que importa de un clip para saber si se puede unir sin recodificar. */
export type ClipProbe = {
  duration: number;
  video: { codec: string; width: number; height: number; fps: string; pix_fmt: string } | null;
  audio: { codec: string; sample_rate: number; channels: number } | null;
};

export async function probeClip(file: string): Promise<ClipProbe> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels:format=duration", "-of", "json", file],
    BIG_BUFFER,
  );
  const j = JSON.parse(stdout) as {
    streams?: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; pix_fmt?: string; sample_rate?: string; channels?: number }[];
    format?: { duration?: string };
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const a = j.streams?.find((s) => s.codec_type === "audio");
  return {
    duration: Number(j.format?.duration ?? 0),
    video: v ? { codec: v.codec_name, width: v.width ?? 0, height: v.height ?? 0, fps: v.r_frame_rate ?? "", pix_fmt: v.pix_fmt ?? "" } : null,
    audio: a ? { codec: a.codec_name, sample_rate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0 } : null,
  };
}

const videoKey = (p: ClipProbe) => JSON.stringify(p.video);
const audioKey = (p: ClipProbe) => JSON.stringify(p.audio);

/** "24/1" → 24; "30000/1001" → 29.97. */
function fpsNumber(fps: string): number {
  const [n, d] = fps.split("/").map(Number);
  return d ? n / d : n || 24;
}

/**
 * Une clips locales en `outputPath`. Devuelve cómo lo ha hecho (para el log y los tests).
 * - "copy": sin recodificar (todos iguales), con silencio añadido a los que no traen audio.
 * - "reencode": formatos distintos → H.264/AAC con el tamaño y los fps del primer clip.
 */
export async function concatLocalClips(inputFiles: string[], outputPath: string, workDir: string): Promise<{ mode: "copy" | "reencode"; silentAdded: number[] }> {
  if (inputFiles.length === 0) throw new Error("no hay clips que unir");
  const probes = await Promise.all(inputFiles.map(probeClip));
  probes.forEach((p, i) => {
    if (!p.video) throw new Error(`el clip ${i + 1} no tiene pista de vídeo (¿descarga corrupta?)`);
  });
  const silentAdded = probes.map((p, i) => (p.audio ? -1 : i)).filter((i) => i >= 0);
  const withAudio = probes.filter((p) => p.audio);
  const sameVideo = probes.every((p) => videoKey(p) === videoKey(probes[0]));
  const sameAudio = withAudio.every((p) => audioKey(p) === audioKey(withAudio[0]));
  const silentAac = withAudio.length === 0 || withAudio[0].audio?.codec === "aac";

  if (sameVideo && sameAudio && silentAac) {
    // Sin recodificar. Solo los clips sin audio se reescriben con una pista de silencio con el mismo
    // formato que las demás (el vídeo se copia tal cual).
    const files = [...inputFiles];
    if (withAudio.length > 0) {
      const a = withAudio[0].audio!;
      const layout = a.channels === 1 ? "mono" : "stereo";
      for (const i of silentAdded) {
        const out = path.join(workDir, `clip-${i}-sound.mp4`);
        await execFileAsync(
          "ffmpeg",
          ["-v", "error", "-y", "-i", inputFiles[i], "-f", "lavfi", "-i", `anullsrc=r=${a.sample_rate}:cl=${layout}`,
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-t", String(probes[i].duration), out],
          BIG_BUFFER,
        );
        files[i] = out;
      }
    }
    const listPath = path.join(workDir, "list.txt");
    await writeFile(listPath, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"));
    await execFileAsync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", "-movflags", "+faststart", outputPath], BIG_BUFFER);
    return { mode: "copy", silentAdded: withAudio.length > 0 ? silentAdded : [] };
  }

  // Formatos distintos: se recodifica todo al tamaño y los fps del primero (con bandas si cambia la
  // proporción) y el audio a AAC estéreo 48 kHz; un clip sin audio pone silencio de su duración.
  const { width, height, fps } = probes[0].video!;
  const rate = fpsNumber(fps);
  const args: string[] = ["-v", "error", "-y"];
  inputFiles.forEach((f) => args.push("-i", f));
  for (const p of probes) {
    if (!p.audio) args.push("-f", "lavfi", "-t", String(p.duration), "-i", "anullsrc=r=48000:cl=stereo");
  }
  const filters: string[] = [];
  let silentIdx = inputFiles.length;
  const concatInputs: string[] = [];
  probes.forEach((p, i) => {
    filters.push(
      `[${i}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${rate},format=yuv420p[v${i}]`,
    );
    const aIn = p.audio ? `[${i}:a:0]` : `[${silentIdx++}:a:0]`;
    filters.push(`${aIn}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${p.duration}[a${i}]`);
    concatInputs.push(`[v${i}][a${i}]`);
  });
  filters.push(`${concatInputs.join("")}concat=n=${probes.length}:v=1:a=1[v][a]`);
  args.push(
    "-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", outputPath,
  );
  await execFileAsync("ffmpeg", args, BIG_BUFFER);
  return { mode: "reencode", silentAdded };
}

/**
 * Concatena una lista de URLs de clips de vídeo con FFmpeg.
 *
 * @param clipUrls       URLs de los clips a concatenar (en orden)
 * @param opts.projectId id de la serie (carpeta `projects/<projectId>/clips/`)
 * @param opts.filename  nombre del fichero final, p. ej. `episode-E2.mp4`
 * @returns URL pública permanente del montaje (S3 si está configurado; si no, `public/` local)
 */
export async function mergeClipsWithFFmpeg(clipUrls: string[], opts: { projectId: string; filename: string }): Promise<string> {
  const outputName = opts.filename.replace(/\.mp4$/i, "");
  if (!(await checkFFmpegAvailable())) {
    throw new Error("FFmpeg no está disponible en el servidor. Instala ffmpeg o ajusta la estrategia de merge.");
  }
  if (clipUrls.some((url) => url.includes("dedalo-mock.example.com"))) {
    throw new Error("No se puede mergear clips de MockProvider (son placeholders). Usa proveedores reales.");
  }

  // Única (01-01-2027): dos merges en el mismo milisegundo compartían carpeta y se pisaban los clips.
  const tmpDir = path.join(process.cwd(), ".tmp", `merge-${Date.now()}-${randomUUID().slice(0, 8)}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    const inputFiles: string[] = [];
    for (let i = 0; i < clipUrls.length; i++) {
      const filePath = path.join(tmpDir, `clip-${i}.mp4`);
      try {
        // -f: un 404/500 es error (sin él se guardaba la página de error como si fuera el clip).
        await execFileAsync("curl", ["-fsSL", "-o", filePath, clipUrls[i]], BIG_BUFFER);
        if ((await stat(filePath)).size === 0) throw new Error("fichero vacío");
      } catch (error) {
        throw new Error(`Error descargando el clip ${i + 1} (${clipUrls[i]}): ${(error as Error).message ?? error}`);
      }
      inputFiles.push(filePath);
    }

    const outputPath = path.join(tmpDir, `${outputName}.mp4`);
    try {
      const how = await concatLocalClips(inputFiles, outputPath, tmpDir);
      console.log(
        `[merge] ${opts.filename}: ${clipUrls.length} clip(s), ${how.mode === "copy" ? "sin recodificar" : "recodificado"}` +
          (how.silentAdded.length ? `; silencio en el/los clip(s) ${how.silentAdded.map((i) => i + 1).join(", ")} (llegaron sin audio)` : ""),
      );
    } catch (error) {
      throw new Error(`FFmpeg falló al concatenar: ${(error as Error).message ?? error}`);
    }

    const buf = await readFile(outputPath);
    const key = buildAssetKey(opts.projectId, "clips", opts.filename);
    const url = await putPublicObject(key, buf, "video/mp4");
    await rm(tmpDir, { recursive: true, force: true });
    return url;
  } catch (error) {
    if (existsSync(tmpDir)) await rm(tmpDir, { recursive: true, force: true });
    throw error;
  }
}
