/**
 * Montaje de un doblaje (src/lib/montage/dub-mix.ts): cada toma en el `voice_from` de su frase original,
 * aceleración hasta 1,15× si no cabe, aviso si ni así, subtítulos desde la toma (video-motion: duración del
 * audio + 0,35 s, lectura mínima, sin solapes), narración y rótulos traducidos.
 */
import { register } from "node:module";
register("./_alias-loader.mjs", import.meta.url);
import assert from "node:assert/strict";
const { buildDubMontage, takeIsCurrent, DUB_MAX_TEMPO } = await import("@/lib/montage/dub-mix");
import type { DialogueLine, EpisodeMontage } from "@/lib/types";

const L = "fr-FR";
const line = (id: string, shot: string, text: string, fr: { text: string; duration?: number; voiced_text?: string; audio?: boolean } | null, extra: Partial<DialogueLine> = {}): DialogueLine => ({
  id, series_id: "s", node_id: "n", shot_id: shot, order_index: 0, kind: "dialogue", text, status: "done", cost_usd: 0, created_at: "",
  translations: fr ? { [L]: { text: fr.text, duration: fr.duration ?? null, voiced_text: fr.voiced_text ?? fr.text, audio_url: fr.audio === false ? null : `https://x/${id}.mp3`, status: "voiced" } } : null,
  ...extra,
});

const montage: EpisodeMontage = {
  version: 1,
  clips: [
    { shot_id: "A", in: 0, out: 10 },
    { shot_id: "B", in: 0, out: 8 },
  ],
  titles: [{ id: "t1", from: 0, to: 3, text: "TIERRA · 2028", kind: "place_time" }],
  subtitles: [
    { id: "s1", line_id: "l1", shot_id: "A", from: 0.1, to: 2.5, text: "¡Baila! ¡Ha vuelto a bailar!", voice_from: 0.2, voice_to: 2.1 },
    { id: "s2", line_id: "l2", shot_id: "A", from: 2.5, to: 5.4, text: "Ni una palabra del guante. A nadie.", voice_from: 2.6, voice_to: 5.0 },
    { id: "s3", line_id: "l3", shot_id: "A", from: 5.8, to: 8.0, text: "Mis orejas son una tumba.", voice_from: 5.9, voice_to: 7.5 },
    { id: "s4", line_id: "l4", shot_id: "B", from: 11, to: 13, text: "Frase sin traducir.", voice_from: 11.1, voice_to: 12.6 },
  ],
  narration: [{ id: "n1", line_id: "l5", from: 14, to: 16, text: "Así empezó todo.", speaker: "narrador", asset: { url: "https://x/es.mp3", duration_seconds: 2, created_at: "" } }],
  ambience: [],
  music: [],
  title_translations: { [L]: { t1: "TERRE · 2028" } },
  updated_at: "",
};

const lines = [
  line("l1", "A", "¡Baila! ¡Ha vuelto a bailar!", { text: "Elle danse ! Elle danse encore !", duration: 2.1 }),
  // 3,0 s en un hueco de 2,6-5,75 (3,15 s): cabe tal cual.
  line("l2", "A", "Ni una palabra del guante. A nadie.", { text: "Pas un mot sur le gant, à personne.", duration: 3.0 }),
  // 3,0 s hasta el final del episodio: cabe; el siguiente ya no tiene traducción.
  line("l3", "A", "Mis orejas son una tumba.", { text: "Mes oreilles sont une tombe.", duration: 1.4 }),
  line("l4", "B", "Frase sin traducir.", null),
  line("l5", "B", "Así empezó todo.", { text: "C'est ainsi que tout a commencé.", duration: 2.4 }, { kind: "narration" }),
];

{
  const r = buildDubMontage(montage, lines, L);
  assert.equal(r.voices.length, 3, "tres tomas de diálogo");
  const v = Object.fromEntries(r.voices.map((x) => [x.line_id, x]));
  assert.equal(v.l1.from, 0.2, "la toma empieza donde la original");
  assert.equal(v.l1.tempo, 1);
  assert.equal(v.l2.from, 2.6);
  assert.equal(v.l2.tempo, 1, "cabe sin acelerar");
  // Subtítulos: desde la toma, sin solapes, nunca antes de que acabe su voz.
  const subs = r.montage.subtitles;
  assert.equal(subs.length, 3, "la frase sin traducir no lleva subtítulo");
  assert.equal(subs[0].text, "Elle danse ! Elle danse encore !");
  assert.ok(Math.abs(subs[0].from - 0.1) < 1e-9);
  for (let k = 1; k < subs.length; k++) assert.ok(subs[k].from >= subs[k - 1].to, `sin solape ${k}`);
  assert.ok(subs[1].to >= (subs[1].voice_to ?? 0), "no se quita antes de acabar su voz");
  assert.equal(subs[1].voice_from, 2.6);
  assert.ok(Math.abs((subs[1].voice_to ?? 0) - 5.6) < 1e-9);
  // Lectura mínima: «Mes oreilles sont une tombe.» (5 palabras → 3 s) con hueco hasta el final del clip A.
  assert.ok(subs[2].to - subs[2].from >= 3 - 1e-9, "lectura mínima");
  assert.ok(r.warnings.some((w) => w.includes("sin traducción")), "aviso de la frase sin traducir");
  // Narración: la toma doblada y su texto.
  const n = r.montage.narration[0];
  assert.equal(n.text, "C'est ainsi que tout a commencé.");
  assert.equal(n.asset?.url, "https://x/l5.mp3");
  assert.equal(n.to, 16.4);
  // Rótulos.
  assert.equal(r.montage.titles[0].text, "TERRE · 2028");
}

// Toma larga: se acelera hasta 1,15× y, si no basta, se avisa.
{
  const long = lines.map((l) => (l.id === "l2" ? line("l2", "A", l.text, { text: "Une traduction beaucoup trop longue pour son créneau.", duration: 3.5 }) : l));
  const r = buildDubMontage(montage, long, L);
  const v2 = r.voices.find((x) => x.line_id === "l2")!;
  assert.ok(v2.tempo > 1 && v2.tempo <= DUB_MAX_TEMPO, `acelerada (${v2.tempo})`);
  const huge = lines.map((l) => (l.id === "l2" ? line("l2", "A", l.text, { text: "Demasiado larga.", duration: 6 }) : l));
  const r2 = buildDubMontage(montage, huge, L);
  assert.equal(r2.voices.find((x) => x.line_id === "l2")!.tempo, DUB_MAX_TEMPO);
  assert.ok(r2.warnings.some((w) => w.includes("acorta la traducción")), "aviso de que no cabe");
}

// Toma vieja (el texto cambió después de generar la voz): no se usa.
{
  assert.equal(takeIsCurrent({ text: "Nuevo", voiced_text: "Viejo", audio_url: "u", duration: 1, status: "voiced" }), false);
  assert.equal(takeIsCurrent({ text: "Igual", voiced_text: "Igual", audio_url: "u", duration: 1, status: "voiced" }), true);
  const stale = lines.map((l) => (l.id === "l1" ? line("l1", "A", l.text, { text: "Texte modifié", voiced_text: "Elle danse !", duration: 2 }) : l));
  const r = buildDubMontage(montage, stale, L);
  assert.ok(!r.voices.some((x) => x.line_id === "l1"), "sin voz vieja");
  assert.ok(r.warnings.some((w) => w.includes("sin voz doblada vigente")));
}

console.log("dub-mix.test.ts OK");
