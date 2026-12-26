/**
 * Doblaje · la toma de voz de UNA frase en un idioma, al terminar su job de XTTS-v2 (`target.entity:
 * "line_dub"`, ver `jobs/targets.ts`). Lo aprendido en la prueba F0 (24-12-2026, `docs/doblaje-y-voces.md`):
 * XTTS-v2 con textos cortos alucina (repite la frase, mete ruido, añade 15-25 s de relleno) o se come la
 * segunda oración. Por eso cada toma, antes de darla por buena:
 *  1. se limpia: fuera el silencio del principio y del final, y las pausas internas a 0,3 s como mucho;
 *  2. se sube a nuestro S3 (la del proveedor caduca; la cruda ya la guardó el motor) y se mide;
 *  3. se transcribe (Vulcano SpeechToText, gpt_transcribe, ~0,0001 $) para comprobar que dice el texto
 *     (similitud de palabras ≥ 0,75) y que no trae relleno;
 *  4. si no lo dice y es el primer intento, se encola UN reintento con el texto variado (comas en vez de
 *     puntos entre trozos cortos); si vuelve a fallar, la frase queda `failed` con lo que se oyó.
 * Todo se guarda en `line.translations[lang]` (con candado por frase) y se recalcula `series.dubs`.
 *
 * Las dependencias con I/O (descarga, ffmpeg, S3, transcripción) se inyectan: los tests las sustituyen.
 */
import type { Repo } from "@/lib/repo";
import type { Job, LineTranslation } from "@/lib/types";
import { judgeTake, lineSeconds, retryVariant, type TakeVerdict } from "./text";
import { patchLineTranslation, refreshDubStatus } from "./store";

/** Recorte de silencios de la toma (inicio y final) y pausas internas comprimidas a 0,3 s. */
export const DUB_CLEAN_FILTER =
  "silenceremove=start_periods=1:start_threshold=-45dB,silenceremove=stop_periods=-1:stop_duration=0.3:stop_threshold=-42dB";
/** Precio de gpt_transcribe en Vulcano (el mismo que `montage/speech-transcribe.ts`). */
const STT_COST_PER_SECOND = 0.000075;
/** Intentos por toma: el original y UN reintento con el texto variado. */
export const DUB_MAX_ATTEMPTS = 2;

/** Argumentos de ffmpeg para limpiar la toma (MP3 mono 44,1 kHz). Puro: lo comprueba el test. */
export function cleanTakeArgs(src: string, dest: string): string[] {
  return ["-v", "error", "-y", "-i", src, "-vn", "-af", DUB_CLEAN_FILTER, "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-q:a", "3", dest];
}

/** Lo que el job de la toma lleva en el payload, además de lo que se envía a XTTS. */
export interface DubTakePayload {
  /** Lo que se le pide decir a XTTS (en el reintento, la variante con comas). */
  prompt: string;
  reference_audio_urls: string[];
  language_code: string;
  /** Texto de la traducción para el que es la toma (con el que se compara y que queda en `voiced_text`). */
  dub_text: string;
  /** 1 = primer intento; 2 = el reintento. */
  attempt: number;
  /** Lo gastado en los intentos anteriores de esta toma (USD). */
  prev_cost_usd?: number;
}

export function readDubPayload(job: Job): DubTakePayload {
  const p = (job.payload ?? {}) as Record<string, unknown>;
  const prompt = typeof p.prompt === "string" ? p.prompt : "";
  return {
    prompt,
    reference_audio_urls: Array.isArray(p.reference_audio_urls) ? (p.reference_audio_urls as unknown[]).map(String) : [],
    language_code: typeof p.language_code === "string" ? p.language_code : String(job.target?.slot ?? ""),
    dub_text: typeof p.dub_text === "string" ? p.dub_text : prompt,
    attempt: typeof p.attempt === "number" && p.attempt >= 1 ? p.attempt : 1,
    prev_cost_usd: typeof p.prev_cost_usd === "number" ? p.prev_cost_usd : 0,
  };
}

/** Qué hacer con una toma ya comprobada (pura: la decisión, sin escribir nada). */
export type TakeDecision = { action: "accept" } | { action: "retry"; prompt: string } | { action: "fail" };

/**
 * - Sin comprobación (no hubo transcripción): se acepta (la frase queda sin `qa`).
 * - Comprobada y buena: se acepta.
 * - Mala en el primer intento y la traducción no ha cambiado: reintento con la variante.
 * - Mala en el último intento (o con la traducción ya cambiada: la toma es vieja igualmente): falla.
 */
export function decideTake(opts: {
  verdict: TakeVerdict | null;
  attempt: number;
  dubText: string;
  currentText: string | null;
  names?: string[];
}): TakeDecision {
  if (!opts.verdict || opts.verdict.ok) return { action: "accept" };
  if (opts.attempt < DUB_MAX_ATTEMPTS && opts.currentText === opts.dubText) {
    return { action: "retry", prompt: retryVariant(opts.dubText, opts.names ?? []) };
  }
  return { action: "fail" };
}

// ───────────────────────── I/O (inyectable) ─────────────────────────

export interface DubTakeDeps {
  /** Copia el audio de `url` (http(s) o ruta local de `public/`) a `dest`. */
  download(url: string, dest: string): Promise<void>;
  /** Limpia la toma (ffmpeg con `DUB_CLEAN_FILTER`). */
  clean(src: string, dest: string): Promise<void>;
  /** Duración en segundos (ffprobe). */
  duration(file: string): Promise<number | null>;
  /** Sube la toma limpia y devuelve su URL pública permanente. */
  upload(seriesId: string, filename: string, file: string): Promise<string>;
  /** Lo que se oye en la toma. Lanza si la transcripción no está disponible. */
  transcribe(file: string): Promise<string>;
  /** Despierta al motor tras encolar el reintento. */
  kick(): void;
}

async function run(cmd: string, args: string[]): Promise<string> {
  const { execFile } = await import("child_process");
  const { promisify } = await import("util");
  const { stdout } = await promisify(execFile)(cmd, args, { maxBuffer: 1 << 26 });
  return String(stdout);
}

export const defaultDubTakeDeps: DubTakeDeps = {
  async download(url, dest) {
    const { writeFile, copyFile, access } = await import("fs/promises");
    if (/^https?:\/\//i.test(url)) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`descarga de la toma ${res.status}`);
      await writeFile(dest, Buffer.from(await res.arrayBuffer()));
      return;
    }
    // Almacén local (`DEDALO_ASSET_STORE=local`): la URL es una ruta de public/.
    const path = await import("path");
    const local = path.join(process.cwd(), "public", url.replace(/^\/+/, "").split("?")[0]);
    const src = await access(local).then(() => local, () => url);
    await copyFile(src, dest);
  },
  async clean(src, dest) {
    await run("ffmpeg", cleanTakeArgs(src, dest));
  },
  async duration(file) {
    const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).catch(() => "");
    const d = parseFloat(out.trim());
    return Number.isFinite(d) && d > 0 ? Math.round(d * 1000) / 1000 : null;
  },
  async upload(seriesId, filename, file) {
    const { readFile } = await import("fs/promises");
    const { putPublicObject, buildAssetKey } = await import("@/lib/storage");
    return putPublicObject(buildAssetKey(seriesId, "clips", filename), await readFile(file), "audio/mpeg");
  },
  async transcribe(file) {
    // A 16 kHz mono, como las ventanas del montaje (menos que subir; el transcriptor no necesita más).
    const stt = file.replace(/\.mp3$/, "") + "_stt.mp3";
    await run("ffmpeg", ["-v", "error", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", stt]);
    try {
      const { transcribeFile } = await import("@/lib/montage/speech-transcribe");
      return await transcribeFile(stt);
    } finally {
      const { rm } = await import("fs/promises");
      await rm(stt, { force: true }).catch(() => {});
    }
  },
  kick() {
    void import("@/lib/jobs/engine").then(({ getEngine }) => getEngine().kick()).catch(() => {});
  },
};

/** Nombre de la toma limpia en S3: `projects/<serie>/clips/dub-<idioma>-<frase>-<job>.mp3`. */
export function dubTakeFilename(lang: string, lineId: string, jobId: string): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "");
  return `dub-${safe(lang)}-${safe(lineId)}-${safe(jobId)}.mp3`;
}

// ───────────────────────── Al terminar el job ─────────────────────────

export interface DubTakeResult {
  outcome: "voiced" | "retry" | "failed" | "skipped";
  audio_url?: string;
  duration?: number | null;
  heard?: string | null;
  retry_job_id?: string;
}

/**
 * Termina la toma de un job `line_dub` cuyo audio crudo ya está en `url` (persistido por el motor). Lanza
 * si no puede descargar, limpiar o subir (el motor reintenta la persistencia y, si sigue fallando, el job
 * falla y la frase cuenta como fallida en `get_dub_status`). La transcripción no disponible NO lanza: la
 * toma se acepta sin comprobar (`qa: null`).
 */
export async function finalizeDubTake(repo: Repo, job: Job, url: string, deps: DubTakeDeps = defaultDubTakeDeps): Promise<DubTakeResult> {
  const lineId = job.target?.id;
  const lang = job.target?.slot;
  if (!lineId || !lang) return { outcome: "skipped" };
  const p = readDubPayload(job);
  const line = (await repo.listLines(job.series_id)).find((l) => l.id === lineId);
  if (!line || !line.translations?.[lang]) {
    // La frase se borró (replanificación) o se quitó el doblaje mientras se generaba: no se resucita.
    console.warn(`[dub] ${job.id}: la frase ${lineId} ya no tiene doblaje ${lang}; toma descartada (${url}).`);
    return { outcome: "skipped" };
  }

  const os = await import("os");
  const path = await import("path");
  const { mkdtemp, rm } = await import("fs/promises");
  const dir = await mkdtemp(path.join(os.tmpdir(), "dedalo-dub-"));
  let audioUrl: string;
  let duration: number | null;
  let heard: string | null = null;
  try {
    const raw = path.join(dir, "raw.audio");
    const clean = path.join(dir, "take.mp3");
    await deps.download(url, raw);
    await deps.clean(raw, clean);
    duration = await deps.duration(clean);
    if (!duration) throw new Error("la toma limpia quedó vacía (¿todo silencio?)");
    audioUrl = await deps.upload(job.series_id, dubTakeFilename(lang, lineId, job.id), clean);
    try {
      heard = (await deps.transcribe(clean)).trim();
    } catch (e) {
      console.warn(`[dub] ${job.id}: no se pudo transcribir la toma (${(e as Error).message}); se acepta sin comprobar.`);
      heard = null;
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  const verdict = heard === null ? null : judgeTake({ text: p.dub_text, heard, duration, originalSeconds: lineSeconds(line) });
  const takeCost = (job.cost_real_usd ?? job.cost_usd ?? 0) + (heard !== null && duration ? duration * STT_COST_PER_SECOND : 0);
  const totalCost = Math.round(((p.prev_cost_usd ?? 0) + takeCost) * 10000) / 10000;
  const names = (await repo.listCharacters(job.series_id)).map((c) => c.name);
  const decision = decideTake({ verdict, attempt: p.attempt, dubText: p.dub_text, currentText: line.translations[lang].text, names });
  const qa = verdict && heard !== null ? { heard, ok: verdict.ok, attempts: p.attempt } : null;
  if (verdict && !verdict.ok) console.warn(`[dub] ${job.label ?? job.id}: la toma ${verdict.reason}. Oído: «${heard}»`);

  let result: DubTakeResult;
  if (decision.action === "retry") {
    const payload: DubTakePayload = { ...p, prompt: decision.prompt, attempt: p.attempt + 1, prev_cost_usd: totalCost };
    const retry = await repo.createJob({
      series_id: job.series_id,
      node_id: job.node_id ?? null,
      kind: job.kind,
      provider: job.provider ?? null,
      model: job.model ?? null,
      label: `${(job.label ?? "Doblaje").replace(/ · reintento$/, "")} · reintento`,
      cost_usd: job.cost_usd,
      target: job.target ?? null,
      payload: payload as unknown as Record<string, unknown>,
    });
    await patchLineTranslation(repo, job.series_id, lineId, lang, (prev) =>
      prev ? { ...prev, status: "voicing", qa, cost_usd: totalCost } : null,
    );
    deps.kick();
    result = { outcome: "retry", audio_url: audioUrl, duration, heard, retry_job_id: retry.id };
  } else if (decision.action === "fail") {
    // El audio viejo (si lo había) se queda; la toma fallida no se asigna (está en S3: `audioUrl`).
    await patchLineTranslation(repo, job.series_id, lineId, lang, (prev) =>
      prev ? { ...prev, status: "failed", qa, cost_usd: totalCost } : null,
    );
    result = { outcome: "failed", audio_url: audioUrl, duration, heard };
  } else {
    await patchLineTranslation(repo, job.series_id, lineId, lang, (prev): LineTranslation | null =>
      prev
        ? { ...prev, audio_url: audioUrl, duration, voiced_text: p.dub_text, qa, status: "voiced", cost_usd: totalCost }
        : null,
    );
    result = { outcome: "voiced", audio_url: audioUrl, duration, heard };
  }
  await refreshDubStatus(repo, job.series_id, lang, { addCostUsd: takeCost, ignoreJobId: job.id });
  return result;
}
