// Doblaje · utilidades puras: idiomas de XTTS-v2, duración y sílabas, similitud entre lo oído y el texto,
// variante de reintento (comas entre trozos cortos), veredicto y decisión de la toma, filtro de limpieza y
// voz de cada frase. Sin red. Ver docs/doblaje-y-voces.md (prueba F0, 24-12-2026).
// Ejecutar: node --no-warnings scripts/r2v-tests/dub-text.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const T = await import("@/lib/dub/text");
const V = await import("@/lib/dub/voice-take");
import type { Character, DialogueLine } from "@/lib/types";

// Idiomas.
{
  assert.equal(T.canonicalLang("fr-fr"), "fr-FR");
  assert.equal(T.canonicalLang("pt_br"), "pt-BR");
  assert.equal(T.canonicalLang("no es un idioma!"), null);
  assert.ok(T.isXttsLanguage("fr-FR") && T.isXttsLanguage("en-US") && T.isXttsLanguage("zh-CN") && T.isXttsLanguage("ja"));
  assert.equal(T.isXttsLanguage("sv-SE"), false, "sueco: XTTS no lo habla (xttsLanguage cae a inglés)");
  assert.equal(T.isXttsLanguage("ca-ES"), false);
  assert.equal(T.baseLang("es-ES"), "es");
  console.log("✓ idiomas: canónico, base y los de XTTS-v2");
}

// Duración de la frase original y sílabas.
{
  const measured = { text: "Pas un mot", kind: "dialogue" as const, timing: { clip_url: "c", start: 1.2, end: 3.05, source: "voice" as const } };
  assert.equal(T.lineSeconds(measured), 1.85, "medida en la voz aislada");
  assert.equal(T.lineSeconds({ text: "uno dos tres cuatro cinco", kind: "dialogue", timing: null }), 2, "5 palabras / 2,5 por segundo");
  assert.equal(T.lineSeconds({ text: "uno dos tres cuatro", kind: "narration", timing: null }), 2, "narración: 2 palabras/s");
  assert.equal(T.lineSeconds({ text: "¡Ya!", kind: "dialogue", timing: null }), 0.8, "mínimo 0,8 s");
  assert.equal(T.countSyllables("Ni una palabra del guante"), 9);
  assert.equal(T.countSyllables(""), 0);
  console.log("✓ segundos (medidos o estimados) y sílabas aproximadas");
}

// Similitud de palabras normalizadas.
{
  assert.equal(T.textSimilarity("Pas un mot sur le gant, à personne.", "pas un mot sur le gant a personne"), 1, "acentos y puntuación no cuentan");
  const eaten = T.textSimilarity("Pas un mot sur le gant, à personne. Tu m'entends ?", "Pas un mot sur le gant, à personne.");
  assert.ok(eaten < T.DUB_TAKE_MIN_SIMILARITY && eaten > 0.6, `se come la segunda oración: ${eaten}`);
  const repeated = T.textSimilarity("Viens ici.", "Viens ici. Viens ici. Viens ici, viens ici.");
  assert.ok(repeated < T.DUB_TAKE_MIN_SIMILARITY, `repite la frase: ${repeated}`);
  assert.equal(T.textSimilarity("Bonjour", ""), 0);
  assert.equal(T.textSimilarity("", ""), 1);
  console.log("✓ similitud: penaliza palabras de más y de menos, ignora acentos y puntuación");
}

// Variante del reintento.
{
  assert.equal(T.retryVariant("Pas un mot sur le gant. À personne."), "Pas un mot sur le gant, à personne.");
  assert.equal(T.retryVariant("Dani… ven a ver esto."), "Dani, ven a ver esto.");
  assert.equal(T.retryVariant("Bibo. Viens ici.", ["Bibo"]), "Bibo, viens ici.");
  assert.equal(T.retryVariant("Écoute. Elian arrive.", ["Elian"]), "Écoute, Elian arrive.", "nombre propio: conserva la mayúscula");
  assert.equal(T.retryVariant("Où est-il ? Je ne le vois pas."), "Où est-il ? Je ne le vois pas.", "tras una pregunta no se une");
  assert.equal(
    T.retryVariant("Nous devons partir avant que la nuit tombe sur la vallée. Les gardes changent de poste à minuit."),
    "Nous devons partir avant que la nuit tombe sur la vallée. Les gardes changent de poste à minuit.",
    "oraciones largas: se quedan con su punto",
  );
  assert.equal(T.retryVariant("Bonjour."), "Bonjour.");
  console.log("✓ reintento: comas entre trozos cortos, sin tocar preguntas ni oraciones largas");
}

// Veredicto y decisión de la toma.
{
  const good = T.judgeTake({ text: "Pas un mot sur le gant, à personne.", heard: "Pas un mot sur le gant à personne.", duration: 2.1, originalSeconds: 2 });
  assert.equal(good.ok, true);
  const filler = T.judgeTake({ text: "Viens.", heard: "Viens.", duration: 19, originalSeconds: 1 });
  assert.equal(filler.ok, false, "relleno de 18 s sin palabras");
  assert.match(filler.reason!, /relleno/);
  const wrong = T.judgeTake({ text: "Pas un mot sur le gant, à personne.", heard: "Pas un mot.", duration: 1, originalSeconds: 2 });
  assert.equal(wrong.ok, false);

  assert.deepEqual(V.decideTake({ verdict: null, attempt: 1, dubText: "a", currentText: "a" }), { action: "accept" }, "sin transcripción: se acepta");
  assert.deepEqual(V.decideTake({ verdict: good, attempt: 2, dubText: "a", currentText: "a" }), { action: "accept" });
  assert.deepEqual(
    V.decideTake({ verdict: wrong, attempt: 1, dubText: "Pas un mot sur le gant. À personne.", currentText: "Pas un mot sur le gant. À personne." }),
    { action: "retry", prompt: "Pas un mot sur le gant, à personne." },
  );
  assert.deepEqual(V.decideTake({ verdict: wrong, attempt: 2, dubText: "x", currentText: "x" }), { action: "fail" }, "segundo intento: falla");
  assert.deepEqual(V.decideTake({ verdict: wrong, attempt: 1, dubText: "x", currentText: "y" }), { action: "fail" }, "el texto cambió: no se reintenta una toma vieja");
  console.log("✓ veredicto (texto y relleno) y decisión: aceptar, UN reintento, fallar");
}

// Limpieza con ffmpeg y nombre en S3.
{
  const args = V.cleanTakeArgs("/tmp/in", "/tmp/out.mp3");
  assert.equal(args[args.indexOf("-af") + 1], "silenceremove=start_periods=1:start_threshold=-45dB,silenceremove=stop_periods=-1:stop_duration=0.3:stop_threshold=-42dB");
  assert.equal(V.dubTakeFilename("fr-FR", "line_1", "job/../x"), "dub-fr-FR-line_1-jobx.mp3");
  assert.equal(V.readDubPayload({ payload: { prompt: "Hola" }, target: { entity: "line_dub", id: "l", slot: "fr-FR" } } as never).language_code, "fr-FR");
  assert.equal(V.readDubPayload({ payload: { prompt: "Hola" } } as never).dub_text, "Hola", "sin dub_text: el prompt");
  console.log("✓ filtro de limpieza, nombre de la toma y payload");
}

// Voz de cada frase y estado.
{
  const ch = (o: Partial<Character>) => ({ id: o.name!, series_id: "s", kind: "character", ...o }) as Character;
  const chars = [
    ch({ name: "Bibo", voice: { reference_url: "https://x/bibo-ref.mp3", sample_url: "https://x/bibo-full.mp3" } as never }),
    ch({ name: "Elian", voice: null }),
    ch({ name: "Narrador", kind: "narrator", voice: { reference_url: "https://x/n-ref.mp3", sample_url: "https://x/n-full.mp3" } as never }),
  ];
  const line = (o: Partial<DialogueLine>) => ({ kind: "dialogue", character_id: null, speaker: null, ...o }) as DialogueLine;
  assert.deepEqual(T.dubVoiceSample(line({ character_id: "Bibo" }), chars), { url: "https://x/bibo-ref.mp3", character: chars[0] }, "diálogo: el recorte de referencia");
  assert.equal((T.dubVoiceSample(line({ speaker: "bibo" }), chars) as { url: string }).url, "https://x/bibo-ref.mp3", "por el nombre del hablante");
  assert.equal((T.dubVoiceSample(line({ kind: "narration" }), chars) as { url: string }).url, "https://x/n-full.mp3", "narración: muestra completa");
  assert.match((T.dubVoiceSample(line({ character_id: "Elian" }), chars) as { error: string }).error, /Elian no tiene voz/);
  assert.match((T.dubVoiceSample(line({ speaker: "MATER" }), chars) as { error: string }).error, /MATER/);

  const voiced = { text: "Viens.", voiced_text: "Viens.", audio_url: "a.mp3", status: "voiced" as const };
  assert.equal(T.takeIsCurrent(voiced), true);
  assert.equal(T.takeIsCurrent({ ...voiced, text: "Viens ici." }), false, "cambió el texto: toma vieja");
  assert.equal(T.dubLineState({ ...voiced, text: "Viens ici." }, false), "stale_take");
  assert.equal(T.dubLineState({ text: "Viens.", status: "voicing" }, false), "failed", "voicing sin job: falló en el proveedor");
  assert.equal(T.dubLineState({ text: "Viens.", status: "voicing" }, true), "voicing");
  assert.equal(T.dubLineState(undefined, false), "untranslated");
  assert.equal(T.translationIsStale({ text: "Nuevo" }, { text: "x", source_text: "Viejo", status: "text" }), true);
  assert.equal(T.translationIsStale({ text: "Nuevo" }, { text: "x", source_text: "Viejo", edited: true, status: "text" }), false, "editada: no caduca sola");
  const counts = T.countDub(
    [
      { id: "1", text: "a", translations: { fr: voiced } },
      { id: "2", text: "b", translations: { fr: { text: "b", status: "failed" } } },
      { id: "3", text: "c" },
      { id: "4", text: "…" },
    ] as never,
    "fr",
    new Map(),
  );
  assert.deepEqual([counts.lines, counts.translated, counts.voiced, counts.failed, counts.pending_voice], [3, 2, 1, 1, 1], "«…» no es una frase");
  assert.equal(T.dubStatusFromCounts(counts), "failed");
  assert.equal(T.dubStatusFromCounts({ ...counts, voicing: 1 }), "voicing");
  assert.equal(T.dubStatusFromCounts({ ...counts, voiced: 3, failed: 0 }), "voiced");
  console.log("✓ voz de cada frase (personaje, hablante, narrador) y estado de la toma");
}

// Coste de las voces.
assert.equal(T.DUB_VOICE_COST_PER_LINE, 0.003);
console.log("dub-text: OK");
