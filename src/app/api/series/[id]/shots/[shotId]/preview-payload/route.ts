import { getRepo } from "@/lib/repo";
import { resolveEffectiveProduction, buildShotJobData } from "@/lib/production";
import { listAllProviderCapabilities } from "@/lib/providers";
import { buildVulcanoVideoRequest } from "@/lib/providers/vulcano";
import { assembleR2VJobPayload, firstLastFrames } from "@/lib/jobs/submit";
import type { JobPayload } from "@/lib/providers/types";
import { savedReviewFor } from "@/lib/scene-qa";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { compileShot, planVoices, shotSpeakers, type CompiledShot, type VoicePlanItem } from "@/lib/r2v/compiler";
import { startStateFor } from "@/lib/continuity-check";
import type { Shot } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Overrides del estado LOCAL (sin guardar) del editor de plano: lo que el usuario está a punto de guardar. */
interface PreviewOverrides {
  provider?: string | null;
  model?: string | null;
  resolution?: string | null;
  aspect_ratio?: string | null;
  duration_seconds?: number;
  audio_mode?: "references" | "model" | null;
  /** Modo del clip: "r2v" (Omni Reference) o "first_last" (Start & end frame). */
  generation_mode?: "r2v" | "first_last" | null;
  start_frame_url?: string | null;
  end_frame_url?: string | null;
}

/** Forma mínima cuando el modelo efectivo no tiene reglas R2V: sigue el flujo normal (i2v/t2v de siempre). */
interface LegacyPreview {
  transport: "legacy";
  /** El flujo antiguo resuelve el fotograma al enviar: su cuerpo exacto solo se ve en «Último envío». */
  request: null;
  refs: [];
  warnings: [];
  blockers: [];
  /** Quién habla y con qué voz (nada se adjunta: el flujo normal no envía audio de referencia). */
  voices: VoicePlanItem[];
  line_timings: [];
}

/**
 * Preview de SOLO LECTURA del payload que se enviaría para un plano (panel "Referencias" + sección
 * "Debug · payload" de `ShotEditor`). Aplica los overrides del estado local del editor sobre una copia
 * del shot ya guardado, resuelve el modelo efectivo (`resolveEffectiveProduction`) y, si tiene reglas
 * R2V (`getR2VModel`), delega en `compileShot` (función pura, sin red). Si no, devuelve un fallback
 * "legacy" simple. NUNCA escribe en el repo, NUNCA crea un job, NUNCA llama a un proveedor.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; shotId: string }> },
): Promise<Response> {
  const { id: seriesId, shotId } = await params;

  let overrides: PreviewOverrides;
  try {
    overrides = ((await req.json()) ?? {}) as PreviewOverrides;
  } catch {
    overrides = {};
  }

  const repo = getRepo();
  const graph = await repo.getGraph(seriesId);
  if (!graph) return Response.json({ error: "Serie no encontrada." }, { status: 404 });

  const shot = graph.shots.find((s) => s.id === shotId) ?? null;
  if (!shot) return Response.json({ error: "Plano no encontrado." }, { status: 404 });

  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
  if (!node) return Response.json({ error: "Nodo del plano no encontrado." }, { status: 404 });

  const lines = graph.lines
    .filter((l) => l.shot_id === shot.id)
    .sort((a, b) => a.order_index - b.order_index);

  // Copia superficial del shot con los overrides del editor (mismo tratamiento que `saveChanges()` en
  // ShotEditor: "auto" de proveedor se guarda como null).
  const patchedShot: Shot = {
    ...shot,
    ...(overrides.provider !== undefined ? { provider: overrides.provider === "auto" ? null : overrides.provider || null } : {}),
    ...(overrides.model !== undefined ? { model: overrides.model || null } : {}),
    ...(overrides.resolution !== undefined ? { resolution: overrides.resolution || null } : {}),
    ...(overrides.aspect_ratio !== undefined ? { aspect_ratio: overrides.aspect_ratio || null } : {}),
    ...(overrides.duration_seconds !== undefined ? { duration_seconds: overrides.duration_seconds } : {}),
    ...(overrides.audio_mode !== undefined ? { audio_mode: overrides.audio_mode } : {}),
    ...(overrides.generation_mode !== undefined ? { generation_mode: overrides.generation_mode } : {}),
    ...(overrides.start_frame_url !== undefined ? { start_frame_url: overrides.start_frame_url || null } : {}),
    ...(overrides.end_frame_url !== undefined ? { end_frame_url: overrides.end_frame_url || null } : {}),
  };
  // El editor solo ofrece Start & end frame con modelos que lo admiten (`clipModesFor`).
  const firstLast = patchedShot.generation_mode === "first_last";

  const effective = resolveEffectiveProduction(patchedShot, graph.series);
  // `findR2VEntryByNativeModel` resuelve por el modelo NATIVO (lo que ya guarda `Shot.model`/
  // `effective.model`, no la clave lógica propia del registro) y ya aplica el transporte efectivo
  // (env `DEDALO_R2V_TRANSPORT`, pares wiro_direct/vulcano_wiro). Ver doc-comment en registry.ts.
  const r2vModel = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });

  if (!r2vModel) {
    const legacy: LegacyPreview = {
      transport: "legacy",
      request: null,
      refs: [],
      warnings: [],
      blockers: [],
      voices: planVoices(shotSpeakers(graph, lines), null, false),
      line_timings: [],
    };
    return Response.json(legacy);
  }

  // Fotograma final del plano anterior de la misma escena (mismo patrón que `buildShotJobData` en
  // production.ts): solo importa si este plano encadena ("continue").
  let previousShotLastFrameUrl: string | null = null;
  if ((patchedShot.transition ?? "continue") === "continue") {
    const siblings = graph.shots
      .filter((s) => s.node_id === node.id)
      .sort((a, b) => a.order_index - b.order_index);
    const idx = siblings.findIndex((s) => s.id === shot.id);
    const prev = idx > 0 ? siblings[idx - 1] : null;
    previousShotLastFrameUrl = prev?.last_frame_url ?? null;
  }

  const compiled: CompiledShot = compileShot({
    graph,
    node,
    shot: patchedShot,
    lines,
    modelId: r2vModel.id,
    previousShotLastFrameUrl,
    firstLast,
    // Vista previa sin gastar: usa la comprobación de continuidad ya guardada o el «así termina» del
    // anterior (la comprobación con el fotograma real solo la hace el envío).
    startState: firstLast ? null : startStateFor(patchedShot, graph),
  });

  // Frenos antes de gastar: los del compilador (referencias, voces) y, en Start & end frame, los fotogramas.
  const frames = firstLast ? firstLastFrames(patchedShot, {} as JobPayload, previousShotLastFrameUrl) : null;
  const missing = frames ? [!frames.start ? "fotograma inicial" : null, !frames.end ? "fotograma final" : null].filter(Boolean) : [];
  const blockers = missing.length ? [...compiled.blockers, `Start & end frame: falta ${missing.join(" y ")}.`] : compiled.blockers;

  // La petición EXACTA a Vulcano: el mismo camino que el envío real (payload del job → compilado →
  // adaptador del transporte → cuerpo de `VulcanoVideoProvider`). Otros transportes (directos) no van a Vulcano.
  let request: { route: string; body: Record<string, unknown> } | null = null;
  if (compiled.transport.startsWith("vulcano_")) {
    const caps = await listAllProviderCapabilities().catch(() => null);
    const job = buildShotJobData("video", { shot: patchedShot, graph, caps });
    const jobPayload = assembleR2VJobPayload({
      payload: job.payload as JobPayload,
      compiled,
      entry: r2vModel,
      shot: patchedShot,
      frames,
      previousFrame: firstLast ? null : previousShotLastFrameUrl,
    });
    const { route, body } = buildVulcanoVideoRequest(jobPayload);
    request = { route, body };
  }

  return Response.json({
    transport: compiled.transport,
    request,
    blockers,
    warnings: compiled.warnings,
    refs: compiled.refs,
    voices: compiled.voices,
    line_timings: compiled.line_timings,
    // QA de la escena: ¿la revisión guardada es de este mismo prompt? (si no, «Revisar escena» otra vez).
    review_stale: savedReviewFor(graph, patchedShot, compiled.prompt)?.stale ?? null,
  });
}
