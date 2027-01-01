/**
 * Montaje de un DOBLAJE (ver `docs/doblaje-y-voces.md`), puro (sin ffmpeg ni red): a partir del montaje del
 * original ya sincronizado con la voz real (subtítulos con `voice_from/voice_to`), coloca la toma doblada de
 * cada frase donde empezaba la original y saca de ella los subtítulos del idioma, con las reglas del skill
 * video-motion: la voz va PRIMERO y el subtítulo dura lo que dura su audio (+0,35 s), con lectura mínima
 * (palabras × 0,4 s + 1 s, mín. 2 s), sin pisar el siguiente y nunca antes de que acabe su voz.
 *
 * Encaje: la toma empieza en el `voice_from` de la frase original. Si dura más que su hueco (hasta la
 * siguiente frase), se acelera hasta 1,15×; si aun así no cabe, empieza antes (hasta 0,3 s, sin pisar la
 * anterior) y, si tampoco, se avisa para acortar la traducción.
 */

import type { DialogueLine, EpisodeMontage, MontageNarration, MontageSubtitle } from "@/lib/types";
import type { VoiceFx } from "@/lib/voice-fx";
import { clipSpans, words } from "./voice-sync";
import { takeIsCurrent as takeIsCurrentText } from "@/lib/dub/text";

/** Aceleración máxima de una toma doblada (más se nota). */
export const DUB_MAX_TEMPO = 1.15;
/** Silencio mínimo entre dos frases dobladas seguidas (s). */
export const DUB_GAP_S = 0.15;
/** Cuánto puede adelantarse una toma que no cabe (s). */
export const DUB_MAX_EARLY_S = 0.3;

/** Una toma doblada colocada en el episodio. */
export interface DubVoice {
  line_id: string;
  url: string;
  /** Segundo del episodio donde empieza. */
  from: number;
  /** Duración de la toma antes de acelerarla. */
  duration: number;
  /** Aceleración (1 = tal cual; ≤ DUB_MAX_TEMPO). */
  tempo: number;
  voice_fx?: VoiceFx | null;
}

export interface DubMontageResult {
  montage: EpisodeMontage;
  voices: DubVoice[];
  warnings: string[];
}

const round = (n: number) => Math.round(n * 100) / 100;

/** ¿La toma doblada es del texto actual? (si el texto cambió después, la toma está vieja). */
export function takeIsCurrent(t: NonNullable<DialogueLine["translations"]>[string] | undefined | null): boolean {
  // Misma regla que el backend del doblaje (lib/dub/text) y, además, con duración medida (el tempo la usa).
  return takeIsCurrentText(t) && !!t?.duration && t.duration > 0;
}

/**
 * Montaje del doblaje `lang` a partir del original sincronizado. `lines`: las frases del episodio (con sus
 * traducciones). Rótulos traducidos desde `montage.title_translations[lang]`.
 */
export function buildDubMontage(original: EpisodeMontage, lines: DialogueLine[], lang: string): DubMontageResult {
  const warnings: string[] = [];
  const byId = new Map(lines.map((l) => [l.id, l]));
  const spans = clipSpans(original);
  const total = spans.length ? spans[spans.length - 1].to : 0;
  const clipEndOf = (s: MontageSubtitle) => {
    const k = s.shot_id ? original.clips.findIndex((c) => c.shot_id === s.shot_id) : -1;
    return k >= 0 ? spans[k].to : total;
  };

  // 1. DIÁLOGO: cada subtítulo del original con su frase → la toma doblada en su sitio.
  // Las voces en off (`narration_id`) se doblan aparte, con su narración.
  const subs = original.subtitles.filter((x) => !x.narration_id).sort((a, b) => (a.voice_from ?? a.from) - (b.voice_from ?? b.from));
  const voices: DubVoice[] = [];
  const placed: { sub: MontageSubtitle; text: string; vFrom: number; vTo: number }[] = [];
  let prevEnd = 0;
  subs.forEach((s, k) => {
    const line = s.line_id ? byId.get(s.line_id) : undefined;
    const tr = line?.translations?.[lang];
    const text = tr?.text?.trim() || "";
    const start0 = s.voice_from ?? s.from + 0.1;
    if (!line || !text) {
      warnings.push(`«${s.text.slice(0, 40)}»: sin traducción a ${lang}; se queda sin voz ni subtítulo.`);
      return;
    }
    if (!takeIsCurrent(tr)) {
      warnings.push(`«${text.slice(0, 40)}»: sin voz doblada vigente; va solo el subtítulo, estimado.`);
      const est = 0.8 + text.length / 15;
      placed.push({ sub: s, text, vFrom: start0, vTo: Math.min(clipEndOf(s), start0 + est) });
      prevEnd = start0 + est;
      return;
    }
    const next = subs.slice(k + 1).find((n) => n.line_id && byId.get(n.line_id)?.translations?.[lang]?.text);
    const limit = Math.min(next ? (next.voice_from ?? next.from) - DUB_GAP_S : total, total);
    const d = tr!.duration!;
    let from = start0;
    let tempo = 1;
    const slot = Math.max(0.1, limit - from);
    if (d > slot) tempo = Math.min(DUB_MAX_TEMPO, d / slot);
    let len = d / tempo;
    if (from + len > limit) {
      // Adelantar un poco, sin pisar la frase anterior.
      const early = Math.min(DUB_MAX_EARLY_S, from + len - limit, Math.max(0, from - (prevEnd + DUB_GAP_S)));
      from -= early;
      if (from + len > limit + 0.05) {
        warnings.push(
          `«${text.slice(0, 40)}» (${lang}) dura ${d.toFixed(1)} s y su hueco ${Math.max(0, limit - start0).toFixed(1)} s: pisa ${(from + len - limit).toFixed(1)} s la frase siguiente; acorta la traducción.`,
        );
      }
    }
    from = Math.max(0, from);
    len = d / tempo;
    voices.push({ line_id: line.id, url: tr!.audio_url!, from: round(from), duration: d, tempo: Math.round(tempo * 1000) / 1000, voice_fx: line.voice_fx ?? null });
    placed.push({ sub: s, text, vFrom: from, vTo: from + len });
    prevEnd = from + len;
  });

  // 2. SUBTÍTULOS del idioma: desde su toma (video-motion).
  const subtitles: MontageSubtitle[] = placed.map((p, k) => {
    const next = placed[k + 1];
    const from = Math.max(0, p.vFrom - 0.1);
    const read = Math.max(2, words(p.text).length * 0.4 + 1);
    const want = Math.min(clipEndOf(p.sub), Math.max(p.vTo + 0.35, from + read));
    const to = next ? Math.max(Math.min(want, next.vFrom - 0.1 - 0.04), Math.min(p.vTo, next.vFrom - 0.1)) : want;
    return { ...p.sub, text: p.text, from: round(from), to: round(Math.max(to, from + 0.3)), voice_from: round(p.vFrom), voice_to: round(p.vTo) };
  });

  // 3. NARRACIÓN: su toma doblada en su sitio (la narración en off ya va por fichero).
  const narration: MontageNarration[] = original.narration.map((n) => {
    const line = n.line_id ? byId.get(n.line_id) : undefined;
    const tr = line?.translations?.[lang];
    if (!line || !tr?.text) {
      warnings.push(`Narración «${n.text.slice(0, 40)}»: sin traducción a ${lang}; se omite.`);
      return { ...n, asset: null };
    }
    if (!takeIsCurrent(tr)) {
      warnings.push(`Narración «${tr.text.slice(0, 40)}»: sin voz doblada vigente; se omite.`);
      return { ...n, text: tr.text, asset: null };
    }
    return {
      ...n,
      text: tr.text,
      to: round(n.from + tr.duration!),
      asset: { url: tr.audio_url!, duration_seconds: tr.duration!, model: "voice_clone_tts", created_at: n.asset?.created_at ?? new Date().toISOString() },
    };
  });

  // 4. RÓTULOS traducidos (sin traducción: el original, con aviso).
  const tt = original.title_translations?.[lang] ?? {};
  const missingTitles = original.titles.filter((t) => !tt[t.id]?.trim()).length;
  if (missingTitles) warnings.push(`${missingTitles} rótulo(s) sin traducir a ${lang}: van en el idioma original.`);
  const titles = original.titles.map((t) => (tt[t.id]?.trim() ? { ...t, text: tt[t.id].trim() } : t));

  return { montage: { ...original, subtitles, narration, titles }, voices, warnings };
}
