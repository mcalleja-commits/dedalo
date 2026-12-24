/**
 * Nombres humanos del montaje y del kit musical: pistas, funciones musicales, ambientes, episodios y
 * avisos del render reescritos en castellano llano. Ver docs/ui/design-system.md → «Lenguaje».
 */
import type { EpisodeMontage, MusicFunction, MusicKit, MontageAmbience, MontageMusic, MontageNarration, StoryNode } from "@/lib/types";

// ───────────────────────── Tiempo ─────────────────────────

/** Reloj «m:ss» (0:09, 2:10) para reglas y reproductores. */
export function clock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** «0:00–0:14». */
export function clockRange(from: number, to: number): string {
  return `${clock(from)}–${clock(to)}`;
}

/** «23 de diciembre, 16:37» (hoy → «hoy a las 16:37»). */
export function humanDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay) return `hoy a las ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `ayer a las ${time}`;
  const date = d.toLocaleDateString("es-ES", { day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  return `el ${date} a las ${time}`;
}

// ───────────────────────── Episodios ─────────────────────────

/** "E1" → «Episodio 1»; "T2E3" → «T2 · Episodio 3». `short` → «Ep. 1». */
export function episodeLabel(code: string, short = false): string {
  const m = /^(?:T(\d+))?E(\d+)$/i.exec(code.trim());
  if (!m) return code;
  const ep = short ? `Ep. ${m[2]}` : `Episodio ${m[2]}`;
  return m[1] ? `T${m[1]} · ${ep}` : ep;
}

// ───────────────────────── Música ─────────────────────────

const FUNCTION_LABELS: Record<string, string> = {
  calma: "Calma",
  canto: "Canto",
  batalla: "Batalla",
  tension: "Tensión",
  revelacion: "Revelación",
  emocion: "Emoción",
  accion: "Acción",
  misterio: "Misterio",
  humor: "Humor",
  romance: "Romance",
  rock: "Rock",
  gancho: "Gancho final",
};

/** Función dramática de un cue en castellano («tension» → «Tensión»). */
export function musicFunctionLabel(fn: MusicFunction | null | undefined): string {
  if (!fn) return "Música";
  const key = fn.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return FUNCTION_LABELS[key] ?? fn.charAt(0).toUpperCase() + fn.slice(1);
}

export const INTENSITY_LABELS: Record<number, string> = { 1: "Muy suave", 2: "Suave", 3: "Media", 4: "Intensa", 5: "Máxima" };

/** Nombre del tema principal: la frase entre comillas del inicio de su descripción ('Volveré a ti'). */
export function mainThemeName(description: string | null | undefined): string | null {
  const m = /^\s*['"‘“«]([^'"’”»]{2,60})['"’”»]/.exec(description ?? "");
  return m ? m[1].trim() : null;
}

/** Nombre y matiz de un tramo de música del montaje: cue del kit, función y mood de la escena. */
export function describeMusic(m: MontageMusic, node: StoryNode, kit: MusicKit | null | undefined): { name: string; mood: string | null; fn: string | null } {
  const cue = m.cue_id ? kit?.cues.find((c) => c.id === m.cue_id) : undefined;
  const scene = node.script_doc?.scenes.find((s) => m.scene_ids?.includes(s.id) && s.music);
  const parsed = /^\s*([A-Za-z\u00C0-\u017F_-]+) music:\s*(.*?)\.?\s*(?:Intensity\b|$)/i.exec(m.prompt ?? "");
  const fn = cue?.function ?? scene?.music?.function ?? parsed?.[1] ?? null;
  const mood = scene?.music?.mood ?? parsed?.[2]?.trim() ?? null;
  const name = cue ? cue.label : musicFunctionLabel(fn);
  return { name, mood: mood || null, fn: fn ? musicFunctionLabel(fn) : null };
}

/** Primer tramo de una frase («Rugido continuo del motor Merlin, vibración…» → «Rugido continuo del motor Merlin»). */
function firstClause(text: string, max = 42): string {
  const head = text.split(/[,;.:—–(]/)[0].trim();
  const out = head || text.trim();
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}

/** Nombre de un ambiente: nota de sonido en castellano (guion) o «Efectos del clip N». */
export function describeAmbience(a: MontageAmbience, node: StoryNode, clipNo: Map<string, number>): string {
  if (a.kind === "shot_sfx") {
    const n = a.shot_id ? clipNo.get(a.shot_id) : undefined;
    return n ? `Efectos del clip ${n}` : "Efectos de un clip";
  }
  const src = a.source_text?.trim() || node.script_doc?.scenes.find((s) => s.id === a.scene_id)?.ambience?.trim();
  return src ? firstClause(src) : "Ambiente";
}

/** «narrador» → «Narrador»; «Jack Callahan» → «Jack». */
export function speakerName(s: string | null | undefined, full = false): string {
  const v = (s ?? "").replace(/^@/, "").trim();
  if (!v) return "Voz";
  const cap = v.charAt(0).toUpperCase() + v.slice(1);
  return full ? cap : cap.split(/\s+/)[0];
}

export function describeNarration(n: MontageNarration): string {
  return speakerName(n.speaker, true);
}

// ───────────────────────── Avisos del render ─────────────────────────

export interface HumanWarning {
  /** Qué pasa, en castellano llano. */
  text: string;
  /** Qué hacer. */
  hint?: string;
  /** Clip afectado (numeración del montaje, 1…n), para saltar a él. */
  clip?: number;
  /** Texto sugerido para pedírselo al Director. */
  ask?: string;
}

const quoteOf = (s: string) => {
  const m = /[«"]([^»"]+)[»"]/.exec(s);
  if (!m) return "";
  const q = m[1].replace(/\.{3}|…/g, "").trim();
  return q ? `«${q}…»` : "";
};

/**
 * Reescribe un aviso del render (`output.warnings` / `voice_conflicts`) para el modo Sencillo. Devuelve
 * null si es puramente técnico (fundidos de la música, ids no encontrados…): esos solo en Avanzado.
 */
export function humanizeWarning(raw: string, episode: string): HumanWarning | null {
  const w = raw.trim();
  let m: RegExpExecArray | null;
  if ((m = /^Clip (\d+): tiene subtítulo pero no se detecta voz/i.exec(w))) {
    const n = Number(m[1]);
    return {
      clip: n,
      text: `El clip ${n} tiene subtítulo pero no se oye la voz.`,
      hint: "Rehaz ese clip o pídele al Director que revise su diálogo.",
      ask: `En el ${episode}, el clip ${n} tiene subtítulo pero no se oye la voz. ¿Puedes revisarlo?`,
    };
  }
  if ((m = /^Clip (\d+): no se reconoce/i.exec(w))) {
    const n = Number(m[1]);
    const q = quoteOf(w);
    return {
      clip: n,
      text: `En el clip ${n} no se entiende bien la frase${q ? ` ${q}` : ""}.`,
      hint: "El subtítulo puede ir desacompasado. Escúchalo y, si no cuadra, rehaz el clip.",
      ask: `En el ${episode}, en el clip ${n} no se entiende bien una frase. ¿Puedes revisarlo?`,
    };
  }
  if ((m = /^Clip (\d+): la frase sigue después del recorte/i.exec(w))) {
    const n = Number(m[1]);
    return {
      clip: n,
      text: `En el clip ${n} la frase se corta al final.`,
      hint: "Pídele al Director que no recorte tanto ese clip.",
      ask: `En el ${episode}, la frase del clip ${n} se corta al final. ¿Puedes ajustar el recorte?`,
    };
  }
  if ((m = /^Clip (\d+): el vídeo no trae pista de audio/i.exec(w))) {
    const n = Number(m[1]);
    return { clip: n, text: `El clip ${n} no tiene sonido propio.`, hint: "Si debería oírse algo, rehaz el clip." };
  }
  if ((m = /^Clip (\d+): no se pudo (medir|leer) su audio/i.exec(w))) {
    const n = Number(m[1]);
    return { clip: n, text: `No se ha podido leer el sonido del clip ${n}; ese tramo puede ir en silencio.`, hint: "Vuelve a montar el episodio." };
  }
  if (/^Narración .* sin asset/i.test(w)) {
    const q = quoteOf(w);
    return { text: `Falta la voz del narrador${q ? ` en ${q}` : ""}.`, hint: "Vuelve a montar el episodio para crearla." };
  }
  if (/^Narración .* no cabe sin pisar el diálogo/i.test(w)) {
    const q = quoteOf(w);
    return {
      text: `La voz del narrador${q ? ` ${q}` : ""} se pisa con un diálogo.`,
      hint: "Acórtala o pídele al Director que la mueva a otro clip.",
      ask: `En el ${episode}, la narración${q ? ` ${q}` : ""} se pisa con un diálogo. ¿Puedes acortarla o moverla?`,
    };
  }
  if (/^Ambiente .* sin asset/i.test(w)) return { text: "Falta un sonido de ambiente.", hint: "Vuelve a montar el episodio para crearlo." };
  if (/^Música .* sin asset/i.test(w)) return { text: "Falta un tramo de música.", hint: "Vuelve a montar el episodio para crearlo." };
  if ((m = /^Plano (\d+): no se ve el momento del impacto/i.exec(w))) {
    const n = Number(m[1]);
    return { clip: n, text: `El golpe del clip ${n} puede no ir a tiempo.`, hint: "Míralo y, si no cuadra, pídele al Director que lo ajuste." };
  }
  // Fundidos de la música, ids, fondos cubiertos por la escena…: técnico.
  return null;
}

/** Avisos humanos del último render (sin repetir) y cuántos técnicos quedan fuera. */
export function humanWarnings(output: EpisodeMontage["output"], episode: string): { items: HumanWarning[]; technical: number } {
  const raw = [...(output?.voice_conflicts ?? []), ...(output?.warnings ?? [])];
  const seen = new Set<string>();
  const items: HumanWarning[] = [];
  let technical = 0;
  for (const w of raw) {
    const h = humanizeWarning(w, episode);
    if (!h) {
      technical++;
      continue;
    }
    if (seen.has(h.text)) continue;
    seen.add(h.text);
    items.push(h);
  }
  return { items, technical };
}
