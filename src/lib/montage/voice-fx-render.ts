/**
 * Aplica el efecto de UNA frase (radio, teléfono…) a su pista de voz con FFmpeg. Solo servidor.
 *
 * La radio (30-12-2026, prueba con Brooks en «Fuera de su tiempo», elegida la variante «B · analógica»):
 * banda estrecha con pendiente fuerte, presencia en medios, saturación SUAVE de válvula (no el bitcrusher
 * digital de antes, que sonaba «raro»), compresión, un siseo leve de fondo y el chasquido de pulsar y
 * soltar el botón de hablar. El ruido y los chasquidos son fuentes de audio: por eso va con filter_complex
 * y no con la cadena simple de `voiceFxFilter`.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import { voiceFxFilter, type VoiceFx } from "@/lib/voice-fx";

const execFileAsync = promisify(execFile);
const BIG_BUFFER = { maxBuffer: 128 * 1024 * 1024 };

/** Versión del sonido de los efectos: entra en el nombre del fichero en caché, para no reutilizar uno viejo. */
export const VOICE_FX_VERSION = 2;

/** Antes de la voz suena el chasquido de pulsar: la voz empieza este tiempo después (segundos). */
export const RADIO_LEAD_SECONDS = 0.25;

const RADIO_VOICE =
  "highpass=f=320:p=2,highpass=f=320:p=2,lowpass=f=3000:p=2,lowpass=f=3000:p=2," +
  "equalizer=f=1600:t=q:w=1.1:g=6,volume=9dB,asoftclip=type=tanh," +
  "acompressor=threshold=0.15:ratio=5:attack=2:release=60:makeup=2";

async function durationOf(file: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const d = parseFloat(stdout.trim());
  return Number.isFinite(d) && d > 0 ? d : 3;
}

/**
 * Escribe en `output` (WAV 48 kHz, pcm_s16le) la voz de `input` con el efecto `fx`. `pre` va antes del
 * efecto (p. ej. `atempo=1.08,`); `mono` fuerza un canal. Sin efecto conocido, devuelve false y no escribe.
 */
export async function renderVoiceFx(input: string, output: string, fx: VoiceFx | null | undefined, opts: { pre?: string; mono?: boolean } = {}): Promise<boolean> {
  const pre = opts.pre ?? "";
  const ch = opts.mono ? ["-ac", "1"] : [];
  if (fx === "radio") {
    const voiceDur = await durationOf(input);
    const lead = RADIO_LEAD_SECONDS;
    const total = (voiceDur + lead + 0.3).toFixed(3);
    const releaseAt = Math.round((voiceDur + lead + 0.05) * 1000);
    const graph =
      `[0:a]${pre}aresample=48000,aformat=channel_layouts=mono,${RADIO_VOICE},adelay=${Math.round(lead * 1000)}:all=1,apad=whole_dur=${total}[v];` +
      `anoisesrc=color=pink:amplitude=1:sample_rate=48000:duration=${total},highpass=f=600,lowpass=f=4500,volume=0.012[n];` +
      `anoisesrc=color=white:amplitude=1:sample_rate=48000:duration=0.09,highpass=f=1200,lowpass=f=5000,afade=t=out:st=0.03:d=0.06,volume=0.25,asplit=2[k1][k2];` +
      `[k2]adelay=${releaseAt}:all=1[k2d];` +
      `[v][n][k1][k2d]amix=inputs=4:normalize=0:duration=first[out]`;
    await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", input, "-filter_complex", graph, "-map", "[out]", ...ch, "-acodec", "pcm_s16le", output], BIG_BUFFER);
    return true;
  }
  const chain = voiceFxFilter(fx);
  if (!chain) return false;
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-i", input, "-af", `${pre}aresample=48000,${chain}`, ...ch, "-acodec", "pcm_s16le", output], BIG_BUFFER);
  return true;
}
