/**
 * Transcribe las ventanas de «voz» de un clip (Vulcano SpeechToText, gpt_transcribe) para saber cuáles
 * son voz DE VERDAD y qué se dice en cada una (QA de subtítulos, 22-12-2026).
 *
 * La envolvente de `audio-analysis.ts` no distingue una voz de un pitido, la estática de una radio o un
 * golpe en la banda vocal: en el E1 de «El despertar de la humanidad» el subtítulo de «Elena… ¿eso es lo
 * que creo que es?» empezaba 2 s antes porque la primera ventana era un efecto del clip (transcripción
 * vacía). Con el texto de cada ventana, `voice-sync.ts` descarta las que no tienen palabras y coloca cada
 * frase donde se oye.
 *
 * Coste: 0,000075 $/s de audio transcrito (solo las ventanas, solo clips con subtítulo): < 1 céntimo por
 * episodio. Resultados en caché por clip y ventana (mismo clip → no se vuelve a pagar al re-renderizar).
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { readFile, rm } from "fs/promises";
import path from "path";
import { VULCANO_URL, withVulcanoConfig } from "@/lib/providers/vulcano";

const execFileAsync = promisify(execFile);

/** Precio de gpt_transcribe en Vulcano (USD por segundo de audio). */
export const STT_COST_PER_SECOND = 0.000075;
/**
 * Margen alrededor de cada ventana al recortarla (s). Pequeño a propósito: con 0,12 s de ruido alrededor,
 * «¡Ha vuelto!» salía vacío; con 0,05 s, bien (gpt_transcribe es inestable con exclamaciones cortas).
 */
const PAD_S = 0.05;
/** Tope de ventanas por clip (un clip de 5-10 s rara vez tiene más; evita gastar en clips ruidosos). */
const MAX_WINDOWS = 10;
/**
 * Ventanas más cercanas que esto se transcriben JUNTAS: sueltas, las muy cortas pierden el contexto del
 * idioma («Dani… ven a ver esto» salía como «दानी» + «Benaveres»; el tramo entero, bien).
 */
const GROUP_GAP_S = 0.8;

const cache: Map<string, string> = ((globalThis as { __dedaloSttCache?: Map<string, string> }).__dedaloSttCache ??= new Map());

/** Transcribe un fichero de audio entero (también lo usa la comprobación de las tomas del doblaje, `dub/voice-take.ts`). */
export async function transcribeFile(file: string): Promise<string> {
  if (!VULCANO_URL) throw new Error("Vulcano no configurado");
  const b64 = (await readFile(file)).toString("base64");
  const res = await fetch(`${VULCANO_URL}/model/SpeechToText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(withVulcanoConfig({ config: { provider: "openai", model: "gpt_transcribe" }, b64content: b64 })),
  });
  const raw = await res.text();
  const start = raw.indexOf("{");
  if (!res.ok || start < 0) throw new Error(`SpeechToText ${res.status}`);
  const d = JSON.parse(raw.slice(start)) as { success?: boolean; result?: { content?: unknown } };
  if (d.success === false) throw new Error("SpeechToText sin éxito");
  return String(d.result?.content ?? "").trim();
}

/** Une ventanas separadas por menos de GROUP_GAP_S (los tramos que se transcriben). */
export function groupWindows(speech: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [s, e] of speech.slice().sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s - last[1] < GROUP_GAP_S) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/**
 * Tramos de voz (las ventanas de `speech` unidas por cercanía) con el texto de cada uno ("" = sin palabras:
 * ruido o efecto). `cacheKey` identifica el clip (su URL). Devuelve `null` si la transcripción no está
 * disponible: el llamador sigue solo con la envolvente.
 */
export async function transcribeSpeechWindows(
  file: string,
  rawSpeech: [number, number][],
  cacheKey: string,
  workDir: string,
): Promise<{ windows: [number, number][]; texts: string[]; seconds: number } | null> {
  const speech = groupWindows(rawSpeech);
  if (!speech.length) return { windows: [], texts: [], seconds: 0 };
  if (speech.length > MAX_WINDOWS) return null;
  const windows: [number, number][] = [];
  const texts: string[] = [];
  let seconds = 0;
  let n = 0;
  const one = async (s: number, e: number): Promise<string> => {
    const key = `${cacheKey}|${s.toFixed(2)}-${e.toFixed(2)}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const from = Math.max(0, s - PAD_S);
    const to = e + PAD_S;
    const out = path.join(workDir, `stt_${path.basename(file)}_${n++}.mp3`);
    await execFileAsync("ffmpeg", ["-v", "error", "-y", "-ss", from.toFixed(3), "-to", to.toFixed(3), "-i", file, "-vn", "-ac", "1", "-ar", "16000", out]);
    const text = await transcribeFile(out);
    await rm(out, { force: true });
    seconds += to - from;
    cache.set(key, text);
    return text;
  };
  try {
    for (const [s, e] of speech) {
      const text = await one(s, e);
      const parts = rawSpeech.filter(([rs, re]) => rs >= s - 1e-6 && re <= e + 1e-6);
      // Tramo unido sin palabras pero hecho de varias ventanas: un ruido pegado a la frase puede
      // hacer que el transcriptor lo dé todo por vacío («¡Ha vuelto!» tras un pitido). Se prueba suelta.
      if (!/\p{L}/u.test(text) && parts.length > 1) {
        for (const [rs, re] of parts) {
          windows.push([rs, re]);
          texts.push(await one(rs, re));
        }
        continue;
      }
      windows.push([s, e]);
      texts.push(text);
    }
    return { windows, texts, seconds };
  } catch (e) {
    console.warn(`[montage] transcripción de voz no disponible (${(e as Error).message}): subtítulos por envolvente`);
    return null;
  }
}
