/**
 * Repaso interno de la planificación (decisión del 21-12-2026: «es el Director el que planifica y crea los
 * planos, debería tener máximo cuidado para no tener errores ni warnings en la planificación»).
 *
 * Una sola pasada de escritura de 12-14 clips nunca sale limpia: el revisor de coherencia siempre encuentra
 * algo (E2 de «Los Siete Reinos»: 23 hallazgos → 12 → 6 en tres rondas). Antes, esas rondas las hacía el
 * Director releyendo la serie entera (~300 KB) en cada una. Ahora `plan_shots` hace el segundo repaso por
 * dentro, como un director que relee lo que ha escrito: revisa (QA de la escena), corrige CADA clip con
 * hallazgos en paralelo, con un contexto pequeño (sus campos, el prompt compilado, los hallazgos y los
 * clips vecinos), y vuelve a revisar solo los que cambian. El Director recibe los planos ya limpios.
 *
 * El corrector solo toca el contenido del clip (descripción, tramos, «así termina», cámara, sonido, el
 * texto de las frases y su estado: cámara, vista, posiciones). Nunca la duración, los personajes nuevos ni
 * los ajustes de producción: lo que no se arregla en el clip (una hoja que falta, una voz, el estilo de la
 * serie, el decorado de la escena) queda para el Director.
 *
 * 26-12-2026 («cada vez que reviso salen cosas nuevas»): hasta 4 rondas; el corrector lee los MISMOS criterios
 * que el revisor (references/15-qa-escena.md), sabe qué frases añade el compilador por su cuenta, hace el
 * arreglo mínimo y recibe lo que ya corrigió en rondas anteriores para no deshacerlo.
 */
import type { CharacterState, DialogueLine, QAFinding, SeriesGraph, Shot, ShotBeat, ShotState } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { parseJsonObject } from "@/lib/continuity-check";
import { qaShots, withContinuityGate, type ShotQA } from "@/lib/scene-qa";
import { sceneSetupFor } from "@/lib/storyboard/state";
import { readSkillReference, skillIdForSeries } from "@/lib/skills/loader";

const MAX_ROUNDS = Math.max(0, Number(process.env.DEDALO_PLAN_AUTOFIX_ROUNDS ?? 4));

/** Hallazgos de las comprobaciones fijas que no se arreglan tocando el clip (los resuelve el Director). */
const NOT_CONTENT = /(hoja|ficha|voz|voces|fotograma|referencia de audio|estilo visual guardado|lip-sync pero no tiene|modelo|transformación de vestuario|no tiene decorado|no tiene cámaras situadas|no es de la escena)/i;

export function fixableFindings(qa: ShotQA): QAFinding[] {
  return [...qa.blockers, ...qa.warnings].filter((f) => f.source === "review" || !NOT_CONTENT.test(f.message));
}

type ShotPatch = Partial<Pick<Shot, "description" | "timeline" | "last_frame_context" | "camera_motion" | "sound" | "character_ids" | "state">>;

export interface AutoFixDeps {
  loadGraph: () => Promise<SeriesGraph | null>;
  updateShot: (id: string, patch: Partial<Shot>) => Promise<unknown>;
  updateLine: (id: string, patch: Partial<DialogueLine>) => Promise<unknown>;
}

export interface AutoFixResult {
  qa: ShotQA[];
  /** Hallazgos corregidos por clip (posición 0-based → nº de hallazgos que tenía al corregirlo). */
  fixed: { order: number; findings: number; note: string }[];
  rounds: number;
  costUsd: number;
}

const FIX_RULES = `Eres el planificador de un clip de una micro-serie vertical y estás repasando tu propio trabajo antes de
entregarlo. Un revisor ha leído el prompt que verá el modelo de vídeo y ha encontrado hallazgos. Corrige el clip
para que no quede NINGUNO y para que el repaso no cree otros nuevos.

Cómo se monta el prompt a partir de los campos (los editas tú; el resto lo pone el compilador):
- SCENE = description (quién está dónde respecto a los muebles, qué hace, la luz; el sitio solo por su @alias, sin describir la
  habitación). El encuadre de partida (tamaño y ángulo) NO va aquí: lo fija framing y el compilador lo pone en CAMERA; no lo tocas.
- TIMELINE = timeline (tramos en segundos; el diálogo NO va en los tramos, va en lines).
- END STATE = last_frame_context (el último fotograma: encuadre final, quién está dónde y cómo).
- CAMERA = encuadre de partida («Opening framing», de framing) + camera_motion (solo el movimiento: cómo se mueve, a qué ritmo, cuándo para; su final es el mismo
  encuadre del END STATE).
- SOUND = sound (efectos y ambiente, nunca música ni voces).
- DIALOGUE = lines (el compilador coloca cada frase en el tramo en que se dice que esa persona habla).
- START STATE, CAMERA (dónde está la cámara) y parte de CONSTRAINTS = state (si el clip lo tiene): la cámara de
  la escena y qué queda delante, en medio y al fondo (view), cada personaje con su vestuario, accesorios,
  manos y posición RESPECTO A LOS MUEBLES, los objetos, los cambios permitidos (allowed_changes) y cómo acaba
  (end). Un hallazgo de cámara, de lado o de qué queda delante se arregla aquí, y el texto dice lo mismo.

Si el prompt empieza por «START FRAME:» la serie rueda con FOTOGRAMA PRIMERO: @Image1 es la imagen de partida
del clip (su viñeta aprobada o el último fotograma del anterior) y ya fija la habitación, quién está dónde, el
vestuario y la luz. El prompt es corto: REFERENCES, KEEP (de state: accesorios y manos con objeto), CAMERA =
encuadre de partida + camera_motion, ACTION = timeline, DIALOGUE = lines, SOUND = sound y RULES (con state.forbidden_changes). La
description no entra en el vídeo: sirve para dibujar la viñeta. Ahí, camera_motion dice solo qué hace la
cámara y cuándo para (≤ 30 palabras) y cada tramo solo la acción que cambia (≤ 30 palabras), sin repetir
dónde está cada cosa.

Frases que pone el COMPILADOR por su cuenta (no las editas; nunca son el arreglo): las de REFERENCES, la
distribución fija del decorado y «The set contains only…», «Always true in this clip: …» (vestuario,
accesorios, mobiliario, luz), la toma única, sin texto en pantalla, mantener caras y ropa, sin música. Ya
dejan como excepción lo que la acción hace a la vista: si un hallazgo dice que una de ellas choca con la
acción, el arreglo es que la acción y los cambios permitidos (state.allowed_changes) digan exactamente qué
cambia, dónde y cuándo; nunca quitar la acción.

Reglas:
1. Resuelve cada hallazgo de contenido aplicando su arreglo, o uno mejor que quite la causa de raíz. Los que no
   se arreglan en el clip (falta una hoja, una voz, el estilo de la serie), ignóralos.
2. Una cosa, un sitio: no describas lo mismo en dos campos con palabras distintas (el encuadre final va en
   last_frame_context y camera_motion termina en él; la luz va en description).
3. Mantén la historia: quién sale, qué pasa, el orden de la acción y las frases. Solo acorta una frase si un
   hallazgo dice que no cabe y no puedes alargar su tramo; nunca cambies quién la dice.
4. Mantén los @alias tal cual (no inventes ninguno nuevo). En los textos, los personajes con ficha van con su
   @alias.
5. timeline: 1 o 2 tramos (como mucho 2 en un clip de hasta 6 s, de al menos 1,5 s cada uno) de 0 a la duración del clip, sin huecos ni solapes, con "from" y "to" en segundos. El
   tramo en que alguien habla lo dice con un verbo de habla («dice», «pronuncia», «lee», «grita»…), dura lo
   que la frase (~2,5 palabras/s más 0,2 s) y dice «moviendo los labios». Los tramos de silencio no hablan.
6. Si el clip continúa del anterior, su arranque debe seguir siendo el «así termina» del anterior. Si el
   siguiente clip continúa de este, tu «así termina» le entrega a cada personaje en el mismo sitio y postura.
7. Antes de responder, relee el clip entero: encuadre que contiene todo lo que pasa al inicio y al final,
   cámara coherente con la descripción, todo lo que nombran tramos y sonido está en la escena, direcciones
   (hacia dónde se mueve cada uno respecto al cuadro), luz con dirección, sin dos versiones de lo mismo.
8. ARREGLO MÍNIMO. Cambia las menos palabras posibles. No añadas detalles que nadie ha pedido: cada detalle
   nuevo es algo más que el revisor comprobará y que puede contradecir otra sección. Sustituye, no amontones.
9. No deshagas lo ya corregido: si se te dan hallazgos de rondas anteriores, tu cambio no puede volver a
   causarlos.
10. Disposición: el decorado de la escena (distribución y cámaras) manda. La posición de cada personaje se
   dice respecto a los muebles, nunca respecto al cuadro, y la vista (state.view) es lo que se ve desde la
   cámara del plano. La descripción y el «así termina» usan el mismo lado y la misma profundidad que la vista.
11. state: si lo cambias, devuélvelo ENTERO (mismo formato que el actual), con los mismos personajes y sin
   @alias nuevos.

Responde SOLO con un objeto JSON, sin texto alrededor. Incluye solo los campos que cambias:
{"changes":{"description":"…","timeline":[{"from":0,"to":3,"action":"…"}],"last_frame_context":"…","camera_motion":"…","sound":"…","lines":[{"index":0,"text":"…"}],"state":{…}},"note":"qué has cambiado, en una frase"}`;

/** Criterios del revisor (los mismos que lee el planificador), para que el corrector arregle contra ellos. */
async function reviewerRules(graph: SeriesGraph): Promise<string> {
  try {
    return await readSkillReference(skillIdForSeries(graph.series), "references/15-qa-escena.md");
  } catch {
    return "";
  }
}

const strList = (x: unknown): string[] | null => (Array.isArray(x) && x.every((v) => typeof v === "string") ? (x as string[]).map((v) => v.trim()).filter(Boolean) : null);
const str = (x: unknown): string | null => (typeof x === "string" ? x.trim() : null);

/**
 * Valida el estado que propone el corrector contra el actual: mismos personajes (por @alias), campos con su
 * tipo y sin @alias nuevos. null si no sirve (se queda el original).
 */
export function cleanState(raw: unknown, old: ShotState, allowedAliases: Set<string>): ShotState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const key = (ref: string) => ref.trim().toLowerCase().replace(/^@/, "");
  const okText = (t: string) => [...aliasesIn(t)].every((a) => allowedAliases.has(a));
  if (!Array.isArray(r.characters)) return null;
  const characters: CharacterState[] = [];
  for (const c of r.characters as Record<string, unknown>[]) {
    const ref = str(c?.ref);
    const was = ref ? old.characters.find((x) => key(x.ref) === key(ref)) : null;
    if (!ref || !was) return null;
    const hands = (c.hands ?? {}) as Record<string, unknown>;
    const ch: CharacterState = {
      ref: was.ref,
      look: str(c.look) || was.look,
      accessories: strList(c.accessories) ?? was.accessories,
      injuries: strList(c.injuries) ?? was.injuries,
      hands: { left: str(hands.left) || was.hands.left, right: str(hands.right) || was.hands.right },
      position: str(c.position) || was.position,
      emotion: c.emotion === null ? null : str(c.emotion) ?? was.emotion ?? null,
    };
    if (![ch.position, ...ch.accessories, ch.hands.left, ch.hands.right].every(okText)) return null;
    characters.push(ch);
  }
  if (characters.length !== old.characters.length) return null;
  const props = Array.isArray(r.props)
    ? (r.props as Record<string, unknown>[]).map((p) => ({ ref: str(p?.ref) ?? "", state: str(p?.state) ?? "" })).filter((p) => p.ref && p.state)
    : old.props;
  const environment = Array.isArray(r.environment)
    ? (r.environment as Record<string, unknown>[]).map((e) => ({ item: str(e?.item) ?? "", state: str(e?.state) ?? "" })).filter((e) => e.item && e.state)
    : old.environment;
  let view = old.view ?? null;
  if (r.view === null) view = null;
  else if (r.view && typeof r.view === "object") {
    const v = r.view as Record<string, unknown>;
    const ltr = strList(v.left_to_right);
    const fg = str(v.foreground);
    const bg = str(v.background);
    const cam = str(v.camera) || old.view?.camera || "";
    if (!cam || !fg || !bg || !ltr) return null;
    view = { camera: cam, foreground: fg, midground: v.midground === null ? null : str(v.midground) ?? old.view?.midground ?? null, background: bg, left_to_right: ltr };
    if (![view.foreground, view.midground ?? "", view.background, ...view.left_to_right].every(okText)) return null;
  }
  const allowed = strList(r.allowed_changes) ?? old.allowed_changes;
  const forbidden = strList(r.forbidden_changes) ?? old.forbidden_changes;
  if (![...allowed, ...forbidden].every(okText)) return null;
  const end = r.end === undefined ? old.end ?? null : r.end && typeof r.end === "object" ? (r.end as ShotState["end"]) : null;
  if (end && !okText(JSON.stringify(end))) return null;
  return { characters, props, environment, view, allowed_changes: allowed, forbidden_changes: forbidden, end };
}

const ALIAS_RE = /@([a-z][a-z0-9_]*)/gi;
const aliasesIn = (...texts: (string | null | undefined)[]) =>
  new Set(texts.flatMap((t) => [...(t ?? "").matchAll(ALIAS_RE)].map((m) => m[1].toLowerCase())));

function linesOfShot(graph: SeriesGraph, shot: Shot): DialogueLine[] {
  return graph.lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
}

function shotFields(graph: SeriesGraph, shot: Shot) {
  const who = (id: string | null | undefined) => graph.characters.find((c) => c.id === id)?.name ?? null;
  return {
    duration_seconds: shot.duration_seconds,
    transition: shot.transition ?? "cut",
    description: shot.description ?? "",
    timeline: shot.timeline ?? [],
    last_frame_context: shot.last_frame_context ?? "",
    camera_motion: shot.camera_motion ?? "",
    sound: shot.sound ?? "",
    lines: linesOfShot(graph, shot).map((l, index) => ({ index, speaker: who(l.character_id) ?? l.speaker ?? "Narrador", kind: l.kind, text: l.text })),
  };
}

/** Valida y limpia los tramos que propone el corrector; null si no sirven (se queda el original). */
export function cleanTimeline(raw: unknown, duration: number): ShotBeat[] | null {
  if (!Array.isArray(raw)) return null;
  const beats = raw
    .map((b) => ({ from: Number((b as ShotBeat)?.from), to: Number((b as ShotBeat)?.to), action: String((b as ShotBeat)?.action ?? "").trim() }))
    .filter((b) => Number.isFinite(b.from) && Number.isFinite(b.to) && b.action && b.to > b.from)
    .sort((a, b) => a.from - b.from);
  if (beats.length < 1 || beats[0].from > 0.25 || Math.abs(beats[beats.length - 1].to - duration) > 0.25) return null;
  for (let k = 1; k < beats.length; k++) if (beats[k].from < beats[k - 1].to - 0.05) return null;
  return beats.map((b) => ({ ...b, from: Math.max(0, b.from), to: Math.min(duration, b.to) }));
}

/** Corrige un clip con sus hallazgos. Devuelve lo aplicado (o null si no cambió nada). */
async function fixOneShot(
  graph: SeriesGraph,
  qa: ShotQA,
  deps: AutoFixDeps,
  opts: { rules?: string; history?: string[] } = {},
): Promise<{ note: string; costUsd: number } | null> {
  const shot = graph.shots.find((s) => s.id === qa.shot_id);
  if (!shot) return null;
  const findings = fixableFindings(qa);
  if (!findings.length) return null;
  const siblings = graph.shots.filter((s) => s.node_id === shot.node_id).sort((a, b) => a.order_index - b.order_index);
  const idx = siblings.findIndex((s) => s.id === shot.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
  const aliasNames = [...graph.characters, ...graph.locations, ...graph.props]
    .filter((e) => e.alias && aliasesIn(shot.description, shot.last_frame_context, ...(shot.timeline ?? []).map((b) => b.action)).has(e.alias.toLowerCase()))
    .map((e) => `@${e.alias} = ${e.name}`);

  const node = graph.nodes.find((n) => n.id === shot.node_id) ?? null;
  const setup = sceneSetupFor(node, shot.scene_id);
  const context = [
    `CLIP ${qa.order + 1} — campos actuales (JSON):\n${JSON.stringify({ ...shotFields(graph, shot), ...(shot.state ? { state: shot.state } : {}) }, null, 2)}`,
    aliasNames.length ? `@alias de este clip: ${aliasNames.join("; ")}.` : "",
    setup?.layout?.trim()
      ? `DECORADO DE LA ESCENA ${setup.scene_id} (manda; no lo editas):\n- Distribución: ${setup.layout}\n` +
        (setup.cameras?.length ? `- Cámaras: ${setup.cameras.map((c) => `${c.id} = ${c.position}`).join("; ")}\n` : "") +
        (setup.lighting?.trim() ? `- Luz: ${setup.lighting}` : "")
      : "",
    opts.history?.length ? `YA CORREGIDO EN RONDAS ANTERIORES (no lo vuelvas a causar):\n${opts.history.map((h) => `- ${h}`).join("\n")}` : "",
    prev
      ? `Clip anterior (${(shot.transition ?? "cut") === "continue" ? "este clip CONTINÚA de él" : "este clip empieza con un corte"}) · así termina: ${prev.last_frame_context?.trim() || "(no escrito)"}`
      : "Es el primer clip del episodio.",
    next && (next.transition ?? "cut") === "continue"
      ? `Clip siguiente (CONTINÚA de este): ${next.description ?? ""}\nSu primer tramo: ${next.timeline?.[0]?.action ?? "(sin tramos)"}`
      : "",
    `HALLAZGOS DEL REVISOR:\n${findings.map((f, i) => `${i + 1}. [${f.where ?? "—"}] ${f.message}${f.fix ? `\n   Arreglo propuesto: ${f.fix}` : ""}`).join("\n")}`,
    `PROMPT COMPILADO QUE VE EL MODELO DE VÍDEO (para entender los hallazgos; tú editas los campos, no esto):\n"""\n${qa.prompt}\n"""`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let out: Awaited<ReturnType<typeof runOneShot>> = null;
  try {
    const system = opts.rules?.trim() ? `${FIX_RULES}\n\n---\nCRITERIOS DEL REVISOR (los mismos con los que se revisará tu arreglo):\n\n${opts.rules}` : FIX_RULES;
    out = await runOneShot({ system, content: [{ type: "text", text: context }], maxTokens: 12000, effort: "high" });
  } catch (e) {
    console.warn(`[autofix] no se pudo corregir el clip ${qa.order + 1}: ${(e as Error).message}`);
    return null;
  }
  if (!out) return null;
  const obj = parseJsonObject(out.text);
  const changes = (obj?.changes ?? null) as Record<string, unknown> | null;
  if (!changes) {
    console.warn(`[autofix] clip ${qa.order + 1}: respuesta sin cambios (stop=${out.stopReason}): ${out.text.slice(0, 300)}`);
    return null;
  }

  // Ningún @alias nuevo: el corrector no decide quién sale (adjuntaría fichas que el plano no tiene).
  const allowed = aliasesIn(shot.description, shot.last_frame_context, ...(shot.timeline ?? []).map((b) => b.action));
  const okAliases = (text: string) => [...aliasesIn(text)].every((a) => allowed.has(a));
  const patch: ShotPatch = {};
  const field = (k: string) => (typeof changes[k] === "string" ? (changes[k] as string).trim() : null);
  const desc = field("description");
  if (desc && desc !== shot.description && okAliases(desc)) patch.description = desc;
  const lfc = field("last_frame_context");
  if (lfc && lfc !== shot.last_frame_context && okAliases(lfc)) patch.last_frame_context = lfc;
  const cam = field("camera_motion");
  if (cam && cam !== shot.camera_motion) patch.camera_motion = cam;
  const snd = field("sound");
  if (snd !== null && snd !== (shot.sound ?? "")) patch.sound = snd || null;
  if (changes.timeline !== undefined) {
    const tl = cleanTimeline(changes.timeline, shot.duration_seconds);
    if (tl && tl.every((b) => okAliases(b.action))) patch.timeline = tl;
  }
  if (changes.state !== undefined && shot.state) {
    const stateAliases = new Set([...allowed, ...shot.state.characters.map((c) => c.ref.toLowerCase().replace(/^@/, "")), ...shot.state.props.map((p) => p.ref.toLowerCase().replace(/^@/, ""))]);
    const st = cleanState(changes.state, shot.state, stateAliases);
    if (st && JSON.stringify(st) !== JSON.stringify(shot.state)) patch.state = st;
  }
  // Un personaje que deja de nombrarse en descripción y tramos sale del plano (si no, el compilador
  // avisa de que está en el plano sin nombrarse).
  if (patch.description || patch.timeline) {
    const named = aliasesIn(patch.description ?? shot.description, ...(patch.timeline ?? shot.timeline ?? []).map((b) => b.action));
    const keep = (shot.character_ids ?? []).filter((id) => {
      const c = graph.characters.find((x) => x.id === id);
      return !c?.alias || c.kind === "narrator" || named.has(c.alias.toLowerCase());
    });
    if (keep.length !== (shot.character_ids ?? []).length) patch.character_ids = keep.length ? keep : null;
  }

  const lines = linesOfShot(graph, shot);
  const lineEdits = Array.isArray(changes.lines) ? (changes.lines as { index?: unknown; text?: unknown }[]) : [];
  let linesChanged = 0;
  for (const e of lineEdits) {
    const i = Number(e?.index);
    const text = typeof e?.text === "string" ? e.text.trim() : "";
    const line = Number.isInteger(i) ? lines[i] : undefined;
    if (line && text && text !== line.text) {
      await deps.updateLine(line.id, { text });
      linesChanged++;
    }
  }
  if (!Object.keys(patch).length && !linesChanged) return null;
  if (Object.keys(patch).length) await deps.updateShot(shot.id, patch);
  const note = typeof obj?.note === "string" ? obj.note.trim() : "";
  return { note, costUsd: out.costUsd };
}

/**
 * QA + corrección interna de los clips de un nodo: hasta `rounds` rondas de corregir lo que salga y volver a
 * revisar (solo lo que cambió). Devuelve el QA final.
 */
export async function reviewAndFixNode(opts: { nodeId: string; deps: AutoFixDeps; rounds?: number }): Promise<AutoFixResult | null> {
  const rounds = opts.rounds ?? MAX_ROUNDS;
  const fixed = new Map<number, { order: number; findings: number; note: string }>();
  let costUsd = 0;
  let done = 0;
  const seenReviews = new Set<string>();
  const history = new Map<string, string[]>();
  let rules: string | null = null;
  for (;;) {
    const graph = await opts.deps.loadGraph();
    if (!graph) return null;
    if (rules === null) rules = await reviewerRules(graph);
    const shots = graph.shots.filter((s) => s.node_id === opts.nodeId).sort((a, b) => a.order_index - b.order_index);
    const qa = withContinuityGate(await qaShots({ graph, shots, review: "run", updateShot: opts.deps.updateShot }), graph);
    for (const r of qa) {
      // Solo las revisiones nuevas de esta ronda (las que no cambiaron se reutilizan y no cuestan).
      const key = r.review ? `${r.shot_id}:${r.review.checked_at}` : null;
      if (key && !seenReviews.has(key)) {
        seenReviews.add(key);
        costUsd += r.review?.cost_usd ?? 0;
      }
    }
    const toFix = qa.filter((r) => fixableFindings(r).length > 0);
    if (!toFix.length || done >= rounds) return { qa, fixed: [...fixed.values()].sort((a, b) => a.order - b.order), rounds: done, costUsd };
    const results = await Promise.all(
      toFix.map((r) => fixOneShot(graph, r, opts.deps, { rules: rules ?? "", history: history.get(r.shot_id) }).then((res) => ({ r, res }))),
    );
    for (const { r, res } of results) {
      if (!res) continue;
      const h = history.get(r.shot_id) ?? [];
      h.push(...fixableFindings(r).map((f) => `${f.where ? `[${f.where}] ` : ""}${f.message}`));
      history.set(r.shot_id, h.slice(-12));
    }
    for (const { r, res } of results) {
      if (!res) continue;
      costUsd += res.costUsd;
      const prev = fixed.get(r.order);
      fixed.set(r.order, { order: r.order, findings: (prev?.findings ?? 0) + fixableFindings(r).length, note: res.note || prev?.note || "" });
    }
    done++;
    if (!results.some((x) => x.res)) return { qa, fixed: [...fixed.values()].sort((a, b) => a.order - b.order), rounds: done, costUsd };
  }
}
