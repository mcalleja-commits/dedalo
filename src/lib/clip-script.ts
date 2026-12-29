/**
 * Guion del clip como UN solo texto (decisión del 20-12-2026: «incluir el timeline dentro del guion bien
 * estructurado», como en Buzzy). El usuario lee y edita la escena, los tramos y las frases en un mismo
 * sitio; al guardar, el texto se vuelve a partir en los campos que necesita el compilador
 * (description, timeline, lines, last_frame_context, sound, on_screen_text).
 *
 * Formato:
 *
 *   ESCENA
 *   Plano medio de @castor y @ofion bajo la parra de @patio…
 *
 *   [0–4 s] @castor se despierta de golpe, moviendo los labios
 *   CÁSTOR: ¡Soñé que era Campeón!
 *   [4–7,5 s] @ofion contesta sin levantar la vista
 *   OFIÓN (seco): Sigue soñando.
 *   NARRADOR: Aquella mañana… (narrador = personaje de tipo narrador; otro personaje en off: «(voz en off)»)
 *
 *   ASÍ TERMINA
 *   …
 *   SONIDO
 *   …
 *   RÓTULO
 *   …
 *
 * Una frase es «NOMBRE: texto» o «NOMBRE (dirección): texto» si NOMBRE es un personaje de la serie (por
 * nombre o @alias, sin importar mayúsculas ni acentos). Un nombre en MAYÚSCULAS que no es de la serie es
 * un error (no se guarda nada). La frase escrita debajo de un tramo se dice en ESE plano (`beat_index`, 28-12-2026):
 * el compilador la escribe ahí, tal cual. El segundo de cada frase no se escribe: lo calcula el compilador.
 */
import type { Character, DialogueLine, LineKind, SeriesGraph, Shot, ShotBeat } from "@/lib/types";

export type Timing = { line_id: string; start: number; end: number };

export interface ParsedLine {
  character_id: string | null;
  speaker: string;
  kind: LineKind;
  direction: string | null;
  text: string;
  /** Plano (tramo) bajo el que está escrita la frase; null = en ESCENA, sin plano. */
  beat_index: number | null;
}

export interface ParsedClipScript {
  description: string;
  timeline: ShotBeat[] | null;
  lines: ParsedLine[];
  last_frame_context: string | null;
  sound: string | null;
  on_screen_text: string | null;
  errors: string[];
}

/** «2.5» → «2,5». */
export const fmtSecs = (x: number) => String(Math.round(x * 10) / 10).replace(".", ",");

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();

const VO_TOKEN = /^(voz en off|en off|off|v\.?\s?o\.?|narraci[oó]n)$/i;
const NARRATOR_WORDS = new Set(["narrador", "narradora", "voz en off", "narracion"]);

function isNarratorChar(c: Character | null | undefined) {
  return c?.kind === "narrator";
}

/** Frase → «NOMBRE (dirección): texto». */
function lineToText(l: DialogueLine, graph: SeriesGraph): string {
  const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
  const name = (c?.name ?? l.speaker ?? "Narrador").toUpperCase();
  const tags: string[] = [];
  if (l.kind === "narration" && c && !isNarratorChar(c)) tags.push("voz en off");
  if (l.direction?.trim()) tags.push(l.direction.trim());
  return `${name}${tags.length ? ` (${tags.join(", ")})` : ""}: ${l.text.trim()}`;
}

/** Índice del tramo de cada frase: el guardado (`beat_index`) o, en frases antiguas, el de su turno; -1 = sin tramo. */
export function beatIndexByLine(lines: DialogueLine[], beats: ShotBeat[], timings: Timing[]): Map<string, number> {
  const by = new Map(timings.map((t) => [t.line_id, t]));
  const out = new Map<string, number>();
  for (const l of lines) {
    if (typeof l.beat_index === "number" && beats.length) {
      out.set(l.id, Math.min(Math.max(0, l.beat_index), beats.length - 1));
      continue;
    }
    const t = by.get(l.id);
    out.set(l.id, t ? beats.findIndex((b, i) => t.start >= b.from && (t.start < b.to || i === beats.length - 1)) : -1);
  }
  return out;
}

export function sortedBeats(shot: Shot): ShotBeat[] {
  return (shot.timeline ?? []).slice().sort((a, b) => a.from - b.from);
}

/** Campos del plano + frases → un solo texto de guion. */
export function serializeClipScript(shot: Shot, lines: DialogueLine[], graph: SeriesGraph, timings: Timing[]): string {
  const beats = sortedBeats(shot);
  const idx = beatIndexByLine(lines, beats, timings);
  const out: string[] = ["ESCENA", (shot.description ?? "").trim()];
  const loose = lines.filter((l) => (idx.get(l.id) ?? -1) < 0);
  if (loose.length) out.push(...loose.map((l) => lineToText(l, graph)));
  if (beats.length) {
    out.push("");
    beats.forEach((b, i) => {
      out.push(`[${fmtSecs(b.from)}–${fmtSecs(b.to)} s] ${b.action.trim()}`);
      for (const l of lines) if (idx.get(l.id) === i) out.push(lineToText(l, graph));
    });
  }
  const section = (title: string, v: string | null | undefined) => {
    out.push("", title, (v ?? "").trim());
  };
  section("ASÍ TERMINA", shot.last_frame_context);
  section("SONIDO", shot.sound);
  section("RÓTULO", shot.on_screen_text);
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

type Section = "scene" | "end" | "sound" | "text";
const HEADERS: [RegExp, Section][] = [
  [/^ESCENA$/, "scene"],
  [/^AS[IÍ] TERMINA$/, "end"],
  [/^SONIDO$/, "sound"],
  [/^R[OÓ]TULO$/, "text"],
];
const BEAT_RE = /^\[\s*(\d+(?:[.,]\d+)?)\s*(?:-|–|—|a)\s*(\d+(?:[.,]\d+)?)\s*s?\s*\]\s*(.*)$/i;
const LINE_RE = /^([^:()[\]@]{1,40}?|@[\w-]{1,40})\s*(?:\(([^)]*)\))?\s*:\s*(.*\S)\s*$/;

function resolveSpeaker(name: string, graph: SeriesGraph): { character: Character | null; narrator: boolean } | null {
  const n = norm(name);
  const c = graph.characters.find((x) => norm(x.name) === n || (x.alias && norm(x.alias) === n));
  if (c) return { character: c, narrator: isNarratorChar(c) };
  if (NARRATOR_WORDS.has(n)) return { character: graph.characters.find(isNarratorChar) ?? null, narrator: true };
  return null;
}

const unquote = (s: string) => s.trim().replace(/^[«"“]\s*/, "").replace(/\s*[»"”]$/, "").trim();

/** Texto de guion → campos del plano. Si hay `errors`, no se debe guardar. */
export function parseClipScript(text: string, graph: SeriesGraph, durationSeconds: number): ParsedClipScript {
  const errors: string[] = [];
  const scene: string[] = [];
  const end: string[] = [];
  const sound: string[] = [];
  const onScreen: string[] = [];
  const beats: ShotBeat[] = [];
  const lines: ParsedLine[] = [];
  /** Tramo bajo el que se escribió cada frase (por objeto: los tramos se ordenan al final). */
  const lineBeat = new Map<ParsedLine, ShotBeat | null>();
  let section: Section = "scene";
  let inBeat = false;

  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const row = raw.trim();
    const header = HEADERS.find(([re]) => re.test(row.replace(/:$/, "")));
    if (header) {
      section = header[1];
      inBeat = false;
      continue;
    }
    if (section !== "scene") {
      (section === "end" ? end : section === "sound" ? sound : onScreen).push(raw);
      continue;
    }
    const bm = row.match(BEAT_RE);
    if (bm) {
      const from = Number(bm[1].replace(",", "."));
      let to = Number(bm[2].replace(",", "."));
      if (durationSeconds && to > durationSeconds) to = durationSeconds;
      if (!(to > from)) errors.push(`Tramo «${row.slice(0, 30)}»: el final tiene que ser mayor que el inicio (y el clip dura ${fmtSecs(durationSeconds)} s).`);
      beats.push({ from, to, action: bm[3].trim() });
      inBeat = true;
      continue;
    }
    const lm = row.match(LINE_RE);
    if (lm) {
      const who = resolveSpeaker(lm[1], graph);
      if (who) {
        const tags = (lm[2] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
        const vo = who.narrator || tags.some((t) => VO_TOKEN.test(t));
        const direction = tags.filter((t) => !VO_TOKEN.test(t)).join(", ") || null;
        const textOut = unquote(lm[3]);
        if (textOut) {
          const pl: ParsedLine = {
            character_id: who.character?.id ?? null,
            speaker: who.character?.name ?? "Narrador",
            kind: vo ? "narration" : "dialogue",
            direction,
            text: textOut,
            beat_index: null,
          };
          lines.push(pl);
          lineBeat.set(pl, inBeat ? beats[beats.length - 1] : null);
          continue;
        }
      } else if (/^[A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ .'-]*$/.test(lm[1].trim())) {
        errors.push(`«${lm[1].trim()}» no es un personaje de la serie: escribe su nombre o su @alias tal cual.`);
        continue;
      }
    }
    if (!row) {
      if (!inBeat) scene.push("");
      continue;
    }
    if (inBeat) {
      const b = beats[beats.length - 1];
      b.action = b.action ? `${b.action} ${row}` : row;
    } else scene.push(raw);
  }

  const block = (rows: string[]) => rows.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const ordered = beats.slice().sort((a, b) => a.from - b.from);
  for (const l of lines) {
    const b = lineBeat.get(l);
    l.beat_index = b ? ordered.indexOf(b) : null;
  }
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].from < ordered[i - 1].to - 0.05) {
      errors.push(`Los tramos ${fmtSecs(ordered[i - 1].from)}–${fmtSecs(ordered[i - 1].to)} s y ${fmtSecs(ordered[i].from)}–${fmtSecs(ordered[i].to)} s se pisan.`);
    }
  }
  return {
    description: block(scene),
    timeline: ordered.length ? ordered : null,
    lines,
    last_frame_context: block(end) || null,
    sound: block(sound) || null,
    on_screen_text: block(onScreen) || null,
    errors,
  };
}

export interface LineChanges {
  update: { id: string; data: Partial<DialogueLine> }[];
  create: Partial<DialogueLine>[];
  remove: string[];
}

/**
 * Qué frases cambian: se conserva cada frase que sigue igual (mismo personaje y texto, para no perder su
 * audio); las demás reutilizan, por orden, las frases que sobran; lo que falte se crea y lo que sobre se borra.
 */
export function planLineChanges(existing: DialogueLine[], parsed: ParsedLine[]): LineChanges {
  const used = new Set<string>();
  const match: (DialogueLine | null)[] = parsed.map((p) => {
    const same = existing.find((e) => !used.has(e.id) && (e.character_id ?? null) === p.character_id && e.text.trim() === p.text);
    if (same) used.add(same.id);
    return same ?? null;
  });
  parsed.forEach((p, i) => {
    if (match[i]) return;
    const sameSpeaker = existing.find((e) => !used.has(e.id) && (e.character_id ?? null) === p.character_id);
    const any = sameSpeaker ?? existing.find((e) => !used.has(e.id));
    if (any) {
      used.add(any.id);
      match[i] = any;
    }
  });
  const out: LineChanges = { update: [], create: [], remove: existing.filter((e) => !used.has(e.id)).map((e) => e.id) };
  parsed.forEach((p, i) => {
    const want: Partial<DialogueLine> = {
      order_index: i,
      character_id: p.character_id,
      speaker: p.speaker,
      kind: p.kind,
      direction: p.direction,
      text: p.text,
      beat_index: p.beat_index,
    };
    const e = match[i];
    if (!e) {
      out.create.push(want);
      return;
    }
    const data: Partial<DialogueLine> = {};
    for (const k of Object.keys(want) as (keyof typeof want)[]) {
      if ((e[k] ?? null) !== (want[k] ?? null)) (data as Record<string, unknown>)[k] = want[k];
    }
    // Texto o voz distintos: el audio de esa frase ya no vale.
    if (("text" in data || "character_id" in data || "kind" in data) && e.audio_url) {
      data.audio_url = null;
      data.status = "pending";
    }
    if (Object.keys(data).length) out.update.push({ id: e.id, data });
  });
  return out;
}
