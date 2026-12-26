/**
 * Fondo SIN voz de un clip a partir de su audio y de la voz aislada (ElevenLabs Audio Isolation), para los
 * doblajes (ver `docs/doblaje-y-voces.md`). Procesado local, sin coste. Probado el 24-12-2026 con los
 * clips 7, 13 y 2 de «El arca de los creadores»:
 *
 * - La voz aislada NO está en fase con el original (correlación 0,2-0,8): restar la onda deja la voz
 *   casi entera. Se resta el ESPECTRO (máscara de potencia con sobresustracción).
 * - Con solo la máscara, la voz se seguía oyendo bajo el francés (juicio del usuario). Por eso, además:
 *   1. la máscara se ENSANCHA (±3 bins, ±2 tramas): la voz aislada no coincide al milímetro con la del
 *      clip y los restos salían de esos bordes;
 *   2. PUERTA mientras hay habla, solo en los bins donde la voz pesa (selectiva): lo que domina un efecto
 *      (el metal de un martillazo) se conserva;
 *   3. lo que la puerta quita se RELLENA con el tono de sala del propio clip (espectro medio sin habla, fase
 *      aleatoria): sin él, el ambiente desaparecía cada vez que alguien hablaba.
 *   Resultado: restos de voz a ~−80 dB en la banda vocal y ambiente continuo.
 * - De paso se detectan los golpes del clip que sonaban DEBAJO de una frase (`events`): el fondo los
 *   pierde y el doblaje los repone con un efecto.
 *
 * La transcripción automática NO sirve para medir los restos: amplifica tanto que entiende la voz a −80 dB.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile } from "fs/promises";

const execFileAsync = promisify(execFile);
const BIG = { maxBuffer: 1 << 30, encoding: "buffer" as const };

export const SEPARATE_SR = 44100;
const N = 2048;
const H = 512;
const K = N / 2 + 1;

export interface SeparateOptions {
  /** Sobresustracción de la máscara de potencia (8 en la prueba). */
  over?: number;
  /** Suelo de la máscara (0,01 = −40 dB). */
  floor?: number;
  /** Ensanchado de la voz en bins y en tramas. */
  dk?: number;
  df?: number;
  /** Profundidad de la puerta (dB) y banda donde actúa (Hz). */
  gateDb?: number;
  bandLo?: number;
  bandHi?: number;
  /** La puerta solo actúa en los bins donde la voz ensanchada supera esta fracción de la mezcla (0 = siempre). */
  selective?: number;
  /** Detección de habla en la voz aislada: umbral absoluto (dBFS), margen bajo el pico y retención (tramas). */
  vadDb?: number;
  vadRange?: number;
  hold?: number;
  /** Relleno con el tono de sala (1 = su nivel medio). */
  fill?: number;
}

export const DEFAULT_SEPARATE: Required<SeparateOptions> = {
  over: 8,
  floor: 0.01,
  dk: 3,
  df: 2,
  gateDb: -60,
  bandLo: 70,
  bandHi: 12000,
  selective: 0.12,
  vadDb: -55,
  vadRange: 50,
  hold: 8,
  fill: 1,
};

export interface SeparateResult {
  /** Fondo por canal (mismas muestras que la entrada). */
  background: Float32Array[];
  /** Tramas (de H muestras) con habla, con retención (la puerta las usa para cubrir ataques y colas). */
  speechFrames: boolean[];
  /** Tramos con habla en segundos, SIN la retención amplia (para subtítulos exactos). */
  speechWindows: [number, number][];
  /** Golpes del clip debajo de una frase (s) y cuánto sobresalían del tono de sala (dB). */
  events: { at: number; level_db: number }[];
  /** Desfase aplicado a la voz aislada (muestras). */
  lag: number;
}

/** Decodifica un fichero de audio/vídeo a PCM float (canales separados) con ffmpeg. */
export async function decodePcm(file: string, channels: 1 | 2, sr = SEPARATE_SR): Promise<Float32Array[]> {
  const { stdout } = await execFileAsync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", String(channels), "-ar", String(sr), "-f", "f32le", "-"], BIG);
  const buf = stdout as unknown as Buffer;
  const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const n = Math.floor(all.length / channels);
  const out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) out[c][i] = all[i * channels + c];
  return out;
}

/** Escribe PCM float por canales a WAV (16 bits) con ffmpeg. */
export async function writeWav(file: string, chans: Float32Array[], sr = SEPARATE_SR): Promise<void> {
  const n = chans[0]?.length ?? 0;
  const inter = new Float32Array(n * chans.length);
  for (let i = 0; i < n; i++) for (let c = 0; c < chans.length; c++) inter[i * chans.length + c] = chans[c][i];
  const raw = `${file}.f32`;
  await writeFile(raw, Buffer.from(inter.buffer));
  await execFileAsync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(sr), "-ac", String(chans.length), "-i", raw, "-acodec", "pcm_s16le", file], BIG);
  await import("fs/promises").then((f) => f.rm(raw, { force: true }));
}

/** FFT compleja en sitio (radix 2). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * c - im[i + k + len / 2] * s;
        const vi = re[i + k + len / 2] * s + im[i + k + len / 2] * c;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
    }
  }
}

const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));

function stft(x: Float32Array, frames: number): [Float64Array, Float64Array][] {
  const out: [Float64Array, Float64Array][] = [];
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = (x[f * H + i] ?? 0) * WIN[i];
    fft(re, im);
    out.push([re, im]);
  }
  return out;
}

/** Desfase (muestras) de la voz aislada respecto a la mezcla: correlación cruzada en ±50 ms. */
export function bestLag(mix: Float32Array, voice: Float32Array, sr = SEPARATE_SR): number {
  const maxLag = Math.round(sr * 0.05);
  const corr = (lag: number, step: number) => {
    let s = 0;
    for (let i = Math.max(0, -lag); i < Math.min(mix.length, voice.length - lag); i += step) s += mix[i] * voice[i + lag];
    return s;
  };
  let best = 0, bv = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag += 4) {
    const c = corr(lag, 4);
    if (c > bv) { bv = c; best = lag; }
  }
  for (let lag = best - 4; lag <= best + 4; lag++) {
    const c = corr(lag, 1);
    if (c > bv) { bv = c; best = lag; }
  }
  return best;
}

/** Tramas con habla en la voz aislada (energía sobre el umbral, con retención para ataques y colas). */
export function speechFramesFromVoice(magV: Float64Array[], opts: Pick<Required<SeparateOptions>, "vadDb" | "vadRange" | "hold">): boolean[] {
  const db = magV.map((r) => {
    let e = 0;
    for (let k = 0; k < K; k++) e += r[k] * r[k];
    return 10 * Math.log10(e / ((N * N) / 4) + 1e-12);
  });
  const peak = Math.max(-200, ...db);
  const raw = db.map((d) => d > Math.max(opts.vadDb, peak - opts.vadRange));
  return raw.map((_, f) => {
    for (let d = -opts.hold; d <= opts.hold; d++) if (raw[f + d]) return true;
    return false;
  });
}

/** Tramas con habla → tramos en segundos (unidos si los separa < 0,25 s). */
export function framesToWindows(frames: boolean[], sr = SEPARATE_SR): [number, number][] {
  const out: [number, number][] = [];
  const t = (f: number) => Math.round(((f * H + N / 2) / sr) * 1000) / 1000;
  frames.forEach((on, f) => {
    if (!on) return;
    const s = t(f), e = t(f + 1);
    const last = out[out.length - 1];
    if (last && s - last[1] < 0.25) last[1] = e;
    else out.push([s, e]);
  });
  return out;
}

/**
 * Fondo sin voz (ver la cabecera). `mix` = canales del audio del clip; `voice0` = voz aislada (mono),
 * mismo muestreo. Pura (sin ficheros): testeable con señales sintéticas.
 */
export function separateBackground(mix: Float32Array[], voice0: Float32Array, options: SeparateOptions = {}, sr = SEPARATE_SR): SeparateResult {
  const o = { ...DEFAULT_SEPARATE, ...options };
  const n = mix[0].length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const c of mix) s += c[i];
    mono[i] = s / mix.length;
  }
  const lag = bestLag(mono, voice0, sr);
  const voice = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i + lag;
    voice[i] = j >= 0 && j < voice0.length ? voice0[j] : 0;
  }
  const frames = Math.max(0, Math.floor((n - N) / H) + 1);
  const SV = stft(voice, frames);
  const MV = SV.map(([re, im]) => Float64Array.from({ length: K }, (_, k) => Math.hypot(re[k], im[k])));
  const wide = MV.map((r) =>
    Float64Array.from({ length: K }, (_, k) => {
      let m = 0;
      for (let d = -o.dk; d <= o.dk; d++) {
        const kk = k + d;
        if (kk >= 0 && kk < K && r[kk] > m) m = r[kk];
      }
      return m;
    }),
  );
  const MVd = wide.map((_, f) =>
    Float64Array.from({ length: K }, (_, k) => {
      let m = 0;
      for (let d = -o.df; d <= o.df; d++) {
        const ff = f + d;
        if (ff >= 0 && ff < frames && wide[ff][k] > m) m = wide[ff][k];
      }
      return m;
    }),
  );
  const speech = speechFramesFromVoice(MV, o);
  const gate = Math.pow(10, o.gateDb / 20);
  const k0 = Math.round((o.bandLo * N) / sr), k1 = Math.min(K - 1, Math.round((o.bandHi * N) / sr));
  const ev0 = Math.round((1000 * N) / sr), ev1 = Math.min(K - 1, Math.round((10000 * N) / sr));
  const eventEnergy = new Float64Array(frames);
  const voiceEnergy = new Float64Array(frames);

  const background = mix.map((x, c) => {
    const S = stft(x, frames);
    // Ganancia de la voz aislada respecto a la mezcla, en MAGNITUD (no en onda: no están en fase).
    let num = 0, den = 0;
    for (let f = 0; f < frames; f += 4) {
      for (let k = 12; k < 160 && k < K; k++) {
        const mx = Math.hypot(S[f][0][k], S[f][1][k]), mv = MV[f][k];
        num += Math.min(mx, mv * 10) * mv;
        den += mv * mv;
      }
    }
    const g = den > 0 ? num / den : 1;
    // Tono de sala: espectro medio de las tramas sin habla.
    const room = new Float64Array(K);
    let nq = 0;
    for (let f = 0; f < frames; f++) {
      if (speech[f]) continue;
      for (let k = 0; k < K; k++) room[k] += Math.hypot(S[f][0][k], S[f][1][k]);
      nq++;
    }
    if (nq) for (let k = 0; k < K; k++) room[k] /= nq;
    let seed = 12345 + c;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const y = new Float32Array(n), ws = new Float32Array(n);
    for (let f = 0; f < frames; f++) {
      const [re, im] = S[f];
      let evE = 0;
      for (let k = 0; k < K; k++) {
        const mx2 = re[k] * re[k] + im[k] * im[k];
        const mv = g * MVd[f][k];
        let m = Math.max(o.floor, 1 - (o.over * mv * mv) / (mx2 || 1e-12));
        // Lo que queda tras la máscara, antes de la puerta: si sobresale del tono de sala es un efecto.
        if (speech[f] && k >= ev0 && k <= ev1) {
          evE += mx2 * m * m;
          if (c === 0) voiceEnergy[f] += (g * MV[f][k]) ** 2;
        }
        let fill = 0;
        if (speech[f] && k >= k0 && k <= k1 && mv > o.selective * Math.sqrt(mx2)) {
          m = Math.min(m, gate);
          fill = o.fill * room[k];
        }
        const ph = 2 * Math.PI * rnd();
        re[k] = re[k] * m + fill * Math.cos(ph);
        im[k] = im[k] * m + fill * Math.sin(ph);
        if (k > 0 && k < N / 2) {
          re[N - k] = re[k];
          im[N - k] = -im[k];
        }
      }
      if (c === 0) eventEnergy[f] = evE;
      for (let k = 0; k < N; k++) im[k] = -im[k];
      fft(re, im);
      for (let i = 0; i < N; i++) {
        y[f * H + i] += (re[i] / N) * WIN[i];
        ws[f * H + i] += WIN[i] * WIN[i];
      }
    }
    for (let i = 0; i < n; i++) if (ws[i] > 1e-3) y[i] /= ws[i];
    return y;
  });

  const tight = speechFramesFromVoice(MV, { ...o, hold: 1 });
  return { background, speechFrames: speech, speechWindows: framesToWindows(tight, sr), events: underVoiceEvents(eventEnergy, voiceEnergy, speech, sr), lag };
}

/**
 * Golpes debajo de una frase: tramas con habla en las que lo que deja la máscara (1-10 kHz) sube de golpe
 * (≥ 9 dB sobre la trama anterior) y suena AL MENOS tan fuerte como la voz en esa trama (≥ −3 dB respecto
 * a ella). Los restos de consonantes quedan muy por debajo de la voz y no cuentan (con el criterio de
 * «sobresale de la mediana» salían 11 golpes en el clip 13, que no tiene ninguno). Se quedan los de más de
 * 0,15 s de separación. Pura.
 */
export function underVoiceEvents(energy: Float64Array, voice: Float64Array, speech: boolean[], sr = SEPARATE_SR): { at: number; level_db: number }[] {
  const db = Array.from(energy, (e) => 10 * Math.log10(e + 1e-12));
  const vdb = Array.from(voice, (e) => 10 * Math.log10(e + 1e-12));
  // Solo donde de verdad suena la voz (no en la retención alrededor de cada frase, donde la voz es casi
  // nula y cualquier ruido «supera a la voz»).
  const vmax = Math.max(-200, ...vdb);
  const out: { at: number; level_db: number }[] = [];
  for (let f = 1; f < db.length; f++) {
    if (!speech[f] || vdb[f] < vmax - 30) continue;
    const overVoice = db[f] - vdb[f];
    if (overVoice < -3 || db[f] - db[f - 1] < 9) continue;
    const at = Math.round(((f * H) / sr) * 1000) / 1000;
    const level = Math.round(overVoice * 10) / 10;
    const last = out[out.length - 1];
    if (last && at - last.at < 0.15) {
      if (level > last.level_db) out[out.length - 1] = { at: last.at, level_db: level };
      continue;
    }
    out.push({ at, level_db: level });
  }
  return out;
}

/** Nivel RMS (dB) en una banda de un tramo de una señal (para el informe y los tests). */
export function bandLevelDb(x: Float32Array, from: number, to: number, sr = SEPARATE_SR): number {
  let s = 0, c = 0;
  for (let i = Math.max(0, Math.floor(from * sr)); i < Math.min(x.length, Math.floor(to * sr)); i++) {
    s += x[i] * x[i];
    c++;
  }
  return c ? 10 * Math.log10(s / c + 1e-12) : -120;
}
