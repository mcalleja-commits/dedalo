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
import type { JobPayload } from "@/lib/providers/types";
import type { ProviderGetters } from "./types";
import { leaseUntil, nowIso, SUBMIT_LEASE_MS, WORK_LEASE_MS } from "./lease";
import { resolveEffectiveProduction } from "@/lib/production";
import { ensureVoiceReference } from "@/lib/voice-reference";
import { findR2VEntryByNativeModel, type R2VModelEntry } from "@/lib/r2v/registry";
import { compileShot } from "@/lib/r2v/compiler";

/** `modelId` (el modelo NATIVO efectivo del plano, ver `resolveR2VPayload`) solo se usa para vídeo. */
async function providerFor(providers: ProviderGetters, job: Job, modelId?: string) {
  const preferred = job.provider ?? undefined;
  if (job.kind === "video") return providers.getVideoProvider(preferred, modelId);
  if (job.kind === "image") return providers.getImageProvider(preferred);
  if (job.kind === "audio") return providers.getAudioProvider(preferred);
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
      await repo.updateShot(job.shot_id, { frame_image_url: depShot.last_frame_url });
      return { ...payload, frame_image_url: depShot.last_frame_url, generation_mode: payload.generation_mode ?? "i2v" };
    }
    if (depShot?.status === "failed") {
      throw new Error(`Clip encadenado: el plano del que depende (${payload.depends_on_shot_id}) falló.`);
    }
    // Sin último fotograma todavía (p. ej. ffmpeg no pudo extraerlo): se envía sin imagen (cae a t2v).
    return payload;
  }

  const shot = shots.find((s) => s.id === job.shot_id);
  if (shot?.frame_image_url) return { ...payload, frame_image_url: shot.frame_image_url };
  return payload;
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
function previousShotLastFrame(shot: Shot, graph: SeriesGraph): string | null {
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
  // (el provider los pasa tal cual a Vulcano, que los forwarda a Wiro). Solo verificamos que estén bien.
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
  if (job.kind !== "video" || !job.shot_id) {
    return { payload, debug: genericDebug(job, payload) };
  }

  const legacy = async (): Promise<ResolvedSubmitPayload> => {
    const resolved = await resolveVideoFrame(repo, job, payload);
    return { payload: resolved, debug: genericDebug(job, resolved) };
  };

  const graph = await repo.getGraph(job.series_id);
  const shot = graph?.shots.find((s) => s.id === job.shot_id) ?? null;
  const node = shot ? (graph?.nodes.find((n) => n.id === shot.node_id) ?? null) : null;
  if (!graph || !shot || !node) return legacy();

  const effective = resolveEffectiveProduction(shot, graph.series);
  // Para routers, `effective.provider` es el router (wiroai/openrouter/imagerouter) y `effective.model`
  // es el `router_model` real (bytedance/seedance-2-5-reference…); para modelos base, `provider` = grok/gemini.
  const r2vEntry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
  if (!r2vEntry || r2vEntry.transport === "legacy") return legacy();

  const lines = graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  // Voz por URL (Seedance): asegura el recorte de ≤ 8 s de cada personaje que habla (relleno perezoso
  // para los que eligieron su voz antes de existir el recorte; se guarda en su ficha).
  if (shot.audio_mode === "references" && r2vEntry.audio && r2vEntry.audio.format !== "voice_id") {
    const speakerIds = new Set(lines.map((l) => l.character_id).filter((id): id is string => !!id));
    graph.characters = await Promise.all(
      graph.characters.map((c) => (speakerIds.has(c.id) ? ensureVoiceReference(job.series_id, c, (id, patch) => repo.updateCharacter(id, patch)) : c)),
    );
  }
  const previousFrame = previousShotLastFrame(shot, graph);
  const compiled = compileShot({ graph, node, shot, lines, modelId: r2vEntry.id, previousShotLastFrameUrl: previousFrame });

  const audioBlocked = shot.audio_mode === "references" && !compiled.voiceCheck.ok;
  if (compiled.blockers.length > 0 || audioBlocked) {
    const blockers =
      compiled.blockers.length > 0
        ? compiled.blockers
        : [`Se pidió voz por referencia para este plano pero falta para: ${compiled.voiceCheck.issues.map((i) => i.character_name).join(", ")}.`];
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

  let finalPayload: JobPayload = { ...payload, ...(compiled.payload as JobPayload) };
  if (compiled.transport === "vulcano_wiro") finalPayload = adaptVulcanoWiroPayload(finalPayload, r2vEntry, previousFrame);
  if (compiled.transport === "vulcano_grok") finalPayload = adaptVulcanoGrokPayload(finalPayload, r2vEntry, previousFrame);
  if (compiled.transport === "vulcano_openrouter") finalPayload = adaptVulcanoOpenRouterPayload(finalPayload, r2vEntry, previousFrame);
  if (compiled.transport === "vulcano_imagerouter") finalPayload = adaptVulcanoImageRouterPayload(finalPayload, r2vEntry, previousFrame);

  const { prompt: _compiledPrompt, ...params } = compiled.payload as Record<string, unknown>;
  const debug: Record<string, unknown> = {
    transport: compiled.transport,
    endpoint: compiled.endpoint,
    model: job.model ?? null,
    provider: job.provider ?? null,
    prompt: compiled.prompt,
    params,
    refs: compiled.refs,
    alias_map: compiled.aliasMap,
    warnings: compiled.warnings,
  };

  return { payload: finalPayload, debug, modelId: effective.model };
}

async function doSubmit(
  repo: Repo,
  providers: ProviderGetters,
  job: Job,
  resolved: ResolvedSubmitPayload,
): Promise<{ extId: string; cost?: number }> {
  const provider = await providerFor(providers, job, resolved.modelId);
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
      request_debug: { ...resolved.debug, provider_request_id: result.extId },
    });
  } catch (error) {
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
