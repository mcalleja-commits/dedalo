// Multidioma · vídeo y subtítulos por idioma (lib/i18n/subtitles.ts), 24-12-2026: vídeo del doblaje o el
// original, tiempos del vídeo que se ve, texto por frase en el idioma pedido, pistas ofrecibles y WebVTT.
// Puro. Ejecutar: node --no-warnings scripts/r2v-tests/i18n-subtitles.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const S = await import("@/lib/i18n/subtitles");
const { localeSegment, langFromSegment } = await import("@/lib/i18n/languages");

import type { DialogueLine } from "@/lib/types";
const lines: Pick<DialogueLine, "id" | "text" | "translations">[] = [
  { id: "a", text: "¡Baila!", translations: { "fr-FR": { text: "Danse !", status: "voiced" as const }, "en-US": { text: "Dance!", status: "text" as const } } },
  { id: "b", text: "Ni una palabra.", translations: { "fr-FR": { text: "Pas un mot.", status: "voiced" as const } } },
];
const node = {
  montage: {
    subtitles: [
      { id: "s2", line_id: "b", from: 2.5, to: 5, text: "Ni una palabra." },
      { id: "s1", line_id: "a", from: 0.1, to: 2.4, text: "¡Baila!" },
    ],
    output: { url: "https://cdn.x/es.mp4", duration_seconds: 60, mode: "final" as const, built_at: "" },
    outputs: { "fr-FR": { url: "https://cdn.x/fr.mp4", duration_seconds: 61, mode: "final", built_at: "", subtitles: [
      { id: "s1", line_id: "a", from: 0.2, to: 2.0, text: "Danse !" },
      { id: "s2", line_id: "b", from: 2.6, to: 4.4, text: "Pas un mot." },
    ] } },
  },
} as never;

// Vídeo por idioma.
assert.deepEqual(S.episodeVideo(node, "fr-FR", "es-ES"), { url: "https://cdn.x/fr.mp4", lang: "fr-FR", source: "dub", duration_seconds: 61 });
assert.deepEqual(S.episodeVideo(node, "en-US", "es-ES"), { url: "https://cdn.x/es.mp4", lang: "es-ES", source: "original", duration_seconds: 60 });
assert.equal(S.episodeVideo(node, "en-US", "es-ES", false).url, null);
assert.equal(S.episodeVideo({ montage: { output: { url: "x", mode: "animatic" } } } as never, "es-ES", "es-ES").url, null, "el animático no es vídeo final");
console.log("✓ vídeo: el doblaje montado, si no el original (o nada sin fallback)");

// Tiempos del vídeo que se ve, texto del idioma pedido.
const fr = S.subtitleCues(node, lines, { videoLang: "fr-FR", subLang: "fr-FR", originalLang: "es-ES" });
assert.deepEqual(fr.cues.map((c) => [c.from, c.text]), [[0.2, "Danse !"], [2.6, "Pas un mot."]]);
const vosFr = S.subtitleCues(node, lines, { videoLang: "es-ES", subLang: "fr-FR", originalLang: "es-ES" });
assert.deepEqual(vosFr.cues.map((c) => [c.from, c.text]), [[0.1, "Danse !"], [2.5, "Pas un mot."]], "original subtitulado en francés, en orden");
const frEs = S.subtitleCues(node, lines, { videoLang: "fr-FR", subLang: "es-ES", originalLang: "es-ES" });
assert.deepEqual(frEs.cues.map((c) => c.text), ["¡Baila!", "Ni una palabra."], "doblaje con subtítulos en el original");
const en = S.subtitleCues(node, lines, { videoLang: "es-ES", subLang: "en-US", originalLang: "es-ES" });
assert.deepEqual([en.cues.map((c) => c.text), en.missing], [["Dance!", "Ni una palabra."], 1]);
console.log("✓ subtítulos: tiempos del vídeo, texto por frase; lo que falta, en el idioma del vídeo y contado");

// Pistas ofrecibles: completas.
assert.deepEqual(S.subtitleLanguages(node, lines, "es-ES", "es-ES", ["es-ES", "fr-FR", "en-US"]), ["es-ES", "fr-FR"]);
assert.deepEqual(S.subtitleLanguages(node, lines, "fr-FR", "es-ES", ["es-ES", "fr-FR", "en-US"]), ["fr-FR", "es-ES"]);
assert.deepEqual(S.subtitleLanguages({ montage: null } as never, lines, "es-ES", "es-ES", ["es-ES"]), []);
console.log("✓ pistas: la del vídeo y las que tienen todas las frases");

// WebVTT.
const vtt = S.toWebVtt([{ from: 0.1, to: 2.4, text: "Danse !" }, { from: 3725.5, to: 3726, text: "a --> b" }, { from: 5, to: 5, text: "vacío" }]);
assert.equal(vtt, "WEBVTT\n\n1\n00:00:00.100 --> 00:00:02.400\nDanse !\n\n2\n01:02:05.500 --> 01:02:06.000\na → b\n");
console.log("✓ WebVTT: tiempos, sin cues vacíos, sin «-->» en el texto");

// Segmento de URL por idioma.
assert.equal(localeSegment("fr-FR", ["es-ES", "fr-FR"]), "fr");
assert.equal(localeSegment("pt-BR", ["es-ES", "pt-BR", "pt-PT"]), "pt-br");
assert.equal(langFromSegment("FR", ["es-ES", "fr-FR"]), "fr-FR");
assert.equal(langFromSegment("pt-pt", ["pt-BR", "pt-PT"]), "pt-PT");
assert.equal(langFromSegment("de", ["es-ES"]), null);
console.log("✓ locale en la URL: «fr», o «pt-br» si hay dos portugueses");
console.log("i18n-subtitles: OK");
