/**
 * Envío (submit) de un job `queued` al proveedor: marca `submitting` ANTES de llamar al proveedor y
 * `running` justo al volver con el `ext_job_id` (decisión 2 de la spec: "submitting antes de llamar;
 * running con el id justo al volver"). Un solo reintento inmediato si la llamada falla por red/5xx.
 *
 * Antes de enviar, `resolveR2VPayload` decide la ruta: planos cuyo modelo efectivo tiene reglas R2V
 * (`src/lib/r2v/registry.ts`) se compilan de nuevo con `compileShot` (función pura; nunca se
 * recalcula al sondear/recuperar, ver `jobs/poll.ts`/`jobs/recovery.ts`) y, si hay bloqueos duros,
 * el envío falla con `error_code:"blocked"` sin llamar a ningún proveedor; el resto (planos sin R2V,
 * jobs de imagen/audio de elementos) sigue el flujo de siempre (`resolveVideoFrame` inyecta el
 * fotograma inicial que falte, plano normal o cadena "continue"). TODO job guarda en
 * `Job.request_debug` el payload real enviado (transporte, endpoint, prompt, parámetros), congelado
 * en el momento del envío.
 */
import type { Repo } from "@/lib/repo";
import type { Job, Shot, SeriesGraph } from "@/lib/types";
import type { JobPayload, SubmitResult } from "@/lib/providers/types";
import type { ProviderGetters } from "./types";
import { leaseUntil, nowIso, SUBMIT_LEASE_MS, WORK_LEASE_MS } from "./lease";
import { resolveEffectiveProduction } from "@/lib/production";
import { ensureVoiceReference, perVoiceReferenceSeconds } from "@/lib/voice-reference";
import { canSendFirstFrameInRefs, effectiveFirstFrameMode, findR2VEntryByNativeModel, resolveEntryForTransport, type FirstFrameMode, type R2VModelEntry } from "@/lib/r2v/registry";
import { compileShot, storyboardPlan, type CompiledShot } from "@/lib/r2v/compiler";
import { keyframeGate, previousShot, sceneSetupFor } from "@/lib/storyboard/state";
import { buildShotKeyframeJob } from "@/lib/storyboard/prompts";
import { keyframeBase } from "@/lib/storyboard/sheet-views";
import { firstFrameFallbackPatch } from "./first-frame-fallback";
import { continuityBlockMessage, cutContinuityFrame, ensureContinuityCheck, previousForStateAfterCut, startStateFor } from "@/lib/continuity-check";
import { autoTakeReviewMode, sceneStopFor, strictGenerationOrder } from "@/lib/clip-qa";

/** `modelId` (el modelo NATIVO efectivo del plano, ver `resolveR2VPayload`) solo se usa para vídeo. */
async function providerFor(providers: ProviderGetters, job: Job, modelId?: string) {
  const preferred = job.provider ?? undefined;
  if (job.kind === "video") return providers.getVideoProvider(preferred, modelId);
  if (job.kind === "image") return providers.getImageProvider(preferred);
  if (job.kind === "audio" || job.kind === "music" || job.kind === "sfx" || job.kind === "narration") {
    return providers.getAudioProvider(preferred);
  }
  throw new Error(`submit: job kind "${job.kind}" no lo procesa un proveedor (¿merge?)`);
}

/**
 * Para un job de vídeo con plano, rellena `frame_image_url` si falta: del propio plano (dependencia
 * fotograma→vídeo normal) o del último fotograma del plano anterior (cadena "continue",
 * `payload.depends_on_shot_id`). Devuelve el payload ya completo para enviar.
 */
async function resolveVideoFrame(repo: Repo, job: Job, payload: JobPayload): Promise<JobPayload> {
  if (job.kind !== "video" || !job.shot_id || payload.frame_image_url) return payload;

  const shots = await repo.listShots(job.series_id);
  if (payload.depends_on_shot_id) {
    const depShot = shots.find((s) => s.id === payload.depends_on_shot_id);
    if (depShot?.last_frame_url) {
      // El plano guarda su inicio en `start_frame_url` (salvo Start & end frame: ahí vacío significa
      // "el último del anterior" en cada envío, y no se fija para no quedarse con uno viejo).
      if (payload.generation_mode !== "first_last") await repo.updateShot(job.shot_id, { start_frame_url: depShot.last_frame_url });
      return { ...payload, frame_image_url: depShot.last_frame_url, generation_mode: payload.generation_mode ?? "i2v" };
    }
    if (depShot?.status === "failed") {
      throw new Error(`Clip encadenado: el plano del que depende (${payload.depends_on_shot_id}) falló.`);
    }
    // Sin último fotograma todavía (p. ej. ffmpeg no pudo extraerlo): se envía sin imagen (cae a t2v).
    return payload;
  }

  // Fotograma guardado del plano: solo si el job lo admite. Un corte de Omni Reference con referencias
  // ("none") va SIN fotograma, y Start & end frame ("user") usa la imagen elegida; recoger aquí un
  // fotograma compuesto antiguo los estropearía. Jobs anteriores a `frame_source` (undefined): como antes.
  const source = (payload as { frame_source?: string }).frame_source;
  if (source === "none" || source === "user") return payload;
  const shot = shots.find((s) => s.id === job.shot_id);
  if (shot?.start_frame_url) return { ...payload, frame_image_url: shot.start_frame_url };
  return payload;
}

/**
 * Start & end frame: imagen inicial y final que se envían (`image` + `last_frame` de ImageToVideo).
 * Se leen del plano EN EL MOMENTO DEL ENVÍO (el usuario puede cambiarlas mientras el job espera); el
 * inicio, si falta y el plano encadena, es el último fotograma del anterior.
 */
export function firstLastFrames(shot: Shot, payload: JobPayload, previousFrame: string | null): { start: string | null; end: string | null } {
  const start = shot.start_frame_url || previousFrame || (typeof payload.frame_image_url === "string" ? payload.frame_image_url : null);
  const end = shot.end_frame_url || (typeof payload.last_frame === "string" ? payload.last_frame : null);
  return { start: start || null, end: end || null };
}

function isFirstLast(payload: JobPayload): boolean {
  return payload.generation_mode === "first_last";
}

/**
 * Ruta de Vulcano que usaría HOY este job (best-effort, solo para el debug genérico: ver
 * `applyVideoProviderParams`/`submit` en `providers/vulcano.ts`, que elige la ruta real según si ya
 * hay imagen de entrada).
 */
function legacyVulcanoEndpoint(kind: Job["kind"], payload: JobPayload): string {
  if (kind === "video") return payload.frame_image_url ? "model/ImageToVideo" : "model/TextToVideo";
  if (kind === "image") {
    const hasImage = !!payload.frame_image_url || !!(payload.reference_image_urls ?? []).length;
    return hasImage ? "model/ImageToImage" : "model/TextToImage";
  }
  return "model/TextToSpeech";
}

/**
 * Debug genérico (sin compilador R2V): todo job, incluidos los de imagen de elementos (sin
 * `shot_id`) y los de vídeo con un modelo de Vulcano normal (sin reglas R2V), guarda SU payload real.
 */
function genericDebug(job: Job, payload: JobPayload): Record<string, unknown> {
  const { prompt: _prompt, ...params } = payload as Record<string, unknown>;
  return {
    transport: "vulcano",
    endpoint: legacyVulcanoEndpoint(job.kind, payload),
    model: job.model ?? null,
    provider: job.provider ?? null,
    prompt: typeof payload.prompt === "string" ? payload.prompt : null,
    params,
  };
}

/**
 * Fotograma final del plano anterior de la misma escena (cadena "continue"), mismo criterio que
 * `preview-payload/route.ts` y `buildShotJobData`: null si el plano no encadena o aún no hay fotograma.
 */
export function previousShotLastFrame(shot: Shot, graph: SeriesGraph): string | null {
  if ((shot.transition ?? "continue") !== "continue") return null;
  const siblings = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
  const idx = siblings.findIndex((s) => s.id === shot.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  return prev?.last_frame_url ?? null;
}

/**
 * Adapta el payload del transporte `vulcano_grok` a lo que `VulcanoVideoProvider.submit` espera.
 * - `reference_audios`: desenvuelve de [{voice_id: "eve"}] a ["eve"] (plain array que Vulcano acepta).
 * - `frame_image_url`: inyecta el fotograma anterior si el plano encadena (mismo patrón que Wiro).
 * El compilador produce reference_images ya como array plano de URLs (format: "url"), sin desempaquetar.
 */
function adaptVulcanoGrokPayload(payload: JobPayload, entry: R2VModelEntry, previousShotLastFrameUrl: string | null): JobPayload {
  const out: JobPayload = { ...payload };

  // Fotograma anterior → frame_image_url (body.image en el provider) si el plano encadena con "continue".
  if (previousShotLastFrameUrl) {
    out.frame_image_url = previousShotLastFrameUrl;
  }

  // Desenvuelve reference_audios: [{voice_id: "eve"}] → ["eve"].
  const audioField = entry.audio?.field;
  if (audioField && out[audioField]) {
    const audios = out[audioField];
    if (Array.isArray(audios)) {
      out[audioField] = audios.map((a: unknown) => (typeof a === "object" && a && "voice_id" in a ? (a as { voice_id: string }).voice_id : a));
    }
  }

  return out;
}

/**
 * Adapta el payload del transporte `vulcano_openrouter` a lo que `VulcanoVideoProvider.submit` espera.
 * OpenRouter vía Vulcano (15-12-2026): `reference_audios` (array de URLs) SÍ funciona para modelos que
 * anuncian audio input (Seedance 2+); `reference_images` NO está confirmado en la guía → sin imagen refs
 * en la entrada del registro, solo el fotograma inicial si el plano es i2v. `generate_audio:true`
 * obligatorio.
 */
function adaptVulcanoOpenRouterPayload(payload: JobPayload, entry: R2VModelEntry, previousShotLastFrameUrl: string | null): JobPayload {
  const out: JobPayload = { ...payload };

  // Fotograma inicial (si el plano encadena): va en `frame_image_url` (body.image en el provider).
  if (previousShotLastFrameUrl && !out.frame_image_url) {
    out.frame_image_url = previousShotLastFrameUrl;
  }

  // `reference_images` (SIN VERIFICAR en OpenRouter, ver registry.ts) y `reference_audios` ya vienen
  // como arrays de URLs del compilador; el provider los pasa tal cual a Vulcano.
  const imageField = entry.image?.field;
  if (imageField && out[imageField]) {
    const refs = out[imageField];
    out.reference_images = Array.isArray(refs) ? refs.filter((v): v is string => typeof v === "string") : [];
  }
  const audioField = entry.audio?.field;
  if (audioField && out[audioField]) {
    const refs = out[audioField];
    out.reference_audios = Array.isArray(refs) ? refs.filter((v): v is string => typeof v === "string") : [];
  }

  // `generate_audio` OBLIGATORIO para OpenRouter (lo exige la guía).
  if (out.generate_audio == null) out.generate_audio = true;

  // Vulcano necesita el alias del router (config.model) además del modelo real (ya en `router_model`
  // vía `R2VModelEntry.defaults`): ver `ROUTER_ALIAS.openrouter` en `vulcano/catalog.ts`.
  out.vulcano_provider = "openrouter";
  out.model = "openrouter_dynamic";

  // Precio estimado ($/s observado en la guía) para el presupuesto.
  if (entry.pricePerSecond != null && out.catalog_cost == null) {
    const duration = typeof out.duration_seconds === "number" ? out.duration_seconds : 0;
    out.catalog_cost = entry.pricePerSecond * duration;
  }

  return out;
}

/**
 * Adapta el payload del transporte `vulcano_imagerouter` (ImageRouter vía Vulcano): una sola imagen
 * de referencia (Vulcano usa la primera de `reference_images`) y ningún audio (su driver no lo envía).
 * Si el plano encadena, el fotograma anterior va como `image` inicial.
 */
function adaptVulcanoImageRouterPayload(payload: JobPayload, entry: R2VModelEntry, previousShotLastFrameUrl: string | null): JobPayload {
  const out: JobPayload = { ...payload };
  if (previousShotLastFrameUrl && !out.frame_image_url) out.frame_image_url = previousShotLastFrameUrl;
  const imageField = entry.image?.field;
  if (imageField && out[imageField]) {
    const refs = out[imageField];
    out.reference_images = Array.isArray(refs) ? refs.filter((v): v is string => typeof v === "string").slice(0, 1) : [];
  }
  delete out.reference_audios;
  out.vulcano_provider = "imagerouter";
  out.model = "imagerouter_dynamic";
  if (entry.pricePerSecond != null && out.catalog_cost == null) {
    const duration = typeof out.duration_seconds === "number" ? out.duration_seconds : 0;
    out.catalog_cost = entry.pricePerSecond * duration;
  }
  return out;
}

/**
 * Adapta el payload del transporte `vulcano_wiro` a lo que `VulcanoVideoProvider.submit` espera.
 * Actualizado 15-12-2026: el gateway Vulcano ahora pasa los campos comunes `reference_images` +
 * `reference_audios` directamente a Wiro (antes solo admitía 1 imagen + 1 audio en campos
 * `image`/`audio`). El compilador produce el payload en formato genérico del registro R2V; aquí se
 * remapea a la forma que el provider lee: `frame_image_url` (fotograma inicial si el plano encadena),
 * `reference_images` + `reference_audios` (arrays de URLs), `generate_audio`, `vulcano_provider`,
 * `model` = alias del router, `router_model` = modelo real. Los campos `duration_seconds`, `resolution`
 * y `generate_audio:true` son OBLIGATORIOS para Wiro.
 */
function adaptVulcanoWiroPayload(payload: JobPayload, entry: R2VModelEntry, previousShotLastFrameUrl: string | null): JobPayload {
  const out: JobPayload = { ...payload };

  // Fotograma inicial (si el plano encadena con "continue"): va en `frame_image_url` (body.image en el
  // provider), separado de reference_images. El compilador no lo mete en el payload para este modelo
  // (supportsFirstFrame:false), así que lo inyectamos aquí si hace falta.
  if (previousShotLastFrameUrl && !out.frame_image_url) {
    out.frame_image_url = previousShotLastFrameUrl;
  }

  // `reference_images` y `reference_audios` ya vienen como arrays de URLs en el payload del compilador
  // (el provider los pasa tal cual a Vulcano, que los forwarda a Wiro como `inputImage`/`inputAudio`).
  // Reglas con `via: "extra_params"` (Kling `inputImageReference`/`inputAll`, MAGI-2): el campo es el
  // nombre nativo de Wiro y la lista va en `extra_params`, que Vulcano reenvía tal cual a /Run.
  const extra: Record<string, unknown> = { ...((out.extra_params as Record<string, unknown> | undefined) ?? {}) };
  for (const [rule, common] of [[entry.image, "reference_images"], [entry.audio, "reference_audios"]] as const) {
    if (!rule?.field || !out[rule.field]) continue;
    const raw = out[rule.field];
    const urls = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
    if (rule.via === "extra_params") {
      delete out[rule.field];
      if (urls.length > 0) extra[rule.field] = urls;
    } else {
      out[common] = urls;
    }
  }
  if (Object.keys(extra).length > 0) out.extra_params = extra;
  else delete out.extra_params;

  // El fotograma inicial de un "continue" lo coloca `placeFirstFrame` (según la forma del registro).

  // `generate_audio` OBLIGATORIO para Wiro (el modelo lo exige, no el gateway).
  if (out.generate_audio == null) out.generate_audio = true;

  // Vulcano necesita el alias del router (config.model) además del modelo real (ya en `router_model`
  // vía `R2VModelEntry.defaults`): ver `ROUTER_ALIAS.wiroai` en `vulcano/catalog.ts`.
  out.vulcano_provider = "wiroai";
  out.model = "wiroai_dynamic";

  // `pricePerSecond` del registro es un $/s real observado (ver registry.ts); `catalog_cost` es la
  // única vía que `VulcanoVideoProvider.submit` tiene para estimar el coste de un alias de router
  // (no está en `BASE_VIDEO_COST_PER_SECOND`, esa tabla es solo de modelos base).
  if (entry.pricePerSecond != null && out.catalog_cost == null) {
    const duration = typeof out.duration_seconds === "number" ? out.duration_seconds : 0;
    out.catalog_cost = entry.pricePerSecond * duration;
  }

  return out;
}

/**
 * Start & end frame por Wiro (vía Vulcano) CON referencias. El `ImageToVideo` del driver de Wiro solo
 * manda `image` → `inputImage` y `last_frame` → `inputImageLast`: las referencias (`reference_images`,
 * `reference_audios`) no viajan, y las de `extra_params` irían como texto JSON en un multipart. Por eso,
 * si hay referencias, el clip va por `TextToVideo` (sin `frame_image_url`) y los fotogramas viajan aparte:
 * - Reglas `via: "extra_params"` (Kling 4.0 Reference/Flash, MAGI-2): `inputImage` (primer fotograma) e
 *   `inputImageLast` (último) como listas en `extra_params`, junto a `inputImageReference`/`inputAudio`
 *   (cuerpo JSON, igual que en Omni Reference). En Kling las referencias se numeran antes que los
 *   fotogramas (@image_1…), así que sus etiquetas no cambian; los fotogramas cuentan para el tope de 10.
 * - Reglas comunes (`reference_images` → `inputImage`: Seedance Reference, MiniMax H3 R2V, Wan/HappyWan
 *   R2V): no tienen campo de primer ni de último fotograma; inicio y final se añaden DETRÁS de las
 *   referencias (no desplazan sus etiquetas) y el prompt dice qué etiqueta es cada uno. Si no caben en el
 *   máximo de imágenes del modelo, se envían solo las referencias.
 */
function packWiroFirstLastWithRefs(payload: JobPayload, entry: R2VModelEntry): JobPayload {
  const start = typeof payload.frame_image_url === "string" ? payload.frame_image_url : null;
  const end = typeof payload.last_frame === "string" ? payload.last_frame : null;
  const rule = entry.image;
  const extra: Record<string, unknown> = { ...((payload.extra_params as Record<string, unknown> | undefined) ?? {}) };
  const viaRefs = rule?.via === "extra_params" ? (Array.isArray(extra[rule.field]) ? (extra[rule.field] as string[]) : []) : [];
  const commonRefs = Array.isArray(payload.reference_images) ? (payload.reference_images as string[]) : [];
  const audioRule = entry.audio;
  const viaAudios = audioRule?.via === "extra_params" && Array.isArray(extra[audioRule.field]) ? (extra[audioRule.field] as string[]) : [];
  const hasRefs =
    viaRefs.length > 0 || commonRefs.length > 0 || viaAudios.length > 0 || (Array.isArray(payload.reference_audios) && payload.reference_audios.length > 0);
  if (!rule || !hasRefs || !start || !end) return payload; // sin referencias: ImageToVideo de siempre.

  const out: JobPayload = { ...payload };
  delete out.frame_image_url;
  delete out.last_frame;
  if (rule.via === "extra_params") {
    const both = viaRefs.length + 2 <= (rule.max ?? Infinity);
    extra.inputImage = [start];
    if (both) extra.inputImageLast = [end]; // sin hueco para los dos: se prioriza el inicio.
    out.extra_params = extra;
    // Kling numera los fotogramas detrás de las referencias y pide decir para qué sirve cada imagen:
    // sin esta frase, la prueba del 16-12-2026 abrió en otro encuadre (el inicio no se respetó).
    if (entry.framesTaggedAfterRefs) {
      const tag = (i: number) => rule.template.replace("{n}", String(i + rule.start));
      const last = both && entry.framesTaggedAfterRefs === "first_last" ? ` and ${tag(viaRefs.length + 1)} is its last frame` : "";
      out.prompt = `${tag(viaRefs.length)} is the first frame of the video${last}. ${String(payload.prompt ?? "")}`;
    }
    return out;
  }
  if (commonRefs.length + 2 > (rule.max ?? Infinity)) return payload;
  const tag = (i: number) => rule.template.replace("{n}", String(i + rule.start));
  out.reference_images = [...commonRefs, start, end];
  out.prompt = `${tag(commonRefs.length)} is the first frame of the video and ${tag(commonRefs.length + 1)} is its last frame. ${String(payload.prompt ?? "")}`;
  return out;
}

const VULCANO_TRANSPORTS = new Set(["vulcano_wiro", "vulcano_grok", "vulcano_openrouter", "vulcano_imagerouter"]);

/**
 * Coloca el fotograma inicial de un "continue" (`frame_image_url` = el último del clip anterior) según
 * la forma del registro (`effectiveFirstFrameMode`):
 * - `in_refs`: detrás de las referencias (en `reference_images` o en la lista de `extra_params` del
 *   modelo), sin mover sus etiquetas, y el prompt dice qué etiqueta es. Sin `image`, va por TextToVideo.
 * - `wiro_input_image`: `extra_params.inputImage` (Kling/MAGI-2), por TextToVideo para que viajen las
 *   referencias; si el modelo numera los fotogramas tras las referencias, el prompt dice cuál es.
 * - `image`/`image_tagged`: se queda en `image` (o ya lo resolvió el compilador).
 * Si no cabe en el máximo de imágenes del modelo, se queda en `image`. Devuelve la forma aplicada, que
 * se guarda en `payload.first_frame_mode` (no viaja a Vulcano) para el reintento con la forma segura.
 */
export function placeFirstFrame(payload: JobPayload, entry: R2VModelEntry, transport: string, override?: FirstFrameMode | null): JobPayload {
  const frame = typeof payload.frame_image_url === "string" ? payload.frame_image_url : null;
  if (!frame || !VULCANO_TRANSPORTS.has(transport)) return payload;
  const mode = effectiveFirstFrameMode(entry, override);
  const rule = entry.image;
  const out: JobPayload = { ...payload, first_frame_mode: mode };
  if (!rule || (mode !== "in_refs" && mode !== "wiro_input_image")) return { ...out, first_frame_mode: mode === "in_refs" ? "image" : mode };
  const extra: Record<string, unknown> = { ...((payload.extra_params as Record<string, unknown> | undefined) ?? {}) };
  const viaExtra = rule.via === "extra_params";
  const refs = viaExtra
    ? (Array.isArray(extra[rule.field]) ? (extra[rule.field] as string[]) : [])
    : (Array.isArray(payload.reference_images) ? (payload.reference_images as string[]) : []);
  if (refs.length + 1 > (rule.max ?? Infinity)) return { ...out, first_frame_mode: "image" };
  const tag = rule.template.replace("{n}", String(refs.length + rule.start));
  const sentence = `${tag} is the first frame of the video: the clip opens exactly on that image (same framing, people, pose and light) and continues from it. `;

  if (mode === "wiro_input_image") {
    const audios = entry.audio?.via === "extra_params" ? extra[entry.audio.field] : payload.reference_audios;
    const hasRefs = refs.length > 0 || (Array.isArray(audios) && audios.length > 0);
    if (!hasRefs) return out; // sin referencias, el ImageToVideo de siempre ya lo manda en `inputImage`.
    extra.inputImage = [frame];
    out.extra_params = extra;
    delete out.frame_image_url;
    if (entry.framesTaggedAfterRefs) out.prompt = sentence + String(payload.prompt ?? "");
  } else {
    if (viaExtra) {
      extra[rule.field] = [...refs, frame];
      out.extra_params = extra;
    } else {
      out.reference_images = [...refs, frame];
    }
    out.prompt = sentence + String(payload.prompt ?? "");
    delete out.frame_image_url;
  }
  if (out.generation_mode === "i2v") out.generation_mode = "r2v";
  return out;
}

/**
 * Payload del job listo para el proveedor a partir del compilado: mezcla con el payload encolado,
 * fotograma compuesto, adaptador del transporte (Wiro/Grok/OpenRouter/ImageRouter) y, en Start & end
 * frame, inicio + final. Pura (sin red ni repo): la comparten el envío real y la vista previa del editor.
 */
export function assembleR2VJobPayload(opts: {
  payload: JobPayload;
  compiled: CompiledShot;
  entry: R2VModelEntry;
  shot: Shot;
  frames: { start: string | null; end: string | null } | null;
  previousFrame: string | null;
}): JobPayload {
  const { payload, compiled, entry: r2vEntry, shot, frames, previousFrame } = opts;
  const firstLast = !!frames;
  let finalPayload: JobPayload = { ...payload, ...(compiled.payload as JobPayload) };
  // Fotograma compuesto en esta misma tanda (job de imagen previo): al encolar el vídeo aún no existía,
  // así que se recoge ahora del plano (mismo criterio que `resolveVideoFrame` en la ruta legacy).
  if (!firstLast && (payload as { frame_source?: string }).frame_source === "composed" && !finalPayload.frame_image_url && shot.start_frame_url) {
    finalPayload.frame_image_url = shot.start_frame_url;
  }
  // «Fotograma primero»: el compilador ya puso la imagen de partida como @Image1 de las referencias (la
  // viñeta aprobada o el último fotograma del anterior). No hay `image` aparte ni se vuelve a colocar.
  const startInRefs = !firstLast && typeof (compiled.payload as { start_frame_in_refs?: unknown }).start_frame_in_refs === "string";
  if (startInRefs) {
    delete finalPayload.frame_image_url;
    delete (finalPayload as { start_frame_in_refs?: unknown }).start_frame_in_refs;
    if (finalPayload.generation_mode === "i2v") finalPayload.generation_mode = "r2v";
  }
  // En Start & end frame el inicio lo fija `frames`, no el encadenado: los adaptadores no deben pisarlo.
  const adapterPrevFrame = firstLast || startInRefs ? null : previousFrame;
  if (compiled.transport === "vulcano_wiro") finalPayload = adaptVulcanoWiroPayload(finalPayload, r2vEntry, adapterPrevFrame);
  if (compiled.transport === "vulcano_grok") finalPayload = adaptVulcanoGrokPayload(finalPayload, r2vEntry, adapterPrevFrame);
  if (compiled.transport === "vulcano_openrouter") finalPayload = adaptVulcanoOpenRouterPayload(finalPayload, r2vEntry, adapterPrevFrame);
  if (compiled.transport === "vulcano_imagerouter") finalPayload = adaptVulcanoImageRouterPayload(finalPayload, r2vEntry, adapterPrevFrame);
  // Solo el fotograma de un "continue" (el compuesto va sin referencias: ImageToVideo de siempre).
  if (!firstLast && previousFrame && finalPayload.frame_image_url === previousFrame) {
    // Misma entrada que usó el compilador (la hermana del transporte activo, si tiene reglas de imagen).
    const resolved = resolveEntryForTransport(r2vEntry);
    const modeEntry = resolved.image ? resolved : r2vEntry;
    const override = (payload as { first_frame_override?: FirstFrameMode | null }).first_frame_override ?? null;
    finalPayload = placeFirstFrame(finalPayload, modeEntry, compiled.transport, override);
  }
  if (frames) {
    // Start & end frame = `image` (inicio) + `last_frame` (final) de ImageToVideo + las voces de
    // referencia (las ha colocado el adaptador de cada transporte). Sin imágenes de referencia: el
    // compilador no las adjunta en este modo.
    finalPayload = { ...finalPayload, frame_image_url: frames.start, last_frame: frames.end };
    if (compiled.transport === "vulcano_wiro") finalPayload = packWiroFirstLastWithRefs(finalPayload, r2vEntry);
  }
  return finalPayload;
}

/**
 * Viñeta de «fotograma primero» encolada por `generate_episode` en la misma cadena que su decorado y su vídeo:
 * el prompt y las referencias se componen AHORA, desde el decorado ya generado y el plano tal como está. Sin
 * decorado (falló o se borró), no se envía.
 */
async function resolveLazyKeyframe(repo: Repo, job: Job, payload: JobPayload): Promise<ResolvedSubmitPayload> {
  const graph = await repo.getGraph(job.series_id);
  const shotId = job.shot_id ?? job.target?.id ?? null;
  const shot = graph?.shots.find((s) => s.id === shotId) ?? null;
  const node = shot ? graph?.nodes.find((n) => n.id === shot.node_id) ?? null : null;
  const setup = node && shot ? sceneSetupFor(node, shot.scene_id) : null;
  if (!graph || !shot || !node || !setup || !keyframeBase(setup, shot)) {
    const msg = `No hay vista de la hoja ni decorado de la escena ${setup?.scene_id ?? shot?.scene_id ?? "?"} del que sacar la viñeta del plano ${shot ? shot.order_index + 1 : "?"}.`;
    return { payload, debug: { ...genericDebug(job, payload), blockers: [msg] }, blockedMessage: msg };
  }
  const built = buildShotKeyframeJob(graph, node, shot, setup);
  const out = { ...(built.payload as JobPayload) };
  return { payload: out, debug: { ...genericDebug(job, out), lazy_keyframe: true, references: built.references, warnings: built.warnings } };
}

/** Resultado de resolver el payload real a enviar: ver doc-comment de `resolveR2VPayload`. */
export interface ResolvedSubmitPayload {
  payload: JobPayload;
  debug: Record<string, unknown>;
  /** Si viene, el envío debe fallar con `error_code:"blocked"` SIN llamar a ningún proveedor. */
  blockedMessage?: string;
  /** Modelo NATIVO efectivo (para que `providerFor` elija el transporte R2V correcto). */
  modelId?: string;
}

/**
 * Resuelve el payload REAL a enviar para un job `queued`, justo antes de enviarlo (no al encolarlo:
 * freshness, ver doc-comment de `compileShot` en `r2v/compiler.ts`). Jobs sin plano (`kind!=="video"`
 * o sin `shot_id`, p. ej. imagen de un personaje/localización) y planos cuyo modelo efectivo no tiene
 * reglas R2V (`findR2VEntryByNativeModel` → `null`) NO pasan por el compilador: se mantiene el flujo
 * normal (`resolveVideoFrame`), pero TODOS obtienen un `debug` genérico con su payload real (incluso
 * los de Vulcano de siempre).
 */
export async function resolveR2VPayload(repo: Repo, job: Job, payload: JobPayload): Promise<ResolvedSubmitPayload> {
  if (job.kind === "image" && job.target?.entity === "shot_keyframe" && (payload as { lazy_keyframe?: unknown }).lazy_keyframe) {
    return resolveLazyKeyframe(repo, job, payload);
  }
  if (job.kind !== "video" || !job.shot_id) {
    return { payload, debug: genericDebug(job, payload) };
  }

  const graph = await repo.getGraph(job.series_id);
  const shot = graph?.shots.find((s) => s.id === job.shot_id) ?? null;
  const node = shot ? (graph?.nodes.find((n) => n.id === shot.node_id) ?? null) : null;

  const legacy = async (): Promise<ResolvedSubmitPayload> => {
    let resolved = await resolveVideoFrame(repo, job, payload);
    if (isFirstLast(resolved) && shot && graph) {
      const { start, end } = firstLastFrames(shot, resolved, previousShotLastFrame(shot, graph));
      resolved = { ...resolved, frame_image_url: start, last_frame: end };
      if (!start || !end) {
        const msg = `Start & end frame sin ${!start ? "fotograma inicial" : "fotograma final"}: elígelo en el editor del plano o vuelve a Omni Reference.`;
        return { payload: resolved, debug: { ...genericDebug(job, resolved), blockers: [msg] }, blockedMessage: msg };
      }
    }
    return { payload: resolved, debug: genericDebug(job, resolved) };
  };

  if (!graph || !shot || !node) return legacy();

  const effective = resolveEffectiveProduction(shot, graph.series);
  // Para routers, `effective.provider` es el router (wiroai/openrouter/imagerouter) y `effective.model`
  // es el `router_model` real (bytedance/seedance-2-5-reference…); para modelos base, `provider` = grok/gemini.
  const r2vEntry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
  if (!r2vEntry || r2vEntry.transport === "legacy") return legacy();

  const lines = graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  // Voz por URL (Seedance): asegura el recorte de ≤ 8 s de cada personaje que habla (relleno perezoso
  // para los que eligieron su voz antes de existir el recorte; se guarda en su ficha).
  const firstLast = isFirstLast(payload);
  if (shot.audio_mode === "references" && r2vEntry.audio && r2vEntry.audio.format !== "voice_id") {
    const speakerIds = new Set(lines.map((l) => l.character_id).filter((id): id is string => !!id));
    // Con un total de audio por plano (MiniMax/Wan: 15 s) cada voz se recorta a su parte.
    const maxSeconds = perVoiceReferenceSeconds(r2vEntry.audio.maxTotalSeconds, speakerIds.size);
    graph.characters = await Promise.all(
      graph.characters.map((c) =>
        speakerIds.has(c.id) ? ensureVoiceReference(job.series_id, c, (id, patch) => repo.updateCharacter(id, patch), maxSeconds) : c,
      ),
    );
  }
  // Storyboard visual (docs/storyboard-visual-y-continuidad.md): un plano B/C se mide contra el PLAN (su
  // fotograma aprobado + su estado), así que no lleva el último fotograma real del anterior ni se comprueba
  // contra él, ni depende de su toma; sin fotograma aprobado no se rueda. Los A ("continue") como siempre.
  const sb = storyboardPlan(graph, node, shot, firstLast);
  if (sb.planned) {
    const gate = keyframeGate(shot, previousShot(shot, graph.shots));
    if (gate) {
      return {
        payload,
        debug: { transport: r2vEntry.transport, model: job.model ?? null, provider: job.provider ?? null, storyboard: { case: sb.case }, blockers: [gate] },
        blockedMessage: gate,
      };
    }
  }
  // Escena parada: el plano anterior no pasó la revisión automática de su toma o está por rehacer (ver
  // `sceneStopFor`; con orden estricto, también el último de la escena anterior). Con storyboard visual solo
  // para a los A: el anterior con «retake» para al que lo continúa; los B/C no parten de él.
  // Orden "plan" (26-12-2026, también sin storyboard): un corte no espera al anterior ni se para por él; puede
  // ir a la vez que el anterior se rueda o se rehace.
  const planOrder = sb.active || graph.series.production_settings?.generation_order === "plan";
  const isContinue = (shot.transition ?? "continue") === "continue";
  if (autoTakeReviewMode(graph) !== "off" && (!planOrder || isContinue)) {
    const stop = sceneStopFor(shot, graph, { strict: sb.active || strictGenerationOrder(graph.series.production_settings) });
    if (stop) {
      return {
        payload,
        debug: { transport: r2vEntry.transport, model: job.model ?? null, provider: job.provider ?? null, blockers: [stop] },
        blockedMessage: stop,
      };
    }
  }
  const previousFrame = previousShotLastFrame(shot, graph);
  // "continue" con el último fotograma real del anterior: se comprueba que el guion de este clip no lo
  // contradiga (ver `continuity-check.ts`) y lo que se ve pasa a ser el estado inicial del prompt.
  // Tras un CORTE en el mismo sitio, el fotograma real del anterior no va al payload, pero se comprueba el
  // ESTADO (decorado, objetos, vestuario, heridas) que este clip da por hecho (`previousForStateAfterCut`).
  // Con storyboard visual, un B/C no se comprueba contra el fotograma real del anterior (se mide contra el plan).
  // Con orden "plan", el fotograma del anterior en un corte solo vale si ese plano no se está rodando o
  // rehaciendo ahora (sería el de su toma vieja) ni está pendiente de rehacer.
  const cutPrev = !isContinue ? previousForStateAfterCut(shot, graph)?.prev ?? null : null;
  const cutPrevBusy =
    planOrder && !!cutPrev &&
    (!!cutPrev.clip_stale ||
      // Toma anterior suspendida en la revisión: el corte se rueda igual, pero sin heredar su fotograma.
      !!sceneStopFor(shot, graph) ||
      (await repo.listJobs(job.series_id)).some((j) => j.kind === "video" && j.shot_id === cutPrev.id && j.id !== job.id && !["done", "failed", "canceled"].includes(j.status)));
  const stateFrame = sb.planned || cutPrevBusy ? null : (previousFrame ?? cutPrev?.last_frame_url ?? null);
  let continuity = null as Awaited<ReturnType<typeof ensureContinuityCheck>>;
  if (!firstLast && stateFrame) {
    continuity = await ensureContinuityCheck({ graph, shot, lines, frameUrl: stateFrame, updateShot: (id, patch) => repo.updateShot(id, patch) });
    if (continuity) {
      shot.continuity_check = continuity;
      if (continuity.conflicts.length > 0 && !continuity.ignored) {
        const msg = continuityBlockMessage(continuity);
        return {
          payload,
          debug: { transport: r2vEntry.transport, model: job.model ?? null, provider: job.provider ?? null, continuity, blockers: [msg] },
          blockedMessage: msg,
        };
      }
    }
  }
  const startState = firstLast ? null : startStateFor(shot, graph);
  // Corte en la misma escena con el fotograma real del anterior como referencia (si está activado): lo que el
  // verificador vio en ESE fotograma va con él. Con storyboard visual, en un B/C va el fotograma aprobado (lo
  // pone el compilador) y no el real del anterior.
  const cutRef = firstLast || sb.planned || cutPrevBusy ? null : cutContinuityFrame(shot, graph);
  const cutFrame = cutRef
    ? { url: cutRef.url, observed: continuity && continuity.mode === "cut" && continuity.frame_url === cutRef.url ? continuity.observed_state : null }
    : null;
  const compiled = compileShot({ graph, node, shot, lines, modelId: r2vEntry.id, previousShotLastFrameUrl: previousFrame, firstLast, startState, cutFrame });
  const frames = firstLast ? firstLastFrames(shot, payload, previousFrame) : null;
  const frameBlockers =
    frames && (!frames.start || !frames.end)
      ? [`Start & end frame sin ${!frames.start ? "fotograma inicial" : "fotograma final"}: elígelo en el editor del plano o vuelve a Omni Reference.`]
      : [];

  // Los blockers del compilador ya incluyen las voces (voiceCheck) cuando el plano pide voz por referencia.
  if (compiled.blockers.length > 0 || frameBlockers.length > 0) {
    const blockers = [...frameBlockers, ...compiled.blockers];
    return {
      payload,
      debug: {
        transport: compiled.transport,
        endpoint: compiled.endpoint,
        model: job.model ?? null,
        provider: job.provider ?? null,
        prompt: compiled.prompt,
        warnings: compiled.warnings,
        blockers,
      },
      blockedMessage: blockers.join("; "),
    };
  }

  const finalPayload = assembleR2VJobPayload({ payload, compiled, entry: r2vEntry, shot, frames, previousFrame });

  const { prompt: _compiledPrompt, ...params } = compiled.payload as Record<string, unknown>;
  const debug: Record<string, unknown> = {
    transport: compiled.transport,
    endpoint: compiled.endpoint,
    model: job.model ?? null,
    provider: job.provider ?? null,
    prompt: typeof finalPayload.prompt === "string" ? finalPayload.prompt : compiled.prompt,
    params,
    refs: compiled.refs,
    alias_map: compiled.aliasMap,
    warnings: compiled.warnings,
    ...(startState ? { start_state: startState } : {}),
    ...(cutFrame ? { continuity_frame: cutFrame } : {}),
    ...(continuity ? { continuity } : {}),
    ...(sb.active ? { storyboard: { case: sb.case, keyframe_url: sb.keyframeUrl } } : {}),
    ...(frames ? { mode: "first_last", start_frame: frames.start, end_frame: frames.end } : { mode: "r2v" }),
    ...(typeof finalPayload.first_frame_mode === "string"
      ? {
          first_frame_mode: finalPayload.first_frame_mode,
          // Si falla en el proveedor, se reintenta una vez con el fotograma detrás de las referencias.
          first_frame_fallback:
            (finalPayload.first_frame_mode === "image" || finalPayload.first_frame_mode === "wiro_input_image") &&
            canSendFirstFrameInRefs(resolveEntryForTransport(r2vEntry).image ? resolveEntryForTransport(r2vEntry) : r2vEntry),
        }
      : {}),
  };

  return { payload: finalPayload, debug, modelId: effective.model };
}

async function doSubmit(
  repo: Repo,
  providers: ProviderGetters,
  job: Job,
  resolved: ResolvedSubmitPayload,
): Promise<SubmitResult> {
  const provider = await providerFor(providers, job, resolved.modelId);
  // Audio (TTS / música / efectos): el proveedor elige ruta y modelo por `payload.provider`/`payload.model`,
  // que viven en el Job, no en su payload. Sin pasarlos caía siempre al TTS de ElevenLabs: la «música»
  // salía como una voz leyendo el prompt y la narración con voz de Grok fallaba (21-12-2026).
  if (job.kind === "audio" || job.kind === "music" || job.kind === "sfx" || job.kind === "narration") {
    return provider.submit({ ...resolved.payload, provider: resolved.payload.provider ?? job.provider ?? undefined, model: resolved.payload.model ?? job.model ?? undefined });
  }
  return provider.submit(resolved.payload);
}

/** Procesa un job `queued`: marca `submitting`, resuelve el payload (R2V o legacy), envía (con 1
 * reintento) y pasa a `running`. Un bloqueo duro del compilador (`resolved.blockedMessage`) falla el
 * job SIN llamar a ningún proveedor. */
export async function submitJob(repo: Repo, providers: ProviderGetters, job: Job, instanceId: string): Promise<void> {
  await repo.updateJob(job.id, {
    status: "submitting",
    submitted_at: nowIso(),
    locked_by: instanceId,
    locked_until: leaseUntil(SUBMIT_LEASE_MS),
    attempts: job.attempts + 1,
  });

  let resolved: ResolvedSubmitPayload | undefined;
  try {
    resolved = await resolveR2VPayload(repo, job, (job.payload ?? {}) as JobPayload);
    if (resolved.blockedMessage) {
      await failJob(repo, job, "blocked", `Envío bloqueado: ${resolved.blockedMessage}`, resolved.debug);
      return;
    }

    let result;
    try {
      result = await doSubmit(repo, providers, job, resolved);
    } catch (firstError) {
      console.warn(`[jobs] submit falló (reintento 1) para ${job.id}:`, firstError);
      result = await doSubmit(repo, providers, job, resolved);
    }
    await repo.updateJob(job.id, {
      ext_job_id: result.extId,
      status: "running",
      started_at: nowIso(),
      cost_usd: result.cost ?? job.cost_usd,
      locked_until: leaseUntil(WORK_LEASE_MS),
      error: null,
      error_code: null,
      // `vulcano_request`: el cuerpo EXACTO que recibió Vulcano (lo que enseña el editor en «Último envío»).
      request_debug: { ...resolved.debug, ...(result.request ? { vulcano_request: result.request } : {}), provider_request_id: result.extId },
    });
  } catch (error) {
    const fallback = firstFrameFallbackPatch(job, resolved?.debug ?? null, String((error as Error)?.message ?? error));
    if (fallback) {
      console.warn(`[jobs] ${job.label ?? job.id}: envío rechazado con el fotograma en su campo propio → reintento con el fotograma entre las referencias`);
      await repo.updateJob(job.id, { ...fallback, request_debug: resolved?.debug ?? null });
      return;
    }
    await failSubmit(repo, job, error, resolved?.debug ?? null);
  }
}

/** Marca el job (y su plano, si aplica) como fallido. `request_debug` es best-effort: null si no se
 * llegó a resolver ningún payload (p. ej. `getGraph` ya falló). */
async function failJob(repo: Repo, job: Job, errorCode: string, message: string, debug: Record<string, unknown> | null = null): Promise<void> {
  await repo.updateJob(job.id, {
    status: "failed",
    error: message,
    error_code: errorCode,
    finished_at: nowIso(),
    locked_by: null,
    locked_until: null,
    request_debug: debug,
  });
  if (job.kind === "video" && job.shot_id) {
    await repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
  }
}

async function failSubmit(repo: Repo, job: Job, error: unknown, debug: Record<string, unknown> | null = null): Promise<void> {
  await failJob(repo, job, "submit_error", `No se pudo enviar al proveedor: ${String((error as Error)?.message ?? error)}`, debug);
}
