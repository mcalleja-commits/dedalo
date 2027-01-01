/**
 * Diseño de sonido del montaje (QA E1, 22-12-2026): convierte las notas de sonido del guion (en
 * español, mezclando fondo y acciones) en prompts de ElevenLabs `sound_effects` EN INGLÉS:
 *
 * - `bed`: SOLO el ambiente continuo del lugar (brasas, fuelle, viento, lluvia, una radio lejana…),
 *   sin golpes ni acciones. El ambiente de escena «Martillazos sobre el yunque…» repetía golpes al azar
 *   en bucle durante 20 s, también en planos donde nadie golpeaba.
 * - `impact`: si las notas describen un impacto que debe ir al fotograma (un martillazo, un portazo),
 *   el prompt de UN golpe corto, que el render coloca en cada impacto detectado en el vídeo.
 *
 * Las acciones sincronizadas van en el CLIP (el modelo de vídeo las genera al fotograma); el montaje solo
 * las suple cuando un clip llega sin audio. Nunca música ni voces.
 */

import { runOneShot } from "@/lib/director/llm";
import { parseJsonObject } from "@/lib/continuity-check";

export interface SoundPrompts {
  bed: string | null;
  impact: string | null;
  /** Sonidos de acción del PLANO que no son un golpe suelto ni el fondo (ráfagas, motor que acelera…). */
  events?: string | null;
  costUsd: number;
}

const SYSTEM = `You are a film sound designer. You turn sound notes (usually in Spanish) into prompts for the ElevenLabs sound-effects model, in ENGLISH.
Return ONLY a JSON object: {"bed": string|null, "impact": string|null, "events": string|null}.
- "bed": the continuous background ambience of the place only: room tone, embers crackling, bellows, wind, rain, distant crowd murmur, a radio far away, distant bells tolling repeatedly if they define the place. Remove every discrete or action-synced event (hammer strikes, footsteps, door slams, a single bell ring, glass breaking, a hum when something glows), every voice and any music. Max 25 words, concrete and physical. null if nothing continuous remains.
- "impact": only if the notes describe a discrete physical impact that must be synchronized with the picture (a hammer strike on an anvil, a door slam, a punch, a sword clash): a prompt for ONE single short impact sound, e.g. "single heavy blacksmith hammer strike on an anvil, sharp metallic clang, short ring-out". Otherwise null.
- "events": the other action sounds of the shot that are neither the continuous background nor one single impact: a burst of machine-gun fire, an engine revving up and screaming into a dive, an explosion and debris, a rising high-pitched whine. One prompt of max 25 words for the whole shot, in the order they happen. null if there are none.
Never music, never speech.`;

/** Respuesta del LLM → prompts limpios (pura, testeable). */
export function parseSoundPrompts(text: string): { bed: string | null; impact: string | null } | null {
  const o = parseJsonObject(text);
  if (!o) return null;
  const clean = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim() : null);
  const events = clean(o.events);
  return { bed: clean(o.bed), impact: clean(o.impact), ...(events ? { events } : {}) };
}

/**
 * Prompts de sonido para unas notas. Sin LLM (modo demo) o si falla: el texto tal cual como ambiente y
 * sin impacto (lo de antes).
 */
export async function designSoundPrompts(notes: string, context?: string | null): Promise<SoundPrompts> {
  const fallback: SoundPrompts = { bed: notes.trim() || null, impact: null, costUsd: 0 };
  if (!notes.trim()) return fallback;
  try {
    const out = await runOneShot({
      system: SYSTEM,
      content: [{ type: "text", text: `Sound notes: ${notes.trim()}${context ? `\nWhat happens on screen: ${context}` : ""}` }],
      maxTokens: 1500,
      effort: "low",
    });
    if (!out) return fallback;
    const p = parseSoundPrompts(out.text);
    if (!p) return { ...fallback, costUsd: out.costUsd };
    return { ...p, costUsd: out.costUsd };
  } catch {
    return fallback;
  }
}

/**
 * Aplica el diseño de sonido a los ambientes de un montaje recién construido:
 * - Ambiente de escena → `prompt` = solo el fondo continuo (en inglés).
 * - Efecto de plano mudo → si hay impacto, `prompt` = un golpe corto y `hits` = impactos detectados en
 *   el vídeo; si no, el fondo continuo del plano.
 * Reutiliza el diseño del montaje anterior para las mismas notas (sin volver a llamar al LLM).
 */
export async function designMontageAmbience(
  montage: import("@/lib/types").EpisodeMontage,
  prev: import("@/lib/types").EpisodeMontage | null,
  shots: Array<{ id: string; order_index: number; clip_video_url?: string | null; timeline?: Array<{ action?: string | null }> | null; description?: string | null }>,
): Promise<{ warnings: string[]; costUsd: number }> {
  const warnings: string[] = [];
  let costUsd = 0;
  const out: typeof montage.ambience = [];
  for (const a of montage.ambience) {
    const source = (a.source_text ?? a.prompt).trim();
    const cached = prev?.ambience.find(
      (o) => o.source_text && o.source_text.trim() === source && (o.kind ?? "bed") === (a.kind ?? "bed") && (o.shot_id ?? null) === (a.shot_id ?? null),
    );
    if (cached) {
      out.push({ ...a, source_text: source, prompt: cached.prompt, hits: cached.hits ?? null });
      const ev = prev?.ambience.find((o) => o.source_text === `${source} [events]` && (o.shot_id ?? null) === (a.shot_id ?? null));
      if (ev) out.push({ ...a, id: `${a.id}_ev`, source_text: ev.source_text, prompt: ev.prompt, hits: null });
      continue;
    }
    const shot = a.kind === "shot_sfx" ? shots.find((s) => s.id === a.shot_id) : undefined;
    const context = shot ? (shot.timeline ?? []).map((t) => t.action).filter(Boolean).join(" ") || shot.description || null : null;
    const p = await designSoundPrompts(source, context);
    costUsd += p.costUsd;
    if (a.kind !== "shot_sfx") {
      if (p.bed) out.push({ ...a, source_text: source, prompt: p.bed });
      else warnings.push(`El ambiente de la escena «${source.slice(0, 40)}…» no tiene fondo continuo (solo acciones): se quita; esas acciones van en los clips.`);
      continue;
    }
    if (p.impact && shot?.clip_video_url) {
      let hits: number[] = [];
      try {
        const { detectImpacts } = await import("./audio-analysis");
        const { writeFile, rm } = await import("fs/promises");
        const os = await import("os");
        const path = await import("path");
        const { randomUUID } = await import("crypto");
        const tmp = path.join(os.tmpdir(), `dedalo-impacts-${randomUUID()}.mp4`);
        const res = await fetch(shot.clip_video_url);
        if (res.ok) {
          await writeFile(tmp, Buffer.from(await res.arrayBuffer()));
          try {
            hits = await detectImpacts(tmp);
          } finally {
            await rm(tmp, { force: true }).catch(() => {});
          }
        }
      } catch {
        hits = [];
      }
      if (!hits.length) {
        warnings.push(`Plano ${shot.order_index + 1}: no se ve el momento del impacto en el vídeo; el golpe se coloca a 0,3 s. Ajústalo si no cuadra.`);
        hits = [0.3];
      }
      out.push({ ...a, source_text: source, prompt: p.impact, hits });
      if (p.events) out.push({ ...a, id: `${a.id}_ev`, source_text: `${source} [events]`, prompt: p.events, hits: null });
      if (p.bed) warnings.push(`Plano ${shot.order_index + 1}: su fondo («${p.bed.slice(0, 40)}…») lo cubre el ambiente de la escena.`);
      continue;
    }
    // Con una cama de escena debajo, el fondo del plano ya suena: solo sus sonidos de acción (si los hay).
    const bedOver = montage.ambience.some((b) => (b.kind ?? "bed") === "bed" && b.from <= a.from + 0.05 && b.to >= a.to - 0.05);
    if (p.events) {
      out.push({ ...a, source_text: source, prompt: p.events, hits: null });
      continue;
    }
    if (bedOver) continue;
    out.push({ ...a, source_text: source, prompt: p.bed ?? source, hits: null });
  }
  montage.ambience = out;
  return { warnings, costUsd };
}
