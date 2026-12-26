// Tests de la sincronización de voces con el audio real (montage/voice-sync.ts) y del parser de
// la envolvente de voz (montage/audio-analysis.ts). Datos medidos en el E1 (22-12-2026). Sin red ni ffmpeg.
// Ejecutar: node --no-warnings scripts/r2v-tests/voice-sync.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { syncVoices, mergeWindows, VOICE_PAUSE_S, NARRATION_TAIL_GAP_S } = await import("@/lib/montage/voice-sync");
const { speechFromEnvelope, gainToTarget } = await import("@/lib/montage/audio-analysis");
import type { EpisodeMontage } from "../../src/lib/types.ts";

const clip = (id: string, out: number) => ({ shot_id: id, in: 0, out, speed: 1, gain_db: 0 });
const base = (over: Partial<EpisodeMontage>): EpisodeMontage => ({
  version: 1,
  clips: [],
  titles: [],
  subtitles: [],
  narration: [],
  ambience: [],
  music: [],
  mix: { ducking: true, loudness_lufs: -14, burn_subtitles: true },
  updated_at: "",
  ...over,
});

// ── Envolvente → ventanas con voz (umbral adaptativo) ──
{
  // c27 del E1: fondo a −44 dB y «¿Madre?» a −28/−30 dB hacia los 3,2 s.
  const lv = [...Array(32).fill(-44), -30, -28, -30, -44, -44, -44, -32, -34, ...Array(8).fill(-45)];
  const w = speechFromEnvelope(lv, 0.1);
  assert.equal(w.length, 1, JSON.stringify(w));
  assert.ok(Math.abs(w[0][0] - 3.2) < 1e-6 && w[0][1] <= 4.0 + 1e-6, "solo la palabra (sus dos sílabas), no el fondo");
  assert.deepEqual(speechFromEnvelope([-120, -120]), [], "silencio total: sin voz");
  assert.deepEqual(mergeWindows([[0, 1], [1.3, 2], [3, 4]], 0.45), [[0, 2], [3, 4]]);
  assert.equal(gainToTarget(-32, -20), 12, "subida acotada a +12 dB");
  assert.equal(gainToTarget(null, -20), 0);
  console.log("✓ envolvente con umbral adaptativo, unión de ventanas y ganancia acotada");
}

// ── Subtítulo: de la plano entero a la frase real ──
{
  // Clip 3 del E1 (9-14 s): Eira habla de 0,72 a 4,66 s dentro del clip.
  const m = base({
    clips: [clip("a", 9), clip("b", 5)],
    subtitles: [{ id: "s1", text: "Esta noche el rey renueva su juramento. Todo el reino reza, Kael.", speaker: "Eira", from: 9, to: 14 }],
  });
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech: [[0.72, 2.54], [3.39, 4.66]] }]);
  const s = r.montage.subtitles[0];
  assert.ok(Math.abs(s.from - 9.62) < 0.01, `entra con la voz (${s.from})`);
  assert.ok(Math.abs(s.to - 14.0) < 0.01 || s.to <= 14, "no pasa del final del clip");
  assert.ok(s.to <= 14 && s.to >= 13.66, `sale al acabar la frase (${s.to})`);
  console.log("✓ el subtítulo entra y sale con la voz real del clip");
}

// ── Dos frases en un clip: se reparten por el silencio más largo ──
{
  const m = base({
    clips: [clip("a", 6)],
    subtitles: [
      { id: "s1", text: "Primera frase.", speaker: "A", from: 0, to: 3 },
      { id: "s2", text: "Segunda frase.", speaker: "B", from: 3, to: 6 },
    ],
  });
  const r = syncVoices(m, [{ has_audio: true, speech: [[0.5, 1.6], [1.8, 2.2], [3.4, 5.0]] }]);
  const [a, b] = r.montage.subtitles;
  assert.ok(a.from >= 0.39 && a.to <= b.from, "no se solapan");
  assert.ok(Math.abs(b.from - 3.3) < 0.01, `la segunda entra con su voz (${b.from})`);
  console.log("✓ dos frases en un clip, repartidas por el silencio más largo");
}

// ── Narración: no pisa el diálogo y usa la duración REAL del audio ──
{
  // E1: clip 5 (20-26) sin diálogo, clip 6 (26-32) con Aeron de 2,28 a 4,26 s, clip 7 (32-38) Malakar desde 0,57 s.
  const m = base({
    clips: [clip("c4", 20), clip("c5", 6), clip("c6", 6), clip("c7", 6)],
    subtitles: [
      { id: "s6", text: "Mientras estas coronas tengan rey, dormirás.", speaker: "Aeron", from: 26, to: 29 },
      { id: "s7", text: "No me encerráis por lo que soy.", speaker: "Malakar", from: 32, to: 38 },
    ],
    narration: [
      { id: "n2", text: "Hace mil años, siete reyes encerraron a Malakar, el dios del Ocaso.", speaker: "narrador", from: 20, to: 26, asset: { url: "x", duration_seconds: 5.15, created_at: "" } },
      { id: "n3", text: "Los guiaba Aeron, rey de Valdoria.", speaker: "narrador", from: 29, to: 32, asset: { url: "y", duration_seconds: 3.24, created_at: "" } },
    ],
  });
  const r = syncVoices(m, [
    { has_audio: true, speech: [[0, 19.5]] },
    { has_audio: true, speech: [] },
    { has_audio: true, speech: [[2.28, 4.26], [4.77, 5.23]] },
    { has_audio: true, speech: [[0.57, 5.5]] },
  ]);
  const [n2, n3] = r.montage.narration;
  assert.ok(Math.abs(n2.to - n2.from - 5.15) < 0.01, "dura lo que su audio real");
  const aeron: [number, number] = [28.28, 31.23];
  const malakar: [number, number] = [32.57, 37.5];
  for (const n of [n2, n3]) {
    for (const [s, e] of [aeron, malakar]) {
      const ov = Math.max(0, Math.min(n.to, e + VOICE_PAUSE_S) - Math.max(n.from, s - VOICE_PAUSE_S));
      if (ov > 0.05) assert.ok(r.conflicts.length > 0, `si pisa el diálogo (${n.id} ${n.from}-${n.to}), se avisa`);
    }
  }
  assert.ok(n2.to + VOICE_PAUSE_S <= n3.from + 1e-6, "las narraciones no se pisan entre sí");
  // Las subtítulos de Aeron ya no empiezan al principio del plano.
  const s6 = r.montage.subtitles.find((s) => s.id === "s6")!;
  assert.ok(s6.from > 28, `Aeron: subtítulo con su voz (${s6.from})`);
  console.log(`✓ narración con duración real, sin pisarse; conflictos: ${r.conflicts.length}`);
}

// ── Narración que cabe en un hueco cercano: se mueve y no hay conflicto ──
{
  const m = base({
    clips: [clip("a", 6), clip("b", 6)],
    subtitles: [{ id: "s", text: "Hola.", speaker: "A", from: 6, to: 12 }],
    narration: [{ id: "n", text: "Una frase de narración.", speaker: "narrador", from: 4, to: 6, asset: { url: "z", duration_seconds: 3, created_at: "" } }],
  });
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech: [[0.4, 2.0]] }]);
  const n = r.montage.narration[0];
  assert.ok(n.to + NARRATION_TAIL_GAP_S <= 6.4 + 1e-6, `acaba antes de que hable A con pausa (${n.to})`);
  assert.equal(r.conflicts.length, 0);
  console.log("✓ la narración se adelanta al hueco libre y deja la pausa antes del diálogo");
}

// ── Avisos: clip sin pista de audio ──
{
  const m = base({ clips: [clip("a", 4)] });
  const r = syncVoices(m, [{ has_audio: false, speech: [] }]);
  assert.ok(r.warnings.some((w) => w.includes("no trae pista de audio")));
  console.log("✓ aviso de clip sin pista de audio");
}

console.log("voice-sync: OK");

// ── Hueco libre más de 3 s antes de su sitio (caso «Los guiaba Aeron.», E1) ──
{
  const m = base({
    clips: [clip("c5", 26), clip("c6", 6)],
    subtitles: [{ id: "s6", text: "Mientras estas coronas tengan rey, dormirás.", speaker: "Aeron", from: 26, to: 32 }],
    narration: [
      { id: "n2", text: "Hace mil años…", speaker: "narrador", from: 20, to: 24.5, asset: { url: "x", duration_seconds: 4.52, created_at: "" } },
      { id: "n3", text: "Los guiaba Aeron.", speaker: "narrador", from: 30, to: 31.6, asset: { url: "y", duration_seconds: 1.62, created_at: "" } },
    ],
  });
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech: [[2.2, 5.5]] }]);
  const n3 = r.montage.narration.find((n) => n.id === "n3")!;
  assert.equal(r.conflicts.length, 0, r.conflicts.join(" "));
  assert.ok(n3.to + NARRATION_TAIL_GAP_S <= 28.2 + 1e-6, `acaba antes de Aeron con 0,8 s de silencio (${n3.from}-${n3.to})`);
  console.log("✓ la narración busca hueco hasta 6 s antes de su sitio");
}

// ── Subtítulo con su plano: sigue a SU clip aunque su tiempo guardado sea viejo (E1, 22-12-2026) ──
{
  // Se ralentizó el plano anterior: el clip de Aeron pasa a 27,5-33,5 y el subtítulo de Malakar
  // conserva su tiempo viejo (32,6), que ya cae dentro del clip de Aeron.
  const m = base({
    clips: [{ ...clip("c5", 6), speed: 0.8 }, clip("c6", 6), clip("c7", 6)],
    subtitles: [
      { id: "a", shot_id: "c6", text: "Mientras estas coronas tengan rey, dormirás.", speaker: "Aeron", from: 27.9, to: 31.55 },
      { id: "m", shot_id: "c7", text: "No me encerráis por lo que soy. Me encerráis por lo que sabéis.", speaker: "Malakar", from: 4.1, to: 9.2 },
    ],
  });
  // Lo reubica respecto a SU clip: Malakar habla de 0,6 a 5,5 s dentro de c7 (que empieza en 13,5).
  m.subtitles[1].from = 12.6;
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech: [[1.9, 4.3], [4.5, 5.55]] }, { has_audio: true, speech: [[0.6, 5.5]] }]);
  const a = r.montage.subtitles.find((s) => s.id === "a")!;
  const mk = r.montage.subtitles.find((s) => s.id === "m")!;
  assert.ok(Math.abs(a.from - 9.3) < 0.01 && a.to >= 13.4, `Aeron se queda con toda su voz (${a.from}-${a.to})`);
  assert.ok(Math.abs(mk.from - 14.0) < 0.01 && mk.to >= 18.9, `Malakar va con la voz de su clip (${mk.from}-${mk.to})`);
  console.log("✓ el subtítulo sigue a su plano aunque cambien recortes o velocidades");
}

// ── Con transcripción: un efecto antes de la frase no adelanta el subtítulo (E1 «El despertar…», 22-12-2026) ──
{
  // Plano 4 (18-23 s): ruido a 0,3-1,1 (transcripción vacía), Dani dice «Elena.» a 2,3 y la pregunta a 3,7.
  const m = base({
    clips: [clip("a", 18), clip("b", 5)],
    subtitles: [{ id: "d", shot_id: "b", text: "Elena… ¿eso es lo que creo que es?", speaker: "Dani", from: 18, to: 23 }],
  });
  const r = syncVoices(m, [
    { has_audio: true, speech: [] },
    { has_audio: true, speech: [[0.3, 1.1], [2.3, 2.7], [3.7, 4.7]], texts: ["", "Elena.", "¿Eso es lo que creo que es?"] },
  ]);
  const s = r.montage.subtitles[0];
  assert.ok(Math.abs(s.from - 20.2) < 0.01, `entra con «Elena», no con el ruido (${s.from})`);
  assert.ok(s.to >= 22.7 && s.to <= 23, `sale al acabar la pregunta (${s.to})`);
  console.log("✓ con transcripción, el ruido previo no adelanta el subtítulo");
}

// ── Con transcripción: dos frases en un clip, cada una donde se oye su texto ──
{
  // Plano 6 (30-38 s): ruido a 1,1; «Se ha ido.» a 3,2; Elena a 5,2 y 6,6.
  const m = base({
    clips: [clip("a", 30), clip("b", 8)],
    subtitles: [
      { id: "d", shot_id: "b", text: "Se ha ido.", speaker: "Dani", from: 30, to: 34 },
      { id: "e", shot_id: "b", text: "Se ha cortado de golpe. Como si alguien colgara.", speaker: "Elena", from: 34, to: 38 },
    ],
  });
  const r = syncVoices(m, [
    { has_audio: true, speech: [] },
    { has_audio: true, speech: [[1.1, 1.3], [3.2, 3.5], [5.2, 6.0], [6.6, 7.4]], texts: ["", "Se ha ido.", "Se ha cortado de golpe.", "Como si alguien colgara."] },
  ]);
  const [d, e] = r.montage.subtitles;
  assert.ok(Math.abs(d.from - 33.1) < 0.01, `«Se ha ido» entra a 33,1 (${d.from})`);
  assert.ok(d.to <= e.from, "no se solapan");
  assert.ok(Math.abs(e.from - 35.1) < 0.01 && e.to >= 37.4, `Elena entra con su voz y dura hasta «colgara» (${e.from}-${e.to})`);
  console.log("✓ con transcripción, cada frase va donde se oye su texto");
}

// ── Coincidencia de texto tolerante a tildes, signos y palabras partidas ──
{
  const { textMatch } = await import("@/lib/montage/voice-sync");
  assert.equal(textMatch("¿Eso es lo que creo que es?", "Elena… ¿eso es lo que creo que es?"), 1);
  assert.equal(textMatch("", "lo que sea"), 0);
  assert.ok(textMatch("Mil cuatrocientos veinte", "Banda estrecha. Mil cuatrocientos veinte: la frecuencia del hidrógeno.") === 1);
  assert.ok(textMatch("hidrogeno", "la frecuencia del hidrógeno") === 1, "sin tildes");
  console.log("✓ coincidencia de texto tolerante");
}

// ── Varias frases en un mismo tramo transcrito (E1, clip 7, 24-12-2026): cada una sale, en orden y sin pisarse ──
{
  const m = base({
    clips: [clip("a", 52), clip("b", 10)],
    subtitles: [
      { id: "s1", shot_id: "b", text: "¡Baila! ¡Ha vuelto a bailar!", speaker: "Bibo", from: 52, to: 62 },
      { id: "s2", shot_id: "b", text: "Ni una palabra del guante. A nadie.", speaker: "Elian", from: 52, to: 62 },
      { id: "s3", shot_id: "b", text: "Mis orejas son una tumba.", speaker: "Bibo", from: 52, to: 62 },
    ],
  });
  // Antes: el tramo 0,3-4,8 iba entero a la 2.ª frase y la 1.ª se quedaba «sin reconocer», aplastada.
  const a = { has_audio: true, speech: [[0.3, 4.8], [5.8, 7.4]] as [number, number][], texts: ["¡Baila! Ha vuelto a bailar. Ni una palabra del guante, a nadie.", "Mis orejas son una tumba."], voiced: [[0.3, 2.4], [2.9, 4.8], [5.8, 7.4]] as [number, number][] };
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, a]);
  const [x, y, z] = r.montage.subtitles;
  assert.ok(!r.warnings.some((w) => /no se reconoce/.test(w)), r.warnings.join(" | "));
  assert.ok(x.from - 52 < 0.5 && x.to - 52 <= 3.0, `«¡Baila!» al principio (${x.from - 52}-${x.to - 52})`);
  assert.ok(y.from >= x.to && y.from - 52 >= 1.5 && y.from - 52 <= 3.2, `«Ni una palabra» detrás (${y.from - 52})`);
  assert.ok(z.from >= y.to && Math.abs(z.from - 52 - 5.7) < 0.2, `«Mis orejas» con su voz (${z.from - 52})`);
  console.log("✓ varias frases en un mismo tramo: palabra a palabra, en orden y sin pisarse");
}

// ── Corte por las pausas reales (E1, clip 2, voz aislada, 24-12-2026): una frase lenta no se come la siguiente ──
{
  const m = base({
    clips: [clip("a", 20), clip("b", 10)],
    subtitles: [
      { id: "s1", shot_id: "b", text: "Todo lo que fuimos tiene que caber aquí.", speaker: "Elian", from: 20, to: 30 },
      { id: "s2", shot_id: "b", text: "¿Qué… soy?", speaker: "MATER", from: 20, to: 30 },
      { id: "s3", shot_id: "b", text: "Eres nuestra memoria.", speaker: "Elian", from: 20, to: 30 },
    ],
  });
  const voiced: [number, number][] = [[2.09, 4.133], [5.224, 5.317], [6.084, 6.536], [7.233, 8.51]];
  const a = { has_audio: true, speech: [[2.09, 8.51]] as [number, number][], texts: ["Todo lo que fuimos tiene que caber aquí. ¿Qué soy? Eres nuestra memoria."], voiced };
  const [x, y, z] = syncVoices(m, [{ has_audio: true, speech: [] }, a]).montage.subtitles;
  const v = (s: { voice_from?: number | null; voice_to?: number | null }) => [+(s.voice_from! - 20).toFixed(2), +(s.voice_to! - 20).toFixed(2)];
  assert.deepEqual(v(x), [2.09, 4.13], "1.ª frase = su trozo de voz");
  assert.deepEqual(v(y), [5.22, 6.54], "«¿Qué… soy?» = sus dos trozos, con la pausa");
  assert.deepEqual(v(z), [7.23, 8.51], "«Eres nuestra memoria» empieza con su voz, no antes");
  assert.ok(y.to <= z.from && x.to <= y.from, "sin pisarse");
  console.log("✓ el corte entre frases cae en las pausas reales de la voz");
}

// ── Una exclamación que el transcriptor deja vacía ocupa su hueco de voz entre las frases encontradas ──
{
  const m = base({
    clips: [clip("a", 10), clip("b", 10)],
    subtitles: [
      { id: "p1", shot_id: "b", text: "Prométeme que conservarás lo que somos.", speaker: "Adrián", from: 10, to: 20 },
      { id: "p2", shot_id: "b", text: "¡Eternamente!", speaker: "MATER", from: 10, to: 20 },
      { id: "p3", shot_id: "b", text: "Gracias.", speaker: "Adrián", from: 10, to: 20 },
    ],
  });
  const a = { has_audio: true, speech: [[2, 4.5], [5.2, 6.4], [7.5, 8.2]] as [number, number][], texts: ["Prométeme que conservarás lo que somos.", "", "Gracias."] };
  const r = syncVoices(m, [{ has_audio: true, speech: [] }, a]);
  const mid = r.montage.subtitles.find((s) => s.id === "p2")!;
  assert.ok(Math.abs(mid.from - 10 - 5.1) < 0.15, `«¡Eternamente!» en su hueco de voz (${mid.from - 10})`);
  console.log("✓ la exclamación sin transcribir va a su hueco de voz");
}

// ── Con transcripción vacía en todo el clip: se queda como sin transcripción (no empeora) ──
{
  const m = base({
    clips: [clip("a", 93), clip("b", 6)],
    subtitles: [{ id: "h", shot_id: "b", text: "¡Ha vuelto!", speaker: "Dani", from: 93, to: 99 }],
  });
  const speech: [number, number][] = [[1.6, 2.0], [2.4, 3.0]];
  const plain = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech }]).montage.subtitles[0];
  const empty = syncVoices(m, [{ has_audio: true, speech: [] }, { has_audio: true, speech, texts: ["", ""] }]).montage.subtitles[0];
  assert.deepEqual([empty.from, empty.to], [plain.from, plain.to], "igual que con la envolvente");
  console.log("✓ sin ninguna frase reconocida, el subtítulo queda como con la envolvente");
}
