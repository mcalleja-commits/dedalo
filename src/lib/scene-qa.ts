/**
 * QA de la escena antes de generar (decisión del 20-12-2026: «que el Director avise de un error o warning
 * antes de generar un clip o un episodio, y que el usuario pueda pedirle que lo revise y lo corrija»).
 *
 * Dos capas (ver `skills/micro-series/references/15-qa-escena.md`, que es además el system prompt del revisor):
 * - Comprobaciones fijas: los blockers/warnings del compilador (falta una hoja, una voz, un fotograma…).
 *   Gratis, instantáneas, sin falsos positivos: sus blockers no se pueden ignorar.
 * - Revisión de coherencia: un modelo de texto lee el prompt compilado ENTERO, las frases y el «así termina»
 *   del clip anterior, y devuelve contradicciones y huecos (hora del día, END STATE imposible, continuidad,
 *   rasgos de identidad…). Se guarda en el plano (`Shot.scene_review`) con una firma del prompt y solo se
 *   repite si el clip cambia. Sus blockers frenan la generación salvo que el usuario decida ignorarlos.
 *
 * Sin LLM (modo demo) o con `DEDALO_SCENE_QA=off` no hay revisión de coherencia; un fallo de la llamada
 * nunca bloquea (se informa como «no se pudo revisar»).
 */
import { createHash } from "crypto";
import type { DialogueLine, QAFinding, SceneReview, SeriesGraph, Shot } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { compileShot } from "@/lib/r2v/compiler";
import { findR2VEntryByNativeModel } from "@/lib/r2v/registry";
import { buildShotActionText, resolveEffectiveProduction } from "@/lib/production";
import { cutContinuityFrame, parseJsonObject, previousForStateAfterCut, previousShotInNode, startStateFor } from "@/lib/continuity-check";
import { readSkillReference, skillIdForSeries } from "@/lib/skills/loader";
import { continuityCase, continuityGateFindings, previousShot, storyboardActive } from "@/lib/storyboard/state";

export interface ShotQA {
  shot_id: string;
  /** Posición del clip en su episodio (0-based). */
  order: number;
  blockers: QAFinding[];
  warnings: QAFinding[];
  /** Estado de la revisión de coherencia. */
  review_status: "ok" | "ignored" | "stale" | "unavailable" | "skipped";
  review: SceneReview | null;
  /** Prompt revisado (el que se enviaría). */
  prompt: string;
}

const linesOf = (graph: SeriesGraph, shot: Shot) =>
  graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);

function prevOf(graph: SeriesGraph, shot: Shot): Shot | null {
  if ((shot.transition ?? "continue") !== "continue") return null;
  return previousShotInNode(shot, graph.shots);
}

/**
 * Clip anterior contra el que se revisa la continuidad del ESTADO: el de "continue" y también el de un
 * corte dentro de la MISMA escena (mismo `scene_id`). Un corte de cámara cambia el encuadre, no el estado:
 * en el E1 de «Fuera de su tiempo» (23-12-2026) Jack llevaba las gafas bajadas sobre los ojos en el clip 1
 * y en el 2, con un corte, aparecían colgando del cuello sin que nadie las tocara; el revisor no lo vio
 * porque con "cut" no recibía el clip anterior.
 */
export function prevForReview(graph: SeriesGraph, shot: Shot): { shot: Shot; cut: boolean; newScene?: boolean } | null {
  const prev = previousShotInNode(shot, graph.shots);
  if (!prev) return null;
  if ((shot.transition ?? "continue") === "continue") return { shot: prev, cut: false };
  // Corte en la misma escena, u otra escena en el MISMO lugar (el estado del lugar sigue).
  const after = previousForStateAfterCut(shot, graph);
  return after ? { shot: after.prev, cut: true, newScene: after.newScene } : null;
}

/** URL de relleno del fotograma de partida que aún no existe (no se envía nunca: solo para compilar el QA). */
const PLANNED_FRAME_URL = "https://planned.invalid/start-frame.jpg";

/** Compila el clip como lo haría el envío (sin red): prompt + blockers/warnings del compilador. */
export function compileForQA(graph: SeriesGraph, shot: Shot, lines: DialogueLine[] = linesOf(graph, shot)) {
  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
  const effective = resolveEffectiveProduction(shot, graph.series);
  const entry = findR2VEntryByNativeModel({ provider: effective.provider, model: effective.model });
  if (!node || !entry || entry.transport === "legacy") {
    return { prompt: buildShotActionText(shot), blockers: [] as string[], warnings: [] as string[] };
  }
  const prev = prevOf(graph, shot);
  const firstLast = shot.generation_mode === "first_last";
  // «Fotograma primero»: al planificar aún no hay viñeta ni último fotograma del anterior, pero el clip se
  // enviará con ellos (como @Image1 y prompt corto). El revisor ve ESE prompt: se simulan con una URL vacía.
  const sbOn = storyboardActive(graph.series.production_settings) && !firstLast;
  const caseA = continuityCase(shot, previousShot(shot, graph.shots)) === "A";
  const qaShot: Shot =
    sbOn && !caseA && !(shot.keyframe?.url && shot.keyframe.approved_at)
      ? { ...shot, keyframe: { ...(shot.keyframe ?? { prompt: "" }), url: PLANNED_FRAME_URL, source: "scene_master", approved_at: "planned" } }
      : shot;
  const compiled = compileShot({
    graph,
    node,
    shot: qaShot,
    lines,
    modelId: entry.id,
    previousShotLastFrameUrl: prev?.last_frame_url ?? (sbOn && caseA ? PLANNED_FRAME_URL : null),
    firstLast,
    startState: firstLast ? null : startStateFor(shot, graph),
    // El revisor ve el mismo prompt que se enviará (con la referencia del fotograma anterior, si va).
    cutFrame: firstLast ? null : (() => {
      const c = cutContinuityFrame(shot, graph);
      return c ? { url: c.url, observed: shot.continuity_check?.frame_url === c.url ? shot.continuity_check.observed_state : null } : null;
    })(),
  });
  const blockers = [...compiled.blockers];
  if (firstLast) {
    const start = shot.start_frame_url || prev?.last_frame_url || null;
    const missing = [!start ? "fotograma inicial" : null, !shot.end_frame_url ? "fotograma final" : null].filter(Boolean);
    if (missing.length) blockers.push(`Start & end frame: falta ${missing.join(" y ")}.`);
  }
  return { prompt: compiled.prompt, blockers, warnings: compiled.warnings };
}

/** Firma de lo que revisa el revisor: si cambia algo de esto, la revisión guardada ya no vale. */
export function reviewHash(prompt: string, lines: DialogueLine[], prev: Pick<Shot, "last_frame_context"> | null): string {
  return createHash("sha1")
    .update(JSON.stringify([prompt, lines.map((l) => [l.character_id ?? null, l.kind, l.text]), prev?.last_frame_context ?? null]))
    .digest("hex")
    .slice(0, 16);
}

const FALLBACK_RULES =
  "Revisa el prompt de un clip de vídeo antes de generarlo. IMPORTANTE: con narration_mode 'montage' o null (por defecto), " +
  "la narración NO va en el clip (va en el montaje del episodio): el prompt no tendrá VOICE-OVER ni voces de narrador, " +
  "es lo esperado y NO es un error. Busca contradicciones entre secciones sobre lo que se ve, " +
  "hora del día y luz contradictorias, un END STATE al que no se llega, roturas de continuidad con el clip anterior, " +
  "personajes que actúan sin estar en la escena, rasgos de identidad que cambian, habla imposible, música o texto en " +
  "pantalla, y ambigüedades. blocker = el clip saldrá mal; warning = riesgo. Si no hay nada, lista vacía.";

const OUTPUT_FORMAT = `
Responde SOLO con un objeto JSON, sin texto alrededor:
{"findings":[{"severity":"blocker"|"warning","where":"SCENE"|"TIMELINE <a>-<b> s"|"END STATE"|"DIALOGUE"|"CAMERA"|"STYLE"|"CONTINUITY"|"SOUND"|"REFERENCES","message":"qué está mal, citando las palabras en conflicto","fix":"qué campo cambiar y con qué texto"}]}
Mensajes y arreglos en español. No repitas el mismo problema en dos hallazgos. Si el clip está bien: {"findings":[]}.`;

function parseFindings(text: string): QAFinding[] | null {
  const obj = parseJsonObject(text);
  if (!obj || !Array.isArray(obj.findings)) return null;
  const out: QAFinding[] = [];
  for (const f of obj.findings as Array<Record<string, unknown>>) {
    const message = typeof f?.message === "string" ? f.message.trim() : "";
    if (!message) continue;
    out.push({
      severity: f.severity === "blocker" ? "blocker" : "warning",
      message,
      where: typeof f.where === "string" ? f.where.trim() : null,
      fix: typeof f.fix === "string" && f.fix.trim() ? f.fix.trim() : null,
      source: "review",
    });
  }
  return out;
}

/** Revisión de coherencia con el modelo de texto. null si está desactivada, no hay LLM o falló. */
export async function reviewScene(opts: { graph: SeriesGraph; shot: Shot; lines: DialogueLine[]; prompt: string }): Promise<SceneReview | null> {
  if ((process.env.DEDALO_SCENE_QA ?? "").toLowerCase() === "off") return null;
  if (!["bedrock", "anthropic"].includes((process.env.DEDALO_LLM || "demo").toLowerCase())) return null;
  const { graph, shot, lines, prompt } = opts;
  const prevR = prevForReview(graph, shot);
  const prev = prevR?.shot ?? null;
  let rules = FALLBACK_RULES;
  try {
    rules = await readSkillReference(skillIdForSeries(graph.series), "references/15-qa-escena.md");
  } catch {
    // Sin la referencia del skill se revisa con las reglas mínimas.
  }
  const name = (id: string | null | undefined) => graph.characters.find((c) => c.id === id)?.name;
  const narrationMode = graph.series.production_settings?.narration_mode;
  const narrationInMontage = narrationMode === "montage" || !narrationMode;
  const context = [
    `Clip de ${shot.duration_seconds} s, transición "${shot.transition ?? "continue"}".`,
    narrationInMontage
      ? `Narración: narration_mode="${narrationMode ?? "montage"}" (por defecto) → la narración NO va en el clip, va en el montaje del episodio. El prompt del clip no tendrá VOICE-OVER ni voces de narrador: es lo esperado y NO es un error.`
      : `Narración: narration_mode="clip" → la narración va dentro del clip como VOICE-OVER.`,
    prevR && !prevR.cut
      ? `Clip anterior · así termina: ${prev?.last_frame_context?.trim() || "(no escrito)"}`
      : prevR
        ? `${prevR.newScene ? "Clip anterior en el MISMO lugar (cierra la escena anterior; este clip abre otra escena)" : "Clip anterior de la MISMA escena (este clip empieza con un corte de cámara)"} · así termina: ${prev?.last_frame_context?.trim() || "(no escrito)"}\n` +
          `El corte cambia el encuadre y la posición de la cámara, NO el estado: vestuario y cómo se lleva (gafas puestas, subidas o ` +
          `colgando, casco, máscara, capucha), heridas, suciedad, sudor, objetos en la mano y qué objetos hay, y el ESTADO DEL LUGAR ` +
          `(cráteres, grietas, destrozos, cosas rotas, caídas o movidas, fuego, humo, charcos). Si el prompt de este clip los describe ` +
          `distintos sin que la acción de ESTE clip lo cambie a la vista, es un BLOCKER de continuidad. Sobre todo lo NUEVO: si este clip ` +
          `da por hecho algo que el anterior no muestra al terminar (un cráter, un muro roto, una herida), nadie lo ha visto pasar. ` +
          `El arreglo va en el clip ANTERIOR: que su timeline lo cree a la vista y su END STATE lo muestre; o, si no, que este clip lo ` +
          `cree en su timeline.` +
          (prevR.newScene
            ? ` Solo no aplica si el guion deja claro que ha pasado tiempo (otra hora del día, «días después»).`
            : ` Dentro de la misma escena tampoco cambia QUIÉN ESTÁ A QUÉ LADO (regla de los 180°): si dos personajes salen en ` +
              `los dos clips, su orden de izquierda a derecha es el mismo. Si este clip los pone al revés que el «así termina» ` +
              `del anterior sin que la cámara pase al otro lado ni nadie cruce a la vista, es un BLOCKER. Si el «así termina» ` +
              `del anterior no dice el lado de cada uno («a su lado», «juntos en el centro-izquierda») y este clip sí lo fija, ` +
              `es un WARNING: el modelo de vídeo pudo ponerlos en cualquier orden; que el END STATE del anterior diga quién ` +
              `está a la izquierda de quién. Y CORTE EN MOVIMIENTO: este clip empieza donde y como terminó el anterior, con ` +
              `cada uno en el mismo sitio del decorado (junto al banco, contra la estantería, en la puerta) y con la misma ` +
              `energía. Si lo pone en otro sitio sin que se vea cómo llega, es un BLOCKER. Si su primer tramo arranca con una ` +
              `acción brusca (empujón, golpe, caída, carrera, grito) que el «así termina» del anterior no prepara (acaba quieto ` +
              `o en calma), es un WARNING de salto brusco: o el anterior termina empezándola, o este clip la muestra entera ` +
              `desde la posición en que quedó todo, con el primer tramo de al menos 2 s.`)
        : "Es el primer clip de la escena (o el primero tras un cambio de escena y de lugar): no hereda estado.",
    lines.length
      ? `Frases del clip, en orden:\n${lines.map((l) => `- ${name(l.character_id) ?? l.speaker ?? "Narrador"}${l.kind === "narration" ? " (voz en off)" : ""}: «${l.text}»`).join("\n")}`
      : "El clip no tiene frases.",
    `PROMPT QUE SE ENVIARÁ AL MODELO DE VÍDEO (revísalo entero):\n"""\n${prompt}\n"""`,
  ].join("\n\n");
  try {
    const out = await runOneShot({
      system: `${rules}\n\n---\nEres el revisor de coherencia descrito arriba. ${OUTPUT_FORMAT}`,
      content: [{ type: "text", text: context }],
      maxTokens: 6000,
      effort: "medium",
    });
    if (!out) return null;
    const findings = parseFindings(out.text);
    if (!findings) {
      console.warn(`[qa] respuesta sin findings (stop=${out.stopReason}): ${out.text.slice(0, 600)}`);
      return null;
    }
    return {
      hash: reviewHash(prompt, lines, prev),
      findings,
      model: out.model,
      cost_usd: Number(out.costUsd.toFixed(4)),
      checked_at: new Date().toISOString(),
    };
  } catch (e) {
    console.warn(`[qa] no se pudo revisar el plano ${shot.id}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * Añade a cada clip del QA los fallos de continuidad de escena (`continuityGateFindings`: estado, cámara, vista,
 * cadena) como comprobaciones fijas. Lo usan el repaso interno de `plan_shots`, `review_shots` y la generación,
 * para que los tres digan lo mismo. `graph` debe llevar ya los planos tal como se van a usar.
 */
export function withContinuityGate(qa: ShotQA[], graph: Pick<SeriesGraph, "shots" | "nodes">): ShotQA[] {
  const byNode = new Map<string, Shot[]>();
  for (const r of qa) {
    const shot = graph.shots.find((s) => s.id === r.shot_id);
    if (shot && !byNode.has(shot.node_id)) byNode.set(shot.node_id, graph.shots.filter((s) => s.node_id === shot.node_id));
  }
  for (const [nodeId, shots] of byNode) {
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) continue;
    for (const f of continuityGateFindings(shots, node)) {
      const r = qa.find((x) => x.order === f.order && shots.some((s) => s.id === x.shot_id));
      if (!r) continue;
      const finding: QAFinding = { severity: f.severity, where: "CONTINUITY", message: f.message, fix: null, source: "compiler" };
      const list = f.severity === "blocker" ? r.blockers : r.warnings;
      if (!list.some((x) => x.message === f.message)) list.push(finding);
    }
  }
  return qa;
}

/** «Tramo 0-4 s: …» del compilador → where «TIMELINE 0-4 s». */
function compilerFinding(severity: QAFinding["severity"], msg: string): QAFinding {
  const m = msg.match(/^Tramo ([\d.]+)-([\d.]+) s: /);
  return { severity, source: "compiler", message: m ? msg.slice(m[0].length) : msg, where: m ? `TIMELINE ${m[1]}-${m[2]} s` : null, fix: null };
}

/**
 * QA completo de un clip. `review`: "run" = revisa con el modelo si la guardada no vale (y la guarda);
 * "saved" = solo usa la guardada si sigue vigente (sin llamar a nadie); `force` repite aunque valga.
 */
export async function qaShot(opts: {
  graph: SeriesGraph;
  shot: Shot;
  review: "run" | "saved";
  force?: boolean;
  updateShot?: (id: string, patch: Partial<Shot>) => Promise<unknown>;
}): Promise<ShotQA> {
  const { graph, shot } = opts;
  const lines = linesOf(graph, shot);
  const compiled = compileForQA(graph, shot, lines);
  const hash = reviewHash(compiled.prompt, lines, prevForReview(graph, shot)?.shot ?? null);
  const saved = shot.scene_review ?? null;
  let review: SceneReview | null = saved && saved.hash === hash && !opts.force ? saved : null;
  let status: ShotQA["review_status"] = review ? (review.ignored ? "ignored" : "ok") : saved ? "stale" : "skipped";
  if (!review && opts.review === "run") {
    review = await reviewScene({ graph, shot, lines, prompt: compiled.prompt });
    if (review) {
      await opts.updateShot?.(shot.id, { scene_review: review });
      shot.scene_review = review;
      status = "ok";
    } else status = "unavailable";
  }

  const blockers = compiled.blockers.map((b) => compilerFinding("blocker", b));
  const warnings = compiled.warnings.map((w) => compilerFinding("warning", w));
  for (const f of review?.findings ?? []) {
    if (f.severity === "blocker" && !review?.ignored) blockers.push(f);
    else warnings.push(f.severity === "blocker" ? { ...f, severity: "warning", message: `(ignorado por el usuario) ${f.message}` } : f);
  }
  return { shot_id: shot.id, order: shot.order_index, blockers, warnings, review_status: status, review, prompt: compiled.prompt };
}

/**
 * QA de varios clips, como mucho `concurrency` revisiones a la vez (12 por defecto: un episodio entero de
 * una vez; con 4 la QA de 12-14 clips tardaba ~55 s en tandas, 20-12-2026).
 */
export async function qaShots(opts: {
  graph: SeriesGraph;
  shots: Shot[];
  review: "run" | "saved";
  force?: boolean;
  updateShot?: (id: string, patch: Partial<Shot>) => Promise<unknown>;
  concurrency?: number;
}): Promise<ShotQA[]> {
  const out: ShotQA[] = new Array(opts.shots.length);
  let next = 0;
  const worker = async () => {
    while (next < opts.shots.length) {
      const k = next++;
      out[k] = await qaShot({ graph: opts.graph, shot: opts.shots[k], review: opts.review, force: opts.force, updateShot: opts.updateShot });
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 12, opts.shots.length) }, worker));
  return out;
}

const STATUS_NOTE: Record<ShotQA["review_status"], string> = {
  ok: "",
  ignored: " (bloqueos del revisor ignorados por el usuario)",
  stale: " (revisión de coherencia desfasada: el clip cambió)",
  unavailable: " (no se pudo hacer la revisión de coherencia: solo comprobaciones fijas)",
  skipped: " (sin revisión de coherencia)",
};

function findingLine(f: QAFinding): string {
  const where = f.where ? `[${f.where}] ` : "";
  const fix = f.fix ? ` → Arreglo: ${f.fix}` : "";
  const tag = f.source === "compiler" ? " (comprobación fija)" : "";
  return `   - ${where}${f.message}${fix}${tag}`;
}

/** Informe para el Director: por clip, blockers y warnings con dónde y cómo arreglarlos. */
export function qaReportText(results: ShotQA[], nodeCode: string): string {
  const withIssues = results.filter((r) => r.blockers.length || r.warnings.length);
  const nBlock = results.reduce((a, r) => a + r.blockers.length, 0);
  const nWarn = results.reduce((a, r) => a + r.warnings.length, 0);
  const head = `QA de ${results.length} clip(s) de ${nodeCode}: ${nBlock} bloqueo(s), ${nWarn} aviso(s).`;
  if (!withIssues.length) {
    const notes = [...new Set(results.map((r) => STATUS_NOTE[r.review_status]).filter(Boolean))];
    return `${head} Todo correcto.${notes.length ? notes.join("") : ""}`;
  }
  const body = withIssues.map((r) => {
    const parts = [`• Clip #${r.order + 1}${STATUS_NOTE[r.review_status]}`];
    if (r.blockers.length) parts.push("  BLOQUEOS:", ...r.blockers.map(findingLine));
    if (r.warnings.length) parts.push("  AVISOS:", ...r.warnings.map(findingLine));
    return parts.join("\n");
  });
  return [head, ...body].join("\n");
}

/** Para la vista previa del editor: la revisión guardada y si sigue valiendo para el prompt actual. */
export function savedReviewFor(graph: SeriesGraph, shot: Shot, prompt: string): { review: SceneReview; stale: boolean } | null {
  const saved = shot.scene_review;
  if (!saved) return null;
  return { review: saved, stale: saved.hash !== reviewHash(prompt, linesOf(graph, shot), prevOf(graph, shot)) };
}
