/**
 * Revisión automática del FOTOGRAMA de un plano antes de lanzar su vídeo (26-12-2026, «que salga bien desde
 * el principio»). Con «fotograma primero» automático el fotograma se aprobaba solo, sin mirarlo, y lo que
 * salía mal (VOSS ya dentro del taller, Elian mirando al objetivo) se descubría en el vídeo, que cuesta ~8
 * veces más. Ahora un modelo de visión compara el fotograma con el plano; si no cuadra, el fotograma se rehace
 * solo con la corrección (hasta `MAX_KEYFRAME_ATTEMPTS`) y el vídeo solo sale con uno bueno.
 *
 * Solo bloquea lo que haría fallar el vídeo: quién está y quién no, qué queda delante y detrás, la habitación
 * de la vista de su cámara, lo que aún no ha pasado y las miradas al objetivo. Los detalles son avisos.
 * Si el revisor falla o no hay LLM, devuelve null y el fotograma se aprueba como antes.
 */
import type { Character, KeyframeReview, SceneSetup, SeriesGraph, Shot } from "@/lib/types";
import { runOneShot, type OneShotBlock } from "@/lib/director/llm";
import { imageBlock, parseJsonObject } from "@/lib/clip-qa";
import { characterLookSheet, characterRefImage } from "@/lib/production";
import { framingSentence, parseFraming } from "@/lib/framing";
import { enteringCharacters } from "./state";
import { keyframeBase } from "./sheet-views";
import { characterForRef, openingViewSentence } from "./prompts";
import { eyelineToCamera } from "@/lib/shot-feasibility";

/**
 * Modelo de la revisión: Sonnet 5.5 (con Opus costaba 0,07–0,08 $ por fotograma, más que el propio fotograma;
 * prueba del 26-12-2026). `DEDALO_KEYFRAME_REVIEW_MODEL` lo cambia; si la llamada falla, se reintenta con el
 * modelo por defecto.
 */
export function keyframeReviewModel(): string {
  const kind = (process.env.DEDALO_LLM || "demo").toLowerCase();
  return process.env.DEDALO_KEYFRAME_REVIEW_MODEL || (kind === "bedrock" ? "us.anthropic.claude-sonnet-5-5" : "claude-sonnet-5-5");
}

/** Intentos del fotograma (el primero y dos rehechos) antes de parar el vídeo de ese plano. */
export const MAX_KEYFRAME_ATTEMPTS = 3;

const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\.+$/, "");

const SYSTEM = `You check the OPENING FRAME of one shot of a video storyboard before the video is generated from it. The video model will start exactly on this image, so anything wrong here will be wrong in the video.

You get: [Set from this camera] (the empty room seen from this shot's camera, when there is one), [Opening frame to check], the character sheets of the people who must be in frame, and the plan of the shot.

Blockers (the frame must be redone):
- Someone who must NOT be in frame yet is visible anywhere (even small, in a doorway or in the background), or someone who must be in frame is missing, or a person appears twice, or there is an extra person.
- A change the plan says has NOT happened yet is already visible (a door that must be closed is open, someone already standing).
- What is in front and at the back, or the left-to-right order of the people, is not the planned one.
- The room is not the one in [Set from this camera]: a window, door, wall or big piece of furniture moved to another place, vanished or was added, or the camera looks at another side of the room.
- A character looks straight into the lens (at the viewer) when the plan does not ask for it.
- A held or worn object is on the wrong hand, missing from the hand, or replaced by another object.
- The shot size is clearly another one (a close-up when the plan says wide shot, or the opposite).
Warnings (keep the frame): small props or set dressing missing, expression, slight differences in pose or framing, light a bit different.

Answer ONLY with one JSON object, no prose, no code fences:
{"findings": [{"severity": "blocker"|"warning", "message": "<Spanish, one short sentence>"}], "fix": "<English, one or two imperative sentences that correct ALL the blockers for the next version, or empty>"}
Return "findings": [] when the frame matches the plan.`;

export interface KeyframeReviewInput {
  graph: SeriesGraph;
  shot: Shot;
  setup: SceneSetup | null;
  keyframeUrl: string;
  attempt: number;
  /** Inyectables en tests. */
  llm?: typeof runOneShot;
  loadImage?: (url: string) => Promise<OneShotBlock | null>;
}

/** Lo que el plano dice del fotograma inicial, en texto para el revisor. */
export function keyframePlanText(graph: SeriesGraph, shot: Shot, setup: SceneSetup | null): string {
  const st = shot.state ?? null;
  const out: string[] = [`**Shot ${shot.order_index + 1}.**`];
  const framing = framingSentence(parseFraming(shot.shot_type)) ?? (shot.shot_type ? clean(shot.shot_type) : null);
  if (framing) out.push(`**Framing:** ${framing}.`);
  if (st?.view) out.push(`**Seen from the camera at the start:** ${openingViewSentence(st.view)}.`);
  const inFrame = (st?.characters ?? []).map((cs) => {
    const c = characterForRef(graph, cs.ref);
    const hands = `left hand: ${clean(cs.hands.left) || "empty"}; right hand: ${clean(cs.hands.right) || "empty"}`;
    const acc = cs.accessories.length ? `; accessories: ${cs.accessories.map(clean).join("; ")}` : "";
    return `- ${c?.name ?? cs.ref}: ${clean(cs.position)}; ${hands}${acc}.`;
  });
  if (inFrame.length) out.push(`**In frame at the start (exactly these people):**\n${inFrame.join("\n")}`);
  else if (st) out.push("**In frame at the start:** nobody.");
  const entering = enteringCharacters(graph, shot);
  if (entering.length) out.push(`**NOT in frame yet (they come in later, must not be visible):** ${entering.map((c) => c.name).join(", ")}.`);
  if (st?.allowed_changes?.length) out.push(`**Has NOT happened yet:** ${st.allowed_changes.map(clean).join("; ")}.`);
  if (st?.environment?.length) out.push(`**State of the set:** ${st.environment.map((e) => `${clean(e.item)}: ${clean(e.state)}`).join("; ")}.`);
  if (setup?.layout?.trim()) out.push(`**Room layout:** ${clean(setup.layout)}.`);
  const text = [shot.description ?? "", ...(shot.timeline ?? []).map((b) => b.action)].join(" ");
  if (!eyelineToCamera(text)) out.push("**Eyes:** nobody looks into the lens.");
  return out.join("\n");
}

function sheetsInFrame(graph: SeriesGraph, shot: Shot): { name: string; url: string }[] {
  const out: { name: string; url: string }[] = [];
  for (const cs of shot.state?.characters ?? []) {
    const c: Character | null = characterForRef(graph, cs.ref);
    if (!c || c.kind === "narrator") continue;
    const url = (cs.look ? characterLookSheet(c, cs.look) : null) ?? characterRefImage(c) ?? c.portrait_url ?? null;
    if (url?.startsWith("https://") && !out.some((x) => x.url === url)) out.push({ name: c.name, url });
  }
  return out.slice(0, 3);
}

/** Dependencias sustituibles en tests (el motor llama a `reviewKeyframe` sin inyectar nada). */
export const keyframeReviewDeps: { llm: typeof runOneShot | null; loadImage: ((url: string) => Promise<OneShotBlock | null>) | null } = { llm: null, loadImage: null };

/** Revisa el fotograma. null = no se pudo revisar (sin LLM, imagen ilegible o respuesta rota): no bloquea. */
export async function reviewKeyframe(input: KeyframeReviewInput): Promise<KeyframeReview | null> {
  const injected = input.llm ?? keyframeReviewDeps.llm;
  if (!injected && !["bedrock", "anthropic"].includes((process.env.DEDALO_LLM || "demo").toLowerCase())) return null;
  const llm = injected ?? runOneShot;
  const load = input.loadImage ?? keyframeReviewDeps.loadImage ?? ((u: string) => imageBlock(u));
  const { graph, shot, setup, keyframeUrl, attempt } = input;
  try {
    const content: OneShotBlock[] = [];
    const base = keyframeBase(setup, shot);
    if (base?.source === "sheet_view") {
      const img = await load(base.url);
      if (img) content.push({ type: "text", text: "[Set from this camera]" }, img);
    }
    const frame = await load(keyframeUrl);
    if (!frame) return null;
    content.push({ type: "text", text: "[Opening frame to check]" }, frame);
    for (const s of sheetsInFrame(graph, shot)) {
      const img = await load(s.url);
      if (img) content.push({ type: "text", text: `[Character sheet: ${s.name}]` }, img);
    }
    content.push({ type: "text", text: keyframePlanText(graph, shot, setup) });
    const req = { system: SYSTEM, content, maxTokens: 1500, effort: "low" as const };
    const res = await llm({ ...req, model: keyframeReviewModel() }).catch(() => llm(req));
    if (!res) return null;
    const json = parseJsonObject(res.text);
    if (!json || !Array.isArray(json.findings)) return null;
    const findings = (json.findings as unknown[])
      .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && typeof (f as Record<string, unknown>).message === "string")
      .map((f) => ({ severity: f.severity === "blocker" ? ("blocker" as const) : ("warning" as const), message: String(f.message).trim().slice(0, 300) }));
    const blockers = findings.some((f) => f.severity === "blocker");
    const fix = typeof json.fix === "string" && json.fix.trim() ? json.fix.trim().slice(0, 600) : null;
    return {
      url: keyframeUrl,
      attempt,
      verdict: blockers ? "retake" : "ok",
      findings,
      fix: blockers ? fix ?? findings.filter((f) => f.severity === "blocker").map((f) => f.message).join(" ") : null,
      model: res.model,
      cost_usd: res.costUsd,
      checked_at: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
