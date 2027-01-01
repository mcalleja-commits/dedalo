/**
 * Renderiza el montaje final del episodio con ffmpeg.
 *
 * - Recortes y velocidad por clip (speed 0.75-1.25; fuera de eso, congela el último fotograma).
 * - Concat (reutiliza lógica de merge.ts: normalizar formatos, pista silenciosa si falta audio).
 * - Overlays con fundido (enable='between(t,a,b)', fade con alpha en el stream de la imagen).
 * - Mezcla de audio ÚNICA: audio de clips + narración TTS + ambientes (bucle) + música (fades) +
 *   ducking (sidechaincompress ratio 2.5, attack 200, release 1500) + loudnorm -14 LUFS.
 * - Modo "animatic": clips que faltan → fotograma congelado durante su duración, o cartón negro.
 */

import { renderVoiceFx, RADIO_LEAD_SECONDS, VOICE_FX_VERSION } from "./voice-fx-render";
import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, rename } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import type { DialogueLine, EpisodeMontage, Shot } from "@/lib/types";
import { stemsValid } from "@/lib/audio/stems";
import { buildDubMontage, type DubVoice } from "./dub-mix";
import { probeClip, type ClipProbe } from "@/lib/merge";
import type { CanvasDimensions } from "./overlays";
import { generateTitleOverlay, generateSubtitleOverlay, generateStoryboardCard, subtitleCards } from "./overlays";
import { syncVoices, clipSpans, SUBTITLE_TAIL_S, type ClipAudioAnalysis } from "./voice-sync";
import { retimeAnchored } from "./anchors";
import { analyzeClipAudio, measureLufs, gainToTarget } from "./audio-analysis";
import { continueTrimSeconds } from "./continue-trim";

const execFileAsync = promisify(execFile);
const BIG_BUFFER = { maxBuffer: 128 * 1024 * 1024 };

/** Opciones de render del montaje. */
export interface RenderOptions {
  /** Modo: "final" (con clips reales) o "animatic" (fotogramas congelados si falta el clip). */
  mode: "final" | "animatic";
  /** Dimensiones del canvas (aspecto de la serie). */
  canvas: CanvasDimensions;
  /** Directorio de trabajo temporal. */
  workDir: string;
  /** Ruta de salida del vídeo final. */
  outputPath: string;
  /**
   * Idioma de DOBLAJE (BCP-47). Sin él, el original de siempre. Con él: fondo sin voz de cada clip, tomas
   * dobladas en su sitio, subtítulos y rótulos del idioma, y los efectos `dub_only` (ver `dub-mix.ts`).
   */
  lang?: string | null;
  /** Frases del episodio con sus traducciones (obligatorio con `lang`). */
  lines?: DialogueLine[] | null;
  /** `ProductionSettings.clip_audio`: "native" (por defecto) = el audio del clip con sus efectos; "scene_mix" = de todos solo la voz. */
  clipAudio?: "scene_mix" | "native" | null;
}

/** Resultado del render. */
export interface RenderResult {
  outputPath: string;
  duration: number;
  warnings: string[];
  /** Solapes de voz que no se pudieron resolver (QA). */
  conflicts: string[];
  /** Montaje con subtítulos y narración ajustados al audio real (se guarda en el nodo). */
  montage: EpisodeMontage;
}

/** Sonoridad de referencia de cada pista antes de su gain_db (LUFS): voces al mismo nivel. */
export const STEM_LUFS = { dialogue: -20, clip_fx: -26, narration: -19, music: -20, ambience: -20 } as const;

/** Información de un clip para el render (shot + URL del vídeo + duración real). */
export interface ClipData {
  shot: Shot;
  videoUrl: string | null;
  duration: number; // duración real (sondeo) o planificada
}

/**
 * Renderiza el montaje final del episodio.
 *
 * @param montage   Timeline de montaje
 * @param clips     Datos de los clips (shot + URL + duración)
 * @param opts      Opciones de render
 */
export async function renderMontage(
  inputMontage: EpisodeMontage,
  clips: ClipData[],
  opts: RenderOptions,
): Promise<RenderResult> {
  const warnings: string[] = [];
  const { workDir, canvas, mode } = opts;
  let montage = inputMontage;

  await mkdir(workDir, { recursive: true });

  try {
    // -1. CONTINUACIONES: el arranque que repite el final del clip anterior se salta (ver continue-trim.ts).
    montage = await autoTrimContinues(montage, clips, canvas, workDir, warnings);
    // 0. AUDIO REAL: baja cada clip una vez, mide si trae audio y dónde hay voz, y ajusta subtítulos
    //    y narración a esa voz (antes iban por estimación y la voz en off pisaba el diálogo).
    const analyses = await analyzeClips(montage, clips, workDir, warnings);
    await transcribeDialogueClips(montage, clips, analyses, workDir);
    montage = await withRealNarrationDurations(montage, workDir);
    // Rótulos, música y ambientes anclados a sus planos: segundos según la duración real de cada plano.
    montage = retimeAnchored(montage);
    const synced = syncVoices(montage, analyses);
    montage = await narrationSubtitles(synced.montage, workDir);
    warnings.push(...synced.warnings);
    // DOBLAJE: sobre el original sincronizado (tramo exacto de cada voz), las tomas del idioma en su sitio.
    let dubVoices: DubVoice[] | null = null;
    if (opts.lang) {
      const dub = buildDubMontage(montage, opts.lines ?? [], opts.lang);
      montage = dub.montage;
      dubVoices = dub.voices;
      warnings.push(...dub.warnings);
    }

    // 1. VÍDEO: procesar clips con recortes/velocidad y concatenar
    const videoSegments = await processVideoClips(montage, clips, canvas, workDir, mode, warnings);
    const baseVideo = path.join(workDir, "base.mp4");
    await concatVideoSegments(videoSegments, baseVideo, workDir);

    // 2. OVERLAYS: generar PNG de rótulos y subtítulos
    const overlays = await generateOverlays(montage, canvas, workDir);

    // 3. COMPONER: aplicar overlays con fundido sobre el vídeo base
    const videoWithOverlays = path.join(workDir, "video_overlays.mp4");
    await applyOverlays(baseVideo, overlays, videoWithOverlays, montage);

    // 4. AUDIO: mezcla única (clips + narración + ambiente + música + ducking + loudnorm)
    const finalAudio = path.join(workDir, "audio_final.wav");
    // Duración en pantalla = material / velocidad (antes multiplicaba: a 0,8× el audio salía más corto y
    // el episodio se cortaba por el final).
    const totalDuration = clipSpans(montage).at(-1)?.to ?? 0;
    await mixAudio(montage, clips, videoSegments, finalAudio, totalDuration, workDir, warnings, dubVoices, (opts.clipAudio ?? "native") === "scene_mix");

    // 5. UNIÓN: vídeo + audio → salida final
    await execFileAsync(
      "ffmpeg",
      [
        "-v", "error",
        "-y",
        "-i", videoWithOverlays,
        "-i", finalAudio,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-shortest",
        "-movflags", "+faststart",
        opts.outputPath,
      ],
      BIG_BUFFER,
    );

    const duration = await getVideoDuration(opts.outputPath);

    return { outputPath: opts.outputPath, duration, warnings, conflicts: synced.conflicts, montage };
  } catch (error) {
    throw new Error(`Error al renderizar el montaje: ${(error as Error).message}`);
  }
}

/**
 * Recorte automático de entrada en cada clip "continue" (31-12-2026): busca en sus primeros 2 s el fotograma
 * que casa con el último que se ve del anterior y empieza ahí. Respeta un recorte puesto a mano (`in` > 0 que no
 * es el automático) y nunca corta la primera frase del clip.
 */
async function autoTrimContinues(montage: EpisodeMontage, clips: ClipData[], canvas: CanvasDimensions, workDir: string, warnings: string[]): Promise<EpisodeMontage> {
  const out = montage.clips.map((c) => ({ ...c }));
  let changed = false;
  for (let i = 1; i < out.length; i++) {
    const mc = out[i];
    const cd = clips.find((c) => c.shot.id === mc.shot_id);
    const pd = clips.find((c) => c.shot.id === out[i - 1].shot_id);
    if (!cd?.videoUrl || !pd?.videoUrl || (cd.shot.transition ?? "continue") !== "continue") continue;
    const manual = mc.in > 0.001 && !(mc.auto_in != null && Math.abs(mc.in - mc.auto_in) < 0.005);
    if (manual) continue;
    try {
      const a = path.join(workDir, `clip_${i - 1}.mp4`);
      const b = path.join(workDir, `clip_${i}.mp4`);
      if (!existsSync(a)) await downloadFile(pd.videoUrl, a);
      if (!existsSync(b)) await downloadFile(cd.videoUrl, b);
      const speech = stemsValid(cd.shot) ? cd.shot.audio_stems!.speech : [];
      const maxTrim = speech.length ? Math.max(0, speech[0][0] - 0.15) : undefined;
      const r = await continueTrimSeconds(a, out[i - 1].out, b, { aspect: canvas.width / canvas.height, maxTrim });
      const next = r.trim > 0 && r.trim < mc.out - 1 ? r.trim : 0;
      if (Math.abs(next - (mc.auto_in ?? 0)) > 0.005 || Math.abs(mc.in - next) > 0.005) {
        mc.in = next;
        mc.auto_in = next || null;
        changed = true;
      }
      if (next) console.log(`[montage] clip ${i + 1} (continue): se salta ${next.toFixed(2)} s del arranque que repetía el final del anterior`);
    } catch (e) {
      warnings.push(`Clip ${i + 1}: no se pudo comprobar el arranque de la continuación (${String((e as Error).message ?? e).slice(0, 60)}).`);
    }
  }
  return changed ? { ...montage, clips: out } : montage;
}

/**
 * Subtítulos de las voces en off (31-12-2026), como el skill video-motion: de la primera a la última palabra
 * medidas en SU audio (sin el silencio del principio y del final del TTS) + SUBTITLE_TAIL_S. Sustituyen a los
 * de la pasada anterior (`narration_id`). Un diálogo en cuadro que coincida manda: la voz en off se corta antes.
 */
async function narrationSubtitles(montage: EpisodeMontage, workDir: string): Promise<EpisodeMontage> {
  const own = montage.subtitles.filter((x) => !x.narration_id);
  const added: EpisodeMontage["subtitles"] = [];
  for (const n of montage.narration) {
    if (!n.asset?.url || !n.text.trim()) continue;
    const file = path.join(workDir, `narr_${n.id}.mp3`);
    let a = 0;
    let b = n.asset.duration_seconds ?? n.to - n.from;
    try {
      if (!existsSync(file)) await downloadFile(n.asset.url, file);
      const sp = (await analyzeClipAudio(file)).speech;
      if (sp.length) {
        a = sp[0][0];
        b = sp[sp.length - 1][1];
      }
    } catch {
      // Sin medir: el tramo entero de la frase.
    }
    const from = Math.round((n.from + a) * 100) / 100;
    const to = Math.round((n.from + b + SUBTITLE_TAIL_S) * 100) / 100;
    if (to - from < 0.3) continue;
    const speaker = n.speaker && n.speaker.toLowerCase() !== "narrador" ? n.speaker : null;
    added.push({ id: `sub_${n.id}`, narration_id: n.id, line_id: n.line_id ?? null, shot_id: null, speaker, text: n.text, from, to, voice_from: from, voice_to: Math.round((n.from + b) * 100) / 100 });
  }
  const all = [...own, ...added].sort((x, y) => x.from - y.from);
  for (let k = 1; k < all.length; k++) {
    if (all[k].from < all[k - 1].to) all[k - 1] = { ...all[k - 1], to: Math.round(all[k].from * 100) / 100 };
  }
  return { ...montage, subtitles: all };
}

/** Narraciones con audio pero sin duración guardada: se bajan ya (el mix las reutiliza) y se miden. */
async function withRealNarrationDurations(montage: EpisodeMontage, workDir: string): Promise<EpisodeMontage> {
  const narration = await Promise.all(
    montage.narration.map(async (n) => {
      if (!n.asset?.url || (n.asset.duration_seconds ?? 0) > 0) return n;
      const file = path.join(workDir, `narr_${n.id}.mp3`);
      try {
        if (!existsSync(file)) await downloadFile(n.asset.url, file);
        const d = await getVideoDuration(file);
        return Number.isFinite(d) && d > 0 ? { ...n, asset: { ...n.asset, duration_seconds: d } } : n;
      } catch {
        return n;
      }
    }),
  );
  return { ...montage, narration };
}

/**
 * Transcribe las ventanas de voz de los clips con subtítulo (para distinguir la voz de los efectos y
 * colocar cada frase donde se oye; ver `speech-transcribe.ts`). Si no está disponible, esos clips siguen
 * solo con la envolvente. Coste < 1 céntimo por episodio, en caché entre renders.
 */
async function transcribeDialogueClips(
  montage: EpisodeMontage,
  clips: ClipData[],
  analyses: (ClipAudioAnalysis | undefined)[],
  workDir: string,
): Promise<void> {
  const { transcribeSpeechWindows, STT_COST_PER_SECOND } = await import("./speech-transcribe");
  const withSubs = new Set(montage.subtitles.map((s) => s.shot_id).filter(Boolean));
  let seconds = 0;
  let next = 0;
  const worker = async () => {
    while (next < montage.clips.length) {
      const i = next++;
      const a = analyses[i];
      const shotId = montage.clips[i].shot_id;
      if (!a?.has_audio || !a.speech.length || !withSubs.has(shotId)) continue;
      const cd = clips.find((c) => c.shot.id === shotId);
      const voiceFile = path.join(workDir, `voice_${i}.mp3`);
      const useVoice = existsSync(voiceFile) && !!cd?.shot.audio_stems?.voice_url;
      const url = useVoice ? cd!.shot.audio_stems!.voice_url : (cd?.videoUrl ?? shotId);
      const r = await transcribeSpeechWindows(useVoice ? voiceFile : path.join(workDir, `clip_${i}.mp4`), a.speech, url, workDir);
      if (r) {
        analyses[i] = { ...a, speech: r.windows, texts: r.texts, voiced: a.speech };
        seconds += r.seconds;
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (seconds > 0) console.log(`[montage] voz transcrita para subtítulos: ${seconds.toFixed(1)} s (~$${(seconds * STT_COST_PER_SECOND).toFixed(4)})`);
}

/** Baja cada clip (4 a la vez) a `clip_i.mp4` y mide su audio; un clip que no se pueda medir queda sin medir. */
/**
 * Tramos de habla de la voz aislada, afinados (30-12-2026, cabina del Mustang): con un motor de fondo, el
 * ruido que se cuela en la pista de voz hacía que la separación diera UN tramo de 7-11 s («Jack habla todo
 * el clip») y la voz en off no encontraba hueco. Se cruzan con la envolvente medida en la propia pista de
 * voz y se quitan los golpes de menos de 0,3 s (jadeos, chasquidos). Si el cruce no deja nada, los de antes.
 */
async function refineStemSpeech(stem: [number, number][], voiceFile: string): Promise<[number, number][]> {
  const MIN = 0.3;
  try {
    const env = (await analyzeClipAudio(voiceFile)).speech;
    const out: [number, number][] = [];
    for (const [es, ee] of env) {
      for (const [ss, se] of stem) {
        const s = Math.max(es, ss);
        const e = Math.min(ee, se);
        if (e - s >= MIN) out.push([s, e]);
      }
    }
    return out.length ? out.sort((x, y) => x[0] - y[0]) : stem;
  } catch {
    return stem;
  }
}

async function analyzeClips(montage: EpisodeMontage, clips: ClipData[], workDir: string, warnings: string[]): Promise<(ClipAudioAnalysis | undefined)[]> {
  const out: (ClipAudioAnalysis | undefined)[] = new Array(montage.clips.length).fill(undefined);
  let next = 0;
  const worker = async () => {
    while (next < montage.clips.length) {
      const i = next++;
      const url = clips.find((c) => c.shot.id === montage.clips[i].shot_id)?.videoUrl;
      if (!url) continue;
      const file = path.join(workDir, `clip_${i}.mp4`);
      const shot = clips.find((c) => c.shot.id === montage.clips[i].shot_id)?.shot;
      try {
        if (!existsSync(file)) await downloadFile(url, file);
        // Con la voz aislada del clip (`audio_stems`), el habla se mide en ELLA: sin efectos, música ni
        // ambiente que se confundan con la voz, cada frase sale al milisegundo (subtítulos exactos).
        if (shot && shot.clip_video_url === url && stemsValid(shot)) {
          const voiceFile = path.join(workDir, `voice_${i}.mp3`);
          if (!existsSync(voiceFile)) await downloadFile(shot.audio_stems!.voice_url, voiceFile);
          const stemSpeech = shot.audio_stems!.speech.map(([a, b]) => [a, b] as [number, number]);
          out[i] = { has_audio: true, speech: await refineStemSpeech(stemSpeech, voiceFile) };
          continue;
        }
        out[i] = await analyzeClipAudio(file);
      } catch (e) {
        warnings.push(`Clip ${i + 1}: no se pudo medir su audio (${String((e as Error).message ?? e).slice(0, 80)}).`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

/**
 * Procesa los clips con recortes, velocidad y formato normalizado.
 * Devuelve las rutas de los segmentos de vídeo listos para concatenar.
 */
async function processVideoClips(
  montage: EpisodeMontage,
  clips: ClipData[],
  canvas: CanvasDimensions,
  workDir: string,
  mode: "final" | "animatic",
  warnings: string[],
): Promise<string[]> {
  const segments: string[] = [];

  for (let i = 0; i < montage.clips.length; i++) {
    const mc = montage.clips[i];
    const clipData = clips.find((c) => c.shot.id === mc.shot_id);

    if (!clipData) {
      warnings.push(`Clip ${mc.shot_id} no encontrado en los datos`);
      continue;
    }

    const segPath = path.join(workDir, `seg_${i}.mp4`);
    const { in: inPoint, out: outPoint, speed } = mc;
    const requestedDuration = (outPoint - inPoint) / (speed ?? 1.0);

    if (!clipData.videoUrl || mode === "animatic") {
      // Modo animatic o clip faltante: usar fotograma congelado
      const frameUrl = clipData.shot.start_frame_url;
      if (frameUrl) {
        await createFrozenClip(frameUrl, requestedDuration, canvas, segPath);
      } else {
        // Sin fotograma: cartón de storyboard con el número, la duración y la descripción del plano
        // (si falla el texto, cartón negro).
        try {
          const card = await generateStoryboardCard({
            index: i + 1, total: montage.clips.length, seconds: requestedDuration,
            sceneId: clipData.shot.scene_id ?? null, shotType: clipData.shot.shot_type ?? null,
            camera: clipData.shot.camera_motion ?? null, description: clipData.shot.description ?? null,
          }, canvas);
          const cardPath = path.join(workDir, `card_${i}.jpg`);
          await writeFile(cardPath, card);
          await createFrozenClip(cardPath, requestedDuration, canvas, segPath);
        } catch {
          await createBlackClip(requestedDuration, canvas, segPath);
        }
      }
      segments.push(segPath);
      continue;
    }

    // Descargar el clip
    const localClip = path.join(workDir, `clip_${i}.mp4`);
    if (!existsSync(localClip)) await downloadFile(clipData.videoUrl, localClip);

    const probe = await probeClip(localClip);
    const availableDuration = probe.duration - inPoint;

    // Ajustar velocidad o congelar fotograma si es necesario
    const actualSpeed = speed ?? 1.0;
    const neededDuration = (outPoint - inPoint) / actualSpeed;

    // Se compara MATERIAL con material: a 0,8× un clip de 6 s da 7,5 s en pantalla sin que falte nada.
    if (availableDuration >= outPoint - inPoint) {
      // Hay suficiente: recortar y aplicar velocidad si es necesario
      await processClipSegment(localClip, inPoint, outPoint, actualSpeed, canvas, segPath, probe);
    } else {
      // Falta material: ralentizar si es poco (≤25%) o congelar el último fotograma
      const shortfall = neededDuration - availableDuration / actualSpeed;
      if (shortfall / neededDuration <= 0.25) {
        // Ralentizar ligeramente
        const adjustedSpeed = (actualSpeed * availableDuration) / (outPoint - inPoint);
        await processClipSegment(localClip, inPoint, probe.duration, adjustedSpeed, canvas, segPath, probe);
      } else {
        // Congelar el último fotograma
        await processClipWithFreeze(localClip, inPoint, outPoint, neededDuration, canvas, segPath, probe);
      }
    }

    segments.push(segPath);
  }

  return segments;
}

/**
 * Procesa un segmento de clip: recorta, ajusta velocidad y normaliza formato.
 */
async function processClipSegment(
  inputPath: string,
  inPoint: number,
  outPoint: number,
  speed: number,
  canvas: CanvasDimensions,
  outputPath: string,
  probe: ClipProbe,
): Promise<void> {
  const { width, height } = canvas;
  const fps = probe.video?.fps ?? "24/1";

  const speedFilter = speed !== 1.0 ? `setpts=${(1 / speed).toFixed(4)}*PTS,` : "";
  const vf = `${speedFilter}scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},fps=${fps},setsar=1`;

  const duration = (outPoint - inPoint) / speed;

  await execFileAsync(
    "ffmpeg",
    [
      "-v", "error",
      "-y",
      "-ss", String(inPoint),
      "-t", String(outPoint - inPoint),
      "-i", inputPath,
      "-vf", vf,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-map", "0:v:0",
      "-an", // sin audio por ahora (se mezcla después)
      "-t", String(duration),
      outputPath,
    ],
    BIG_BUFFER,
  );
}

/**
 * Procesa un clip con congelación del último fotograma para rellenar.
 */
async function processClipWithFreeze(
  inputPath: string,
  inPoint: number,
  outPoint: number,
  targetDuration: number,
  canvas: CanvasDimensions,
  outputPath: string,
  probe: ClipProbe,
): Promise<void> {
  const { width, height } = canvas;
  const fps = probe.video?.fps ?? "24/1";
  const availableDuration = probe.duration - inPoint;
  const freezeDuration = targetDuration - availableDuration;

  const vf = `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},fps=${fps},tpad=stop_mode=clone:stop_duration=${freezeDuration.toFixed(2)},setsar=1`;

  await execFileAsync(
    "ffmpeg",
    [
      "-v", "error",
      "-y",
      "-ss", String(inPoint),
      "-i", inputPath,
      "-vf", vf,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-map", "0:v:0",
      "-an",
      "-frames:v", String(Math.ceil(targetDuration * parseFloat(fps.split("/")[0]))),
      outputPath,
    ],
    BIG_BUFFER,
  );
}

/**
 * Crea un clip congelado desde un fotograma (modo animatic).
 */
async function createFrozenClip(
  frameUrl: string,
  duration: number,
  canvas: CanvasDimensions,
  outputPath: string,
): Promise<void> {
  // Ruta local (cartón de storyboard) o URL a descargar.
  let framePath = frameUrl;
  if (/^https?:\/\//.test(frameUrl)) {
    framePath = path.join(path.dirname(outputPath), `frame_${path.basename(outputPath, ".mp4")}.jpg`);
    await downloadFile(frameUrl, framePath);
  }

  const { width, height } = canvas;
  const frames = Math.ceil(duration * 24); // 24 fps por defecto

  await execFileAsync(
    "ffmpeg",
    [
      "-v", "error",
      "-y",
      "-loop", "1",
      "-i", framePath,
      "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},fps=24,setsar=1`,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-frames:v", String(frames),
      "-an",
      outputPath,
    ],
    BIG_BUFFER,
  );
}

/**
 * Crea un clip de cartón negro (cuando no hay ni fotograma).
 */
async function createBlackClip(
  duration: number,
  canvas: CanvasDimensions,
  outputPath: string,
): Promise<void> {
  const { width, height } = canvas;
  const frames = Math.ceil(duration * 24);

  await execFileAsync(
    "ffmpeg",
    [
      "-v", "error",
      "-y",
      "-f", "lavfi",
      "-i", `color=black:s=${width}x${height}:r=24`,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-frames:v", String(frames),
      "-an",
      outputPath,
    ],
    BIG_BUFFER,
  );
}

/**
 * Concatena segmentos de vídeo (reutiliza lógica de merge.ts).
 */
async function concatVideoSegments(
  segments: string[],
  outputPath: string,
  workDir: string,
): Promise<void> {
  if (segments.length === 0) {
    throw new Error("No hay segmentos de vídeo para concatenar");
  }

  const listPath = path.join(workDir, "concat_list.txt");
  const listContent = segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join("\n");
  await writeFile(listPath, listContent);

  await execFileAsync(
    "ffmpeg",
    [
      "-v", "error",
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", listPath,
      "-c", "copy",
      "-movflags", "+faststart",
      outputPath,
    ],
    BIG_BUFFER,
  );
}

/** Overlay con su timing. */
interface OverlayItem {
  path: string;
  from: number;
  to: number;
}

/**
 * Genera PNG de rótulos y subtítulos.
 */
async function generateOverlays(
  montage: EpisodeMontage,
  canvas: CanvasDimensions,
  workDir: string,
): Promise<OverlayItem[]> {
  const overlays: OverlayItem[] = [];
  const overlaysDir = path.join(workDir, "overlays");
  await mkdir(overlaysDir, { recursive: true });

  // Rótulos
  for (let i = 0; i < montage.titles.length; i++) {
    const title = montage.titles[i];
    const overlay = await generateTitleOverlay(title.text, canvas);
    const overlayPath = path.join(overlaysDir, `title_${i}.png`);
    await writeFile(overlayPath, overlay.buffer);
    overlays.push({ path: overlayPath, from: title.from, to: title.to });
  }

  // Subtítulos dibujados SOLO si se pide (burn_subtitles = true, p. ej. para redes). Por defecto el vídeo va
  // limpio y los subtítulos son pistas por idioma (lib/i18n/subtitles.ts), 24-12-2026.
  if (montage.mix?.burn_subtitles === true) {
    for (let i = 0; i < montage.subtitles.length; i++) {
      const sub = montage.subtitles[i];
      // Un subtítulo de más de 2 renglones va en varias tarjetas seguidas (el overlay solo dibuja 2).
      const cards = subtitleCards(sub.text, sub.from, sub.to);
      for (let k = 0; k < cards.length; k++) {
        const overlay = await generateSubtitleOverlay(cards[k].text, sub.speaker ?? null, canvas);
        const overlayPath = path.join(overlaysDir, `sub_${i}_${k}.png`);
        await writeFile(overlayPath, overlay.buffer);
        overlays.push({ path: overlayPath, from: cards[k].from, to: cards[k].to });
      }
    }
  }

  return overlays;
}

/**
 * Aplica overlays con fundido sobre el vídeo base.
 * Técnica de referencia: usar fade en el stream del PNG y enable en el overlay para sincronizar.
 * El fade debe estar ANTES del overlay, aplicado al stream del PNG con alpha=1.
 */
async function applyOverlays(
  baseVideo: string,
  overlays: OverlayItem[],
  outputPath: string,
  montage: EpisodeMontage,
): Promise<void> {
  if (overlays.length === 0) {
    // Sin overlays: copiar el vídeo base tal cual
    await execFileAsync("cp", [baseVideo, outputPath]);
    return;
  }

  const totalDuration = montage.clips.reduce((sum, c) => sum + (c.out - c.in) / (c.speed ?? 1.0), 0);
  const args: string[] = ["-v", "error", "-y", "-i", baseVideo];

  // Añadir cada overlay como input
  for (const ov of overlays) {
    args.push("-loop", "1", "-t", String(totalDuration), "-i", ov.path);
  }

  // Construir filter_complex: fade en el PNG + overlay con enable
  // Nota: el PNG viene en loop (-loop 1 -t totalDuration), su timebase va de 0 a totalDuration.
  // El fade debe usar st= relativo a ESE timebase, no al del vídeo base.
  const fc: string[] = [];
  let lastLabel = "0:v";

  for (let i = 0; i < overlays.length; i++) {
    const ov = overlays[i];
    const fadeDuration = 0.25;

    // Preparar PNG: formato rgba + fade in + fade out con alpha=1
    // st= usa el tiempo del stream del PNG (que va de 0 a totalDuration por el -t)
    fc.push(
      `[${i + 1}:v]format=rgba,` +
      `fade=t=in:st=${ov.from.toFixed(2)}:d=${fadeDuration.toFixed(2)}:alpha=1,` +
      `fade=t=out:st=${(ov.to - fadeDuration).toFixed(2)}:d=${fadeDuration.toFixed(2)}:alpha=1[o${i}]`,
    );

    // Overlay CON enable para que solo se muestre en el intervalo (el fade suaviza las transiciones)
    fc.push(
      `[${lastLabel}][o${i}]overlay=x=0:y=0:enable='between(t,${ov.from.toFixed(2)},${ov.to.toFixed(2)})'[v${i}]`,
    );
    lastLabel = `v${i}`;
  }

  // Fundido de entrada y salida del vídeo final
  fc.push(`[${lastLabel}]fade=t=in:st=0:d=0.8,fade=t=out:st=${(totalDuration - 0.5).toFixed(2)}:d=0.5[vout]`);

  args.push(
    "-filter_complex", fc.join(";"),
    "-map", "[vout]",
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-t", String(totalDuration),
    "-movflags", "+faststart",
    outputPath,
  );

  await execFileAsync("ffmpeg", args, BIG_BUFFER);
}

/**
 * Mezcla de audio: clips + narración + ambiente + música + ducking + loudnorm.
 */
async function mixAudio(
  montage: EpisodeMontage,
  clips: ClipData[],
  videoSegments: string[],
  outputPath: string,
  totalDuration: number,
  workDir: string,
  warnings: string[],
  dubVoices: DubVoice[] | null = null,
  sceneMix = false,
): Promise<void> {
  const inputs: string[] = [];
  const fc: string[] = [];
  let inputIdx = 0;
  const dub = !!dubVoices;

  // 1. AUDIO DE LOS CLIPS: una pista por clip, de la duración EXACTA de su tramo de vídeo, en orden.
  //    Un clip sin audio (o que no se pueda leer) aporta silencio de su duración: si se saltara, todo el
  //    audio posterior se adelantaría respecto a la imagen (labios desincronizados).
  const clipAudioPaths: string[] = [];
  let anyClipAudio = false;
  // Clips con diálogo (tienen subtítulo): su voz se iguala a la de los demás personajes.
  const spans = clipSpans(montage);
  const hasDialogue = (i: number) => montage.subtitles.some((s) => !s.narration_id && s.from < spans[i].to && s.to > spans[i].from);
  for (let i = 0; i < montage.clips.length; i++) {
    const mc = montage.clips[i];
    const clipData = clips.find((c) => c.shot.id === mc.shot_id);
    const speed = mc.speed && mc.speed > 0 ? mc.speed : 1.0;
    // Duración real del tramo de vídeo ya procesado (incluye congelados de relleno); si no, la teórica.
    let segDuration = (mc.out - mc.in) / speed;
    if (videoSegments.length === montage.clips.length && videoSegments[i]) {
      const d = await getVideoDuration(videoSegments[i]).catch(() => NaN);
      if (Number.isFinite(d) && d > 0) segDuration = d;
    }
    const audioPath = path.join(workDir, `clip_audio_${i}.wav`);

    let hasAudio = false;
    let originalPath = "";
    if (clipData?.videoUrl) {
      // En modo final el clip ya se bajó para la imagen (clip_i.mp4): se reutiliza en vez de bajarlo otra vez.
      const already = path.join(workDir, `clip_${i}.mp4`);
      originalPath = existsSync(already) ? already : path.join(workDir, `original_clip_${i}.mp4`);
      try {
        if (originalPath !== already) await downloadFile(clipData.videoUrl, originalPath);
        hasAudio = !!(await probeClip(originalPath)).audio;
      } catch {
        hasAudio = false;
      }
    }

    // UNA SOLA PISTA DE SONIDO (31-12-2026, skill video-motion): en "scene_mix", o en un clip marcado
    // `clip_fx: "montage"` porque el modelo le metió música (clip 6 de E2), del clip solo su VOZ aislada; sus
    // efectos los pone el montaje. En un doblaje ese clip no aporta nada (la voz es la toma doblada).
    if ((sceneMix || clipData?.shot.clip_fx === "montage") && hasAudio) {
      const shot = clipData?.shot;
      if (dub || !hasDialogue(i)) {
        hasAudio = false;
      } else if (shot && stemsValid(shot)) {
        const voiceFile = path.join(workDir, `voice_${i}.mp3`);
        try {
          if (!existsSync(voiceFile)) await downloadFile(shot.audio_stems!.voice_url, voiceFile);
          originalPath = voiceFile;
        } catch {
          warnings.push(`Clip ${i + 1}: no se pudo bajar su voz aislada; va con el audio original del clip.`);
        }
      } else {
        warnings.push(`Clip ${i + 1}: sin voz separada; va con el audio original del clip (puede traer música o fondo del modelo).`);
      }
    }

    // DOBLAJE: el audio del clip es su FONDO sin voz (`audio_stems.background_url`). Su nivel se calcula
    // con el audio ORIGINAL del tramo: normalizar el fondo por su propia sonoridad subiría los restos de voz.
    let bgPath: string | null = null;
    if (hasAudio && dub) {
      const st = clipData?.shot.audio_stems;
      if (clipData?.shot && stemsValid(clipData.shot) && st?.background_url) {
        bgPath = path.join(workDir, `bg_${i}.mp3`);
        try {
          if (!existsSync(bgPath)) await downloadFile(st.background_url, bgPath);
        } catch {
          bgPath = null;
        }
      }
      if (!bgPath && hasDialogue(i)) warnings.push(`Clip ${i + 1}: sin fondo separado; en el doblaje se oirá la voz original debajo.`);
    }
    if (hasAudio) {
      // atempo admite 0.5-2; fuera de 0.75-1.25 el vídeo congela en vez de cambiar velocidad.
      const tempo = speed !== 1.0 && speed >= 0.5 && speed <= 2 ? `atempo=${speed.toFixed(4)},` : "";
      const extractFrom = (src: string, dest: string) => execFileAsync("ffmpeg", [
        "-v", "error", "-y",
        "-ss", String(mc.in), "-t", String(mc.out - mc.in),
        "-i", src, "-vn",
        // Fundido de 30 ms en cada borde: el fondo de cada clip es distinto y sin él el corte suena con un chasquido.
        "-af", `${tempo}aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${segDuration.toFixed(3)},afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, segDuration - 0.03).toFixed(3)}:d=0.03`,
        "-ar", "48000", "-ac", "2", "-acodec", "pcm_s16le", dest,
      ], BIG_BUFFER);
      const extract = () => extractFrom(originalPath, audioPath);
      try {
        await extract();
      } catch {
        // Una descarga corrupta (audio AAC ilegible) tumbaba todo el render (animático E1, 21-12-2026):
        // se descarga otra vez y, si sigue sin leerse, ese tramo va en silencio con aviso.
        try {
          // La voz aislada se vuelve a bajar de SU url (no la del vídeo encima del fichero de voz).
          const isVoice = path.basename(originalPath).startsWith("voice_");
          await downloadFile(isVoice ? clipData!.shot.audio_stems!.voice_url : clipData!.videoUrl!, originalPath);
          await extract();
        } catch {
          hasAudio = false;
          warnings.push(`Clip ${i + 1}: no se pudo leer su audio (descarga dañada); ese tramo va en silencio.`);
        }
      }
      if (hasAudio) {
        anyClipAudio = true;
        // Nivel: el diálogo de todos los clips al mismo nivel medio; los clips sin diálogo (efectos)
        // algo por debajo. Más la ganancia manual del clip.
        const target = hasDialogue(i) ? STEM_LUFS.dialogue : STEM_LUFS.clip_fx;
        const gain = gainToTarget(await measureLufs(audioPath), target) + (mc.gain_db ?? 0);
        if (bgPath) {
          // El tramo del fondo sustituye al original, con la MISMA ganancia que habría llevado el original.
          try {
            await extractFrom(bgPath, audioPath);
          } catch {
            warnings.push(`Clip ${i + 1}: no se pudo leer su fondo separado; en el doblaje se oirá la voz original.`);
          }
        }
        if (Math.abs(gain) > 0.3) {
          const leveled = path.join(workDir, `clip_audio_${i}_lv.wav`);
          await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", audioPath, "-af", `volume=${gain.toFixed(2)}dB`, "-acodec", "pcm_s16le", leveled], BIG_BUFFER);
          await rename(leveled, audioPath);
        }
      }
    }
    if (!hasAudio) {
      await execFileAsync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
        "-t", segDuration.toFixed(3), "-acodec", "pcm_s16le", audioPath,
      ], BIG_BUFFER);
    }
    clipAudioPaths.push(audioPath);
  }

  let clipsAudioLabel = "";
  if (anyClipAudio) {
    const clipAudioList = path.join(workDir, "clip_audio_list.txt");
    await writeFile(clipAudioList, clipAudioPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"));
    inputs.push("-f", "concat", "-safe", "0", "-i", clipAudioList);
    fc.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${totalDuration}[clips_audio]`);
    clipsAudioLabel = "[clips_audio]";
    inputIdx++;
  }

  // 2. NARRACIÓN (TTS): items con asset
  const narrationLabels: string[] = [];
  for (const narr of montage.narration) {
    if (!narr.asset?.url) {
      warnings.push(`Narración "${narr.text.slice(0, 30)}..." sin asset, se omite`);
      continue;
    }

    const rawNarrPath = path.join(workDir, `narr_${narr.id}.mp3`);
    if (!existsSync(rawNarrPath)) await downloadFile(narr.asset.url, rawNarrPath);
    // Efecto de la frase (por radio, teléfono…): se aplica ANTES de medir la sonoridad, porque el paso de
    // banda la baja. La voz del personaje sigue siendo la suya (src/lib/voice-fx.ts).
    let narrPath = rawNarrPath;
    // La radio empieza con el chasquido de pulsar: la voz entra RADIO_LEAD_SECONDS después, así que el tramo
    // se adelanta ese tiempo para que la frase siga sonando donde se colocó.
    let fxLead = 0;
    if (narr.voice_fx) {
      const fxPath = path.join(workDir, `narr_${narr.id}_${narr.voice_fx}_v${VOICE_FX_VERSION}.wav`);
      if (existsSync(fxPath) || (await renderVoiceFx(rawNarrPath, fxPath, narr.voice_fx))) {
        narrPath = fxPath;
        if (narr.voice_fx === "radio") fxLead = RADIO_LEAD_SECONDS;
      }
    }
    inputs.push("-i", narrPath);

    const gain = gainToTarget(await measureLufs(narrPath), STEM_LUFS.narration) + (narr.gain_db ?? 0);
    const delay = Math.round(Math.max(0, narr.from - fxLead) * 1000);
    fc.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain}dB,adelay=${delay}:all=1,apad=whole_dur=${totalDuration}[narr${inputIdx}]`);
    narrationLabels.push(`[narr${inputIdx}]`);
    inputIdx++;
  }

  // 2b. VOCES DEL DOBLAJE: cada toma en su sitio (ver `dub-mix.ts`), con el efecto de su frase (radio,
  //     interfono…), al nivel del diálogo y acelerada si no cabía en su hueco.
  for (const v of dubVoices ?? []) {
    const raw = path.join(workDir, `dub_${v.line_id}.mp3`);
    try {
      if (!existsSync(raw)) await downloadFile(v.url, raw);
    } catch {
      warnings.push(`Toma doblada ${v.line_id}: no se pudo descargar; esa frase va en silencio.`);
      continue;
    }
    const tempo = v.tempo > 1.001 ? `atempo=${v.tempo.toFixed(3)},` : "";
    const prepared = path.join(workDir, `dub_${v.line_id}.wav`);
    if (!(await renderVoiceFx(raw, prepared, v.voice_fx ?? null, { pre: tempo, mono: true }))) {
      await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", raw, "-af", `${tempo}aresample=48000`, "-ac", "1", "-acodec", "pcm_s16le", prepared], BIG_BUFFER);
    }
    const gain = gainToTarget(await measureLufs(prepared), STEM_LUFS.dialogue);
    inputs.push("-i", prepared);
    fc.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain}dB,adelay=${Math.round(v.from * 1000)}:all=1,apad=whole_dur=${totalDuration}[narr${inputIdx}]`);
    narrationLabels.push(`[narr${inputIdx}]`);
    inputIdx++;
  }

  // 3. AMBIENTE (en bucle): items con asset
  const ambienceLabels: string[] = [];
  for (const amb of montage.ambience) {
    // Los efectos que reponen lo que sonaba bajo la voz solo van en los doblajes (el original ya lo tiene).
    if (amb.dub_only && !dub) continue;
    if (!amb.asset?.url) {
      warnings.push(`Ambiente "${amb.prompt.slice(0, 30)}..." sin asset, se omite`);
      continue;
    }

    const ambPath = path.join(workDir, `amb_${amb.id}.mp3`);
    await downloadFile(amb.asset.url, ambPath);

    // Sondear duración del asset y su sonoridad (se lleva a la referencia antes de su gain_db)
    const ambLevel = gainToTarget(await measureLufs(ambPath), STEM_LUFS.ambience);

    // Golpe al fotograma (clip mudo): una copia del golpe en cada impacto detectado en el vídeo.
    if (amb.kind === "shot_sfx" && amb.hits?.length) {
      const k = montage.clips.findIndex((c) => c.shot_id === amb.shot_id);
      if (k >= 0) {
        const c = montage.clips[k];
        const sp = c.speed && c.speed > 0 ? c.speed : 1;
        const start = clipSpans(montage)[k].from;
        const gain = ambLevel + (amb.gain_db ?? -6);
        for (const h of amb.hits) {
          if (h < c.in || h > c.out) continue;
          inputs.push("-i", ambPath);
          const at = Math.max(0, Math.round((start + (h - c.in) / sp) * 1000));
          // silenceremove: el golpe empieza en seco (sin el silencio que a veces trae el efecto al principio).
          fc.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,silenceremove=start_periods=1:start_threshold=-40dB,volume=${gain}dB,afade=t=out:st=1.2:d=0.3,adelay=${at}:all=1,apad=whole_dur=${totalDuration}[amb${inputIdx}]`);
          ambienceLabels.push(`[amb${inputIdx}]`);
          inputIdx++;
        }
        continue;
      }
    }
    const ambProbe = await probeClip(ambPath);
    const assetDuration = ambProbe.duration;

    // Camas seguidas (una escena tras otra): se solapan y se funden en 1 s en vez de bajar a cero en el corte.
    const isBed = amb.kind !== "shot_sfx";
    const beds = montage.ambience.filter((x) => x !== amb && x.kind !== "shot_sfx" && x.asset?.url && !(x.dub_only && !dub));
    const joinStart = isBed && beds.some((x) => Math.abs(x.to - amb.from) < 0.6);
    const joinEnd = isBed && beds.some((x) => Math.abs(x.from - amb.to) < 0.6);
    const ambFrom = joinStart ? Math.max(0, amb.from - 0.5) : amb.from;
    const ambTo = joinEnd ? Math.min(totalDuration, amb.to + 0.5) : amb.to;

    // Si el asset es más corto que el tramo, usar aloop; si no, recortar
    const targetDuration = ambTo - ambFrom;
    // Un efecto de plano nunca se repite en bucle (se oiría el golpe dos veces).
    if (assetDuration < targetDuration && amb.kind !== "shot_sfx") {
      // Bucle con aloop
      inputs.push("-i", ambPath);
      const loopCount = Math.ceil(targetDuration / assetDuration);
      const gain = ambLevel + (amb.gain_db ?? -14);
      const delay = Math.round(ambFrom * 1000);
      const fadeIn = joinStart ? 1.0 : 1.5;
      const fadeOut = joinEnd ? 1.0 : Math.min(2.5, targetDuration / 3);

      fc.push(
        `[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain}dB,aloop=loop=${loopCount - 1}:size=48000*2*${assetDuration.toFixed(2)},atrim=0:${targetDuration.toFixed(2)},afade=t=in:d=${fadeIn},afade=t=out:st=${(targetDuration - fadeOut).toFixed(2)}:d=${fadeOut},adelay=${delay}:all=1,apad=whole_dur=${totalDuration}[amb${inputIdx}]`,
      );
    } else {
      // Asset largo: recortar
      inputs.push("-i", ambPath);
      const gain = ambLevel + (amb.gain_db ?? -14);
      const delay = Math.round(ambFrom * 1000);
      // Un efecto de plano empieza en seco (el golpe va en el primer fotograma); el ambiente entra suave.
      const fadeIn = amb.kind === "shot_sfx" ? 0.02 : joinStart ? 1.0 : 1.5;
      const fadeOut = amb.kind === "shot_sfx" ? Math.min(0.3, targetDuration / 4) : joinEnd ? 1.0 : Math.min(2.5, targetDuration / 3);

      fc.push(
        `[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain}dB,atrim=0:${targetDuration.toFixed(2)},afade=t=in:d=${fadeIn},afade=t=out:st=${(targetDuration - fadeOut).toFixed(2)}:d=${fadeOut},adelay=${delay}:all=1,apad=whole_dur=${totalDuration}[amb${inputIdx}]`,
      );
    }

    ambienceLabels.push(`[amb${inputIdx}]`);
    inputIdx++;
  }

  // 4. MÚSICA: items con asset
  const musicLabels: string[] = [];
  for (const mus of montage.music) {
    if (!mus.asset?.url) {
      warnings.push(`Música (cue ${mus.cue_id ?? "desconocido"}) sin asset, se omite`);
      continue;
    }

    const musPath = path.join(workDir, `mus_${mus.id}.mp3`);
    await downloadFile(mus.asset.url, musPath);
    inputs.push("-i", musPath);

    // Eleven Music sale a -12/-13 LUFS: se lleva a la referencia y su gain_db la deja por debajo de la voz.
    const gain = gainToTarget(await measureLufs(musPath), STEM_LUFS.music) + (mus.gain_db ?? -8);
    // Si el tramo quedó más largo que su audio (p. ej. un plano ralentizado), el fundido va al final del audio.
    const slot = mus.to - mus.from;
    const assetDur = mus.asset.duration_seconds;
    const duration = assetDur && assetDur > 0 ? Math.min(slot, assetDur) : slot;
    if (assetDur && slot - assetDur > 1) warnings.push(`Música (cue ${mus.cue_id ?? "?"}): el tramo dura ${slot.toFixed(1)} s y su audio ${assetDur.toFixed(1)} s; acaba ${(slot - assetDur).toFixed(1)} s antes con fundido.`);
    const delay = Math.round(mus.from * 1000);
    const fadeIn = mus.fade_in ?? 2.0;
    const fadeOut = mus.fade_out ?? 2.0;

    fc.push(
      `[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain}dB,atrim=0:${duration.toFixed(2)},afade=t=in:d=${fadeIn},afade=t=out:st=${(duration - fadeOut).toFixed(2)}:d=${fadeOut},adelay=${delay}:all=1,apad=whole_dur=${totalDuration}[mus${inputIdx}]`,
    );
    musicLabels.push(`[mus${inputIdx}]`);
    inputIdx++;
  }

  // 5. MEZCLA: juntar música en un solo stream para el ducking
  if (musicLabels.length > 0) {
    fc.push(`${musicLabels.join("")}amix=inputs=${musicLabels.length}:duration=longest:normalize=0,atrim=0:${totalDuration}[music_mix]`);
  }

  // 6. DUCKING: bajar música/ambiente bajo la voz
  const useDucking = montage.mix?.ducking !== false;
  // En un doblaje el audio de los clips es el FONDO (sin voz): no es voz y no debe bajar la música; va aparte.
  const voiceStreams = [dub ? "" : clipsAudioLabel, ...narrationLabels].filter(Boolean);

  let finalMusicLabel = "";
  let finalAmbienceLabels = ambienceLabels;

  // Solo crear voice_key si hay música o ambiente para aplicar ducking
  const needsDucking = useDucking && voiceStreams.length > 0 && (musicLabels.length > 0 || ambienceLabels.length > 0);

  // En un grafo de ffmpeg cada salida etiquetada se consume UNA vez: las voces van a la mezcla final y,
  // con ducking, también a la clave del sidechain, así que se duplican con asplit.
  let voiceOut = voiceStreams;
  if (needsDucking) {
    const keyInputs: string[] = [];
    voiceOut = [];
    voiceStreams.forEach((label, i) => {
      fc.push(`${label}asplit=2[vmix${i}][vkey${i}]`);
      voiceOut.push(`[vmix${i}]`);
      keyInputs.push(`[vkey${i}]`);
    });
    const keyTargets = (musicLabels.length > 0 ? 1 : 0) + ambienceLabels.length;
    const keyLabels = Array.from({ length: keyTargets }, (_, i) => `[voice_key${i}]`);
    const keyMix = keyInputs.length > 1
      ? `${keyInputs.join("")}amix=inputs=${keyInputs.length}:duration=longest:normalize=0,atrim=0:${totalDuration}`
      : `${keyInputs[0]}anull`;
    fc.push(keyTargets > 1 ? `${keyMix},asplit=${keyTargets}${keyLabels.join("")}` : `${keyMix}${keyLabels[0]}`);

    let k = 0;
    if (musicLabels.length > 0) {
      // La música baja bajo la voz, sin bombeo (31-12-2026): ratio 3 y liberación larga; el nivel de la música
      // sube (gain_db −5) para que se oiga entre frases. Antes ratio 4 + −8 dB: «la música se oye poco».
      fc.push(`[music_mix]${keyLabels[k++]}sidechaincompress=threshold=0.02:ratio=3:attack=60:release=1200[music_ducked]`);
      finalMusicLabel = "[music_ducked]";
    }
    if (ambienceLabels.length > 0) {
      finalAmbienceLabels = [];
      for (let i = 0; i < ambienceLabels.length; i++) {
        fc.push(`${ambienceLabels[i]}${keyLabels[k++]}sidechaincompress=threshold=0.015:ratio=2:attack=80:release=900[amb_ducked${i}]`);
        finalAmbienceLabels.push(`[amb_ducked${i}]`);
      }
    }
  } else {
    finalMusicLabel = musicLabels.length > 0 ? "[music_mix]" : "";
  }

  // 7. MEZCLA FINAL: todos los streams + loudnorm
  const allStreams = [...voiceOut, dub ? clipsAudioLabel : "", finalMusicLabel, ...finalAmbienceLabels].filter(Boolean);

  if (allStreams.length === 0) {
    // Sin audio: generar silencio
    await execFileAsync(
      "ffmpeg",
      [
        "-v", "error",
        "-y",
        "-f", "lavfi",
        "-i", `anullsrc=r=48000:cl=stereo`,
        "-t", String(totalDuration),
        "-acodec", "pcm_s16le",
        "-ar", "48000",
        outputPath,
      ],
      BIG_BUFFER,
    );
    return;
  }

  const loudnessTarget = montage.mix?.loudness_lufs ?? -14;

  // Premezcla (sin normalizar) a 32 bits flotante: deja margen para que la normalización no recorte.
  const premix = path.join(workDir, "audio_premix.wav");
  fc.push(
    `${allStreams.join("")}amix=inputs=${allStreams.length}:duration=longest:normalize=0,atrim=0:${totalDuration}[aout]`,
  );
  await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-y", ...inputs, "-filter_complex", fc.join(";"), "-map", "[aout]", "-ar", "48000", "-acodec", "pcm_f32le", premix],
    BIG_BUFFER,
  );

  await normalizeLoudness(premix, outputPath, loudnessTarget);
}

/**
 * Normaliza a `target` LUFS en dos pasadas: 1) mide la sonoridad integrada y el pico real (loudnorm
 * print_format=json); 2) aplica UNA ganancia fija (target − medido), más un limitador a −1,5 dBFS
 * para los picos sueltos. Así no se altera la dinámica de la mezcla (el ducking se
 * conserva); el loudnorm dinámico de una pasada falla en piezas cortas o con mucha dinámica.
 */
async function normalizeLoudness(input: string, output: string, target: number): Promise<void> {
  let gainDb = 0;
  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      ["-hide_banner", "-nostats", "-i", input, "-af", `loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"],
      { ...BIG_BUFFER, encoding: "utf8" },
    );
    const text = String(stderr);
    const json = JSON.parse(text.slice(text.lastIndexOf("{"), text.lastIndexOf("}") + 1)) as Record<string, string>;
    const inputI = Number(json.input_i);
    const inputTp = Number(json.input_tp);
    if (Number.isFinite(inputI) && inputI > -70) {
      gainDb = target - inputI;
      // El limitador recoge los picos sueltos; solo se recorta la ganancia si tuviera que comerse > 8 dB.
      if (Number.isFinite(inputTp)) gainDb = Math.min(gainDb, -1.5 - inputTp + 8);
    }
  } catch {
    // Sin medición: sin ganancia (solo el limitador).
  }
  await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-y", "-i", input, "-af", `volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.84:attack=5:release=50:level=false`, "-ar", "48000", "-acodec", "pcm_s16le", output],
    BIG_BUFFER,
  );
}

/**
 * Obtiene la duración de un vídeo con ffprobe.
 */
async function getVideoDuration(path: string): Promise<number> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
    BIG_BUFFER,
  );
  return parseFloat(stdout.trim());
}

/**
 * Descarga un archivo desde una URL (con curl) o copia si es una ruta local.
 */
async function downloadFile(url: string, destPath: string): Promise<void> {
  // Si es una ruta local (empieza con / o ./), copiar en lugar de descargar
  if (url.startsWith("/") || url.startsWith("./") || url.startsWith("../")) {
    const { copyFile } = await import("fs/promises");
    await copyFile(url, destPath);
  } else {
    // Reintentos: el CDN cortaba conexiones a mitad de descarga y tumbaba el render (21-12-2026).
    await execFileAsync("curl", ["-fsSL", "--retry", "4", "--retry-all-errors", "--retry-delay", "3", "--connect-timeout", "20", "-o", destPath, url], BIG_BUFFER);
  }
}
