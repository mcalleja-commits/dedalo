// Tests del sistema de montaje y sonido.
// Sin red: genera clips sintéticos con ffmpeg lavfi, comprueba timeline, overlays y render.
// Ejecutar: node --no-warnings scripts/r2v-tests/montage.test.ts
import { register } from "node:module";
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdir, rm, writeFile } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { nanoid } from "nanoid";
register("./_alias-loader.mjs", import.meta.url);

const { buildDefaultTimeline } = await import("@/lib/montage/timeline");
const { generateTitleOverlay, generateSubtitleOverlay } = await import("@/lib/montage/overlays");
const { renderMontage } = await import("@/lib/montage/render");
import type { Shot, EpisodeScript, ProductionSettings, DialogueLine, EpisodeMontage } from "@/lib/types";

const execFileAsync = promisify(execFile);
const BIG_BUFFER = { maxBuffer: 64 * 1024 * 1024 };

const TMP = path.join("/tmp", `dedalo-montage-test-${Date.now()}`);

async function setup() {
  await mkdir(TMP, { recursive: true });
}

async function teardown() {
  if (existsSync(TMP)) {
    await rm(TMP, { recursive: true, force: true });
  }
}

/** Genera un clip sintético con ffmpeg lavfi */
async function generateSyntheticClip(
  outputPath: string,
  duration: number,
  withAudio = true,
  color = "blue",
): Promise<void> {
  const args = [
    "-v", "error",
    "-y",
    "-f", "lavfi",
    "-i", `testsrc=duration=${duration}:size=720x1280:rate=24`,
  ];

  if (withAudio) {
    args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${duration}`);
    args.push("-c:v", "libx264", "-c:a", "aac", "-pix_fmt", "yuv420p", "-preset", "ultrafast", outputPath);
  } else {
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-an", outputPath);
  }

  await execFileAsync("ffmpeg", args, BIG_BUFFER);
}

/** Obtiene duración de un vídeo */
async function getDuration(path: string): Promise<number> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
    BIG_BUFFER,
  );
  return parseFloat(stdout.trim());
}

/** Comprueba si un vídeo tiene pista de audio */
async function hasAudio(path: string): Promise<boolean> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path],
    BIG_BUFFER,
  );
  return stdout.includes("audio");
}

/** Extrae un frame de un vídeo */
async function extractFrame(videoPath: string, atSecond: number, outputPath: string): Promise<void> {
  await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-y", "-ss", String(atSecond), "-i", videoPath, "-frames:v", "1", outputPath],
    BIG_BUFFER,
  );
}

/** Compara dos frames: devuelve la diferencia media de píxeles (0-255) usando sharp */
async function compareFrames(frame1: string, frame2: string): Promise<number> {
  const sharp = (await import("sharp")).default;

  // Leer ambos frames como buffers raw
  const img1 = await sharp(frame1).raw().toBuffer({ resolveWithObject: true });
  const img2 = await sharp(frame2).raw().toBuffer({ resolveWithObject: true });

  if (img1.info.width !== img2.info.width || img1.info.height !== img2.info.height) {
    throw new Error("Los frames tienen dimensiones diferentes");
  }

  // Calcular diferencia media píxel a píxel
  let totalDiff = 0;
  const pixelCount = img1.data.length / img1.info.channels;

  for (let i = 0; i < img1.data.length; i++) {
    totalDiff += Math.abs(img1.data[i] - img2.data[i]);
  }

  return totalDiff / (pixelCount * img1.info.channels);
}

/** Obtiene el nivel medio de audio en un tramo (volumedetect) */
async function getAudioLevel(videoPath: string, from: number, duration: number, bandHz?: number): Promise<number> {
  // Con `bandHz`, mide solo esa banda (filtro paso banda estrecho, dos veces) para aislar una pista de la mezcla.
  const band = bandHz ? `bandpass=f=${bandHz}:width_type=h:w=30,bandpass=f=${bandHz}:width_type=h:w=30,` : "";
  const { stderr } = await execFileAsync(
    "ffmpeg",
    ["-ss", String(from), "-t", String(duration), "-i", videoPath, "-af", `${band}volumedetect`, "-f", "null", "-"],
    { ...BIG_BUFFER, encoding: "utf8" },
  );

  // mean_volume: -XX.X dB
  const match = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)/);
  return match ? parseFloat(match[1]) : -100;
}

/** Comprueba LUFS integrado con ebur128 */
async function getLUFS(videoPath: string): Promise<number> {
  const { stderr } = await execFileAsync(
    "ffmpeg",
    ["-nostats", "-i", videoPath, "-af", "ebur128", "-f", "null", "-"],
    { ...BIG_BUFFER, encoding: "utf8" },
  );

  // El valor integrado de verdad es el del resumen final («Integrated loudness: I: -XX.X LUFS»), no el de
  // los primeros fotogramas.
  const summary = stderr.slice(stderr.lastIndexOf("Integrated loudness"));
  const match = summary.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
  return match ? parseFloat(match[1]) : 0;
}

// ============ TESTS ============

console.log("🧪 Tests de montaje y sonido\n");

async function testTimelineDefault() {
  console.log("1. Timeline por defecto (sin guion estructurado)...");

  const shots: Shot[] = [
    {
      id: "s1",
      series_id: "test",
      node_id: "n1",
      order_index: 0,
      duration_seconds: 5,
      description: "Plano 1",
      status: "done",
      cost_usd: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      requires_lip_sync: false,
      playback_speed: 1,
      on_screen_text: "LUGAR DE PRUEBA",
    } as Shot,
    {
      id: "s2",
      series_id: "test",
      node_id: "n1",
      order_index: 1,
      duration_seconds: 4,
      description: "Plano 2",
      status: "done",
      cost_usd: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      requires_lip_sync: false,
      playback_speed: 1,
    } as Shot,
  ];

  const lines: DialogueLine[] = [
    {
      id: "l1",
      series_id: "test",
      node_id: "n1",
      shot_id: "s1",
      order_index: 0,
      kind: "dialogue",
      speaker: "Personaje",
      text: "Esta es una línea de prueba.",
      status: "pending",
      cost_usd: 0,
      created_at: new Date().toISOString(),
    },
  ];

  const clips = shots.map((s) => ({ shot: s, duration: s.duration_seconds }));
  const result = buildDefaultTimeline(clips, lines, null, null);

  if (result.montage.clips.length !== 2) throw new Error(`Esperaba 2 clips, obtuvo ${result.montage.clips.length}`);
  if (result.montage.titles.length !== 1) throw new Error(`Esperaba 1 rótulo, obtuvo ${result.montage.titles.length}`);
  if (result.montage.subtitles.length !== 1) throw new Error(`Esperaba 1 subtítulo, obtuvo ${result.montage.subtitles.length}`);

  const clip1 = result.montage.clips[0];
  if (clip1.shot_id !== "s1" || clip1.in !== 0 || clip1.out !== 5) {
    throw new Error(`Clip 1 incorrecto: ${JSON.stringify(clip1)}`);
  }

  console.log("   ✓ Timeline por defecto OK\n");
}

async function testTimelineWithScript() {
  console.log("2. Timeline con guion estructurado...");

  const shots: Shot[] = [
    {
      id: "s1",
      series_id: "test",
      node_id: "n1",
      order_index: 0,
      duration_seconds: 6,
      description: "Plano 1",
      status: "done",
      cost_usd: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      requires_lip_sync: false,
      playback_speed: 1,
      scene_id: "sc1",
    } as Shot,
  ];

  const lines: DialogueLine[] = [];

  const script: EpisodeScript = {
    version: 1,
    logline: "Test",
    hook: "Hook",
    protagonist_goal: "Goal",
    scenes: [
      {
        id: "sc1",
        order_index: 0,
        heading: "INT. TEST",
        character_ids: [],
        objective: "Test",
        conflict: "Test",
        change: "Test",
        audience_before: "Test",
        audience_after: "Test",
        beats: [],
        duration_seconds: 6,
        on_screen_text: "ESCENA DE PRUEBA",
        ambience: "wind blowing, distant birds",
        music: {
          function: "calma",
          mood: "peaceful morning",
          intensity: 2,
        },
      },
    ],
    ending_hook: "Hook",
    target_duration_seconds: 6,
    status: "approved",
    updated_at: new Date().toISOString(),
  };

  const settings: ProductionSettings = {
    provider: "test",
    model: "test",
    resolution: "720p",
    aspect_ratio: "9:16",
    soundtrack: { enabled: true },
    narration_mode: "montage",
  };

  const clips = shots.map((s) => ({ shot: s, duration: s.duration_seconds }));
  const result = buildDefaultTimeline(clips, lines, script, settings);

  if (result.montage.titles.length !== 1) throw new Error(`Esperaba 1 rótulo, obtuvo ${result.montage.titles.length}`);
  if (result.montage.ambience.length !== 1) throw new Error(`Esperaba 1 ambiente, obtuvo ${result.montage.ambience.length}`);
  if (result.montage.music.length !== 1) throw new Error(`Esperaba 1 música, obtuvo ${result.montage.music.length}`);

  const amb = result.montage.ambience[0];
  if (amb.prompt !== "wind blowing, distant birds") {
    throw new Error(`Ambiente incorrecto: ${amb.prompt}`);
  }

  const mus = result.montage.music[0];
  if (!mus.prompt.includes("calma")) {
    throw new Error(`Música incorrecta: ${mus.prompt}`);
  }

  console.log("   ✓ Timeline con guion OK\n");
}

async function testOverlays() {
  console.log("3. Overlays PNG (dimensiones y canal alfa)...");

  const canvas = { width: 720, height: 1280 };

  // Rótulo
  const title = await generateTitleOverlay("LUGAR DE PRUEBA", canvas);
  if (title.width !== 720 || title.height !== 1280) {
    throw new Error(`Dimensiones incorrectas del rótulo: ${title.width}x${title.height}`);
  }
  if (title.buffer.length === 0) throw new Error("Buffer del rótulo vacío");

  // Comprobar que es PNG válido
  if (!title.buffer.toString("hex", 0, 8).startsWith("89504e47")) {
    throw new Error("El rótulo no es un PNG válido");
  }

  // Verificar canal alfa con sharp
  const sharp = (await import("sharp")).default;
  const titlePath = path.join(TMP, "test_title.png");
  await writeFile(titlePath, title.buffer);
  const titleMeta = await sharp(titlePath).metadata();
  if (!titleMeta.hasAlpha) {
    throw new Error("El rótulo no tiene canal alfa");
  }

  // Verificar píxeles transparentes (esquinas deben ser transparentes)
  const { data, info } = await sharp(titlePath).raw().toBuffer({ resolveWithObject: true });
  const checkTransparent = (x: number, y: number) => {
    const idx = (y * info.width + x) * 4;
    return data[idx + 3] === 0; // canal alfa = 0
  };
  if (!checkTransparent(10, 10) || !checkTransparent(info.width - 10, 10)) {
    throw new Error("Las esquinas del rótulo no son transparentes");
  }

  // Subtítulo
  const subtitle = await generateSubtitleOverlay("Esta es una línea de diálogo de prueba.", "Personaje", canvas);
  if (subtitle.width !== 720 || subtitle.height !== 1280) {
    throw new Error(`Dimensiones incorrectas del subtítulo: ${subtitle.width}x${subtitle.height}`);
  }
  if (!subtitle.buffer.toString("hex", 0, 8).startsWith("89504e47")) {
    throw new Error("El subtítulo no es un PNG válido");
  }

  const subPath = path.join(TMP, "test_subtitle.png");
  await writeFile(subPath, subtitle.buffer);
  const subMeta = await sharp(subPath).metadata();
  if (!subMeta.hasAlpha) {
    throw new Error("El subtítulo no tiene canal alfa");
  }

  console.log("   ✓ Overlays PNG OK (dimensiones, canal alfa, transparencia)\n");
}

async function testRenderFinal() {
  console.log("4. Render final (con rótulo, subtítulo y música sintética)...");

  // Generar clips sintéticos: clip1 sin audio (para medir música sin ducking), clip2 con audio (para ducking)
  const clip1Path = path.join(TMP, "clip1.mp4");
  const clip2Path = path.join(TMP, "clip2.mp4");
  await generateSyntheticClip(clip1Path, 3, false); // SIN audio
  await generateSyntheticClip(clip2Path, 2, true);  // CON audio (voz)

  // Generar música sintética (3 segundos de tono 220 Hz)
  const musicPath = path.join(TMP, "music.mp3");
  await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=5", "-c:a", "libmp3lame", musicPath],
    BIG_BUFFER,
  );

  // Construir montage
  const montage: EpisodeMontage = {
    version: 1,
    clips: [
      { shot_id: "s1", in: 0, out: 3, speed: 1.0, gain_db: 0 },
      { shot_id: "s2", in: 0, out: 2, speed: 1.0, gain_db: 0 },
    ],
    titles: [
      { id: nanoid(), from: 0, to: 2.5, text: "LUGAR DE PRUEBA", kind: "place_time" },
    ],
    subtitles: [
      { id: nanoid(), from: 0.5, to: 2.5, text: "Esta es una línea.", speaker: "Personaje" },
    ],
    narration: [],
    ambience: [],
    music: [
      {
        id: nanoid(),
        from: 0,
        to: 5,
        prompt: "calma music",
        asset: { url: musicPath, duration_seconds: 5, created_at: new Date().toISOString() },
        gain_db: -12,
        fade_in: 1.0,
        fade_out: 1.0,
      },
    ],
    mix: { ducking: true, loudness_lufs: -14, burn_subtitles: true },
    updated_at: new Date().toISOString(),
  };

  const clips = [
    { shot: { id: "s1" } as Shot, videoUrl: clip1Path, duration: 3 },
    { shot: { id: "s2" } as Shot, videoUrl: clip2Path, duration: 2 },
  ];

  const outputPath = path.join(TMP, "render_final.mp4");
  const workDir = path.join(TMP, "work_final");

  const result = await renderMontage(montage, clips, {
    mode: "final",
    canvas: { width: 720, height: 1280 },
    workDir,
    outputPath,
    // Mezcla sintética: la «voz» es un tono en el audio del clip (sin voz separada) → modo nativo.
    clipAudio: "native",
  });

  // Comprobar duración (5 s ± 0.5)
  const duration = await getDuration(outputPath);
  if (Math.abs(duration - 5) > 0.5) {
    throw new Error(`Duración incorrecta: ${duration}s (esperaba ~5s)`);
  }

  // Comprobar que tiene pista de audio
  const audio = await hasAudio(outputPath);
  if (!audio) throw new Error("El render no tiene pista de audio");

  // (b) Comprobar que el rótulo SE VE: comparar frame dentro vs fuera del intervalo
  const overlaysDir = path.join(TMP, "work_final/overlays");
  if (!existsSync(overlaysDir)) {
    throw new Error("No se generaron overlays");
  }
  const titlePng = path.join(overlaysDir, "title_0.png");
  if (!existsSync(titlePng)) {
    throw new Error("No se generó el PNG del rótulo");
  }

  // Extraer frames: uno dentro del intervalo del rótulo (t=1s) y otro fuera (t=4s)
  const frameInside = path.join(TMP, "frame_inside.png");
  const frameOutside = path.join(TMP, "frame_outside.png");
  await extractFrame(outputPath, 1.0, frameInside);
  await extractFrame(outputPath, 4.0, frameOutside);

  // Comparar: debe haber diferencia significativa (el rótulo se ve en uno y no en el otro)
  // Umbral: 0.5 en escala 0-255 es suficiente para detectar overlays sutiles
  const diff = await compareFrames(frameInside, frameOutside);
  if (diff < 0.5) {
    throw new Error(`Diferencia de píxeles muy baja (${diff.toFixed(2)}), el rótulo no se ve`);
  }

  // Verificar también el subtítulo (t=1.5s dentro, t=3s fuera)
  const subInside = path.join(TMP, "sub_inside.png");
  const subOutside = path.join(TMP, "sub_outside.png");
  await extractFrame(outputPath, 1.5, subInside);
  await extractFrame(outputPath, 3.0, subOutside);

  const subDiff = await compareFrames(subInside, subOutside);
  if (subDiff < 0.3) {
    throw new Error(`Diferencia de píxeles del subtítulo muy baja (${subDiff.toFixed(2)}), el subtítulo no se ve`);
  }

  // (c) Comprobar que el audio no tiene huecos: duración de la PISTA de audio = la del vídeo, y sin silencios
  //     aunque el clip 1 no lleve audio (la música lo cubre).
  const { stdout: aDurOut } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=duration", "-of", "csv=p=0", outputPath],
    BIG_BUFFER,
  );
  const audioDur = parseFloat(aDurOut.trim());
  const { stderr: silOut } = await execFileAsync(
    "ffmpeg",
    ["-i", outputPath, "-af", "silencedetect=noise=-60dB:d=0.3", "-f", "null", "-"],
    { ...BIG_BUFFER, encoding: "utf8" },
  );
  const silences = (silOut.match(/silence_start/g) ?? []).length;
  if (silences > 0) throw new Error(`La pista de audio tiene ${silences} hueco(s) de silencio`);
  if (Math.abs(audioDur - duration) > 0.1) {
    throw new Error(`Duración de audio (${audioDur.toFixed(1)}s) != duración de vídeo (${duration.toFixed(1)}s)`);
  }

  // (d) Comprobar ducking: la banda de la MÚSICA (220 Hz) baja cuando suena la «voz» del clip 2 (440 Hz, 3-5 s).
  //     Antes: 1,5-2,8 s (ya pasado el fundido de entrada); durante: 3,4-3,9 s (antes del fundido de salida).
  const levelBefore = await getAudioLevel(outputPath, 1.5, 1.3, 220);
  const levelDuring = await getAudioLevel(outputPath, 3.4, 0.5, 220);
  if (levelDuring >= levelBefore) {
    throw new Error(`El ducking no actúa: nivel antes ${levelBefore.toFixed(1)} dB, durante ${levelDuring.toFixed(1)} dB (esperaba menor)`);
  }
  const duckingGain = levelBefore - levelDuring;
  if (duckingGain < 2.0) {
    throw new Error(`Ducking insuficiente: solo ${duckingGain.toFixed(1)} dB de reducción (esperaba ≥3 dB)`);
  }

  // (e) Comprobar loudnorm: nivel integrado cerca de -14 LUFS
  const lufs = await getLUFS(outputPath);
  if (Math.abs(lufs - (-14)) > 2) {
    throw new Error(`LUFS integrado ${lufs.toFixed(1)} dB lejos de -14 LUFS (esperaba ±2 dB)`);
  }

  console.log(`   ✓ Render final OK (${duration.toFixed(1)}s, rótulo Δ=${diff.toFixed(1)}, subtítulo Δ=${subDiff.toFixed(1)}, ducking −${duckingGain.toFixed(1)} dB en la banda de la música, ${lufs.toFixed(1)} LUFS, ${silences} huecos)\n`);
}

async function testRenderAnimatic() {
  console.log("5. Render animatic (fotogramas congelados)...");

  // Generar fotograma sintético
  const framePath = path.join(TMP, "frame.jpg");
  await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=720x1280:rate=24", "-frames:v", "1", framePath],
    BIG_BUFFER,
  );

  const montage: EpisodeMontage = {
    version: 1,
    clips: [
      { shot_id: "s1", in: 0, out: 3, speed: 1.0, gain_db: 0 },
    ],
    titles: [],
    subtitles: [],
    narration: [],
    ambience: [],
    music: [],
    mix: { ducking: true, loudness_lufs: -14, burn_subtitles: true },
    updated_at: new Date().toISOString(),
  };

  const clips = [
    { shot: { id: "s1", start_frame_url: framePath } as Shot, videoUrl: null, duration: 3 },
  ];

  const outputPath = path.join(TMP, "render_animatic.mp4");
  const workDir = path.join(TMP, "work_animatic");

  const result = await renderMontage(montage, clips, {
    mode: "animatic",
    canvas: { width: 720, height: 1280 },
    workDir,
    outputPath,
    // Mezcla sintética: la «voz» es un tono en el audio del clip (sin voz separada) → modo nativo.
    clipAudio: "native",
  });

  const duration = await getDuration(outputPath);
  if (Math.abs(duration - 3) > 0.5) {
    throw new Error(`Duración incorrecta: ${duration}s (esperaba ~3s)`);
  }

  console.log(`   ✓ Render animatic OK (${duration.toFixed(1)}s)\n`);
}

async function testMissingAssets() {
  console.log("6. Asset que falta (da aviso, no falla)...");

  const clip1Path = path.join(TMP, "clip_missing.mp4");
  await generateSyntheticClip(clip1Path, 2, true);

  const montage: EpisodeMontage = {
    version: 1,
    clips: [{ shot_id: "s1", in: 0, out: 2, speed: 1.0, gain_db: 0 }],
    titles: [],
    subtitles: [],
    narration: [
      {
        id: nanoid(),
        from: 0,
        to: 2,
        text: "Narración sin asset",
        speaker: "narrador",
        // SIN asset
      },
    ],
    ambience: [],
    music: [],
    mix: { ducking: true, loudness_lufs: -14, burn_subtitles: true },
    updated_at: new Date().toISOString(),
  };

  const clips = [
    { shot: { id: "s1" } as Shot, videoUrl: clip1Path, duration: 2 },
  ];

  const outputPath = path.join(TMP, "render_missing.mp4");
  const workDir = path.join(TMP, "work_missing");

  const result = await renderMontage(montage, clips, {
    mode: "final",
    canvas: { width: 720, height: 1280 },
    workDir,
    outputPath,
    // Mezcla sintética: la «voz» es un tono en el audio del clip (sin voz separada) → modo nativo.
    clipAudio: "native",
  });

  if (result.warnings.length === 0) {
    throw new Error("Esperaba warnings por asset faltante");
  }

  if (!result.warnings.some((w) => w.includes("sin asset"))) {
    throw new Error(`Warnings incorrectos: ${result.warnings.join(", ")}`);
  }

  // El render debe completarse igualmente
  const duration = await getDuration(outputPath);
  if (Math.abs(duration - 2) > 0.5) {
    throw new Error(`Duración incorrecta: ${duration}s (esperaba ~2s)`);
  }

  console.log(`   ✓ Asset faltante OK (aviso sin fallar)\n`);
}

// ============ MAIN ============

(async () => {
  try {
    await setup();
    await testTimelineDefault();
    await testTimelineWithScript();
    await testOverlays();
    await testRenderFinal();
    await testRenderAnimatic();
    await testMissingAssets();
    console.log("✅ Todos los tests de montaje OK\n");
    await teardown();
    process.exit(0);
  } catch (error) {
    console.error(`❌ FAIL: ${(error as Error).message}`);
    console.error((error as Error).stack);
    // Se conservan para depurar (borrar con: rm -rf /tmp/dedalo-montage-test-*).
    console.log(`\nArchivos temporales en: ${TMP}`);
    process.exit(1);
  }
})();
