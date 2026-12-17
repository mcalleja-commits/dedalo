import { getRepo } from "@/lib/repo";
import { resolveEffectiveProduction, buildShotActionText } from "@/lib/production";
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
  prompt: string;
  payload: null;
  refs: [];
  warnings: [];
  blockers: [];
  voiceCheck: null;
  /** Quién habla y con qué voz (nada se adjunta: el flujo normal no envía audio de referencia). */
  voices: VoicePlanItem[];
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
      prompt: buildShotActionText(patchedShot),
      payload: null,
      refs: [],
      warnings: [],
      blockers: [],
      voiceCheck: null,
      voices: planVoices(shotSpeakers(graph, lines), null, false),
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

  if (firstLast) {
    // Lo que se enviaría además del prompt: `image` (inicio) + `last_frame` (final), como en jobs/submit.ts.
    const start = patchedShot.start_frame_url || previousShotLastFrameUrl || null;
    const end = patchedShot.end_frame_url || null;
    const missing = [!start ? "fotograma inicial" : null, !end ? "fotograma final" : null].filter(Boolean);
    return Response.json({
      ...compiled,
      payload: { ...compiled.payload, image: start, last_frame: end },
      blockers: missing.length ? [...compiled.blockers, `Start & end frame: falta ${missing.join(" y ")}.`] : compiled.blockers,
    });
  }

  return Response.json(compiled);
}
