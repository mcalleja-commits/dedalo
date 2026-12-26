// Doblaje · traducción: qué frases se traducen (las editadas nunca), entrada y prompt del episodio (segundos,
// sílabas, hablante, escena, frases vecinas, nombres propios, regla de comas de XTTS), parseo de la
// respuesta del LLM y estimación del coste. Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/dub-translate.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;

const D = await import("@/lib/dub/translate");
import type { DialogueLine } from "@/lib/types";

const line = (o: Partial<DialogueLine>) =>
  ({ series_id: "s", node_id: "n1", kind: "dialogue", order_index: 0, status: "pending", cost_usd: 0, created_at: "", ...o }) as DialogueLine;
const lines: DialogueLine[] = [
  line({ id: "l2", shot_id: "sh2", order_index: 0, character_id: "c_elian", speaker: "Elian", text: "Ni una palabra del guante. A nadie.", timing: { clip_url: "c", start: 0.4, end: 2.6, source: "voice" } }),
  line({ id: "l1", shot_id: "sh1", order_index: 0, character_id: "c_bibo", speaker: "Bibo", text: "¿Lo has visto, Elian?", direction: "susurrando" }),
  line({ id: "l3", shot_id: "sh2", order_index: 1, character_id: "c_bibo", speaker: "Bibo", text: "Te lo juro.", translations: { "fr-FR": { text: "Je te le jure.", edited: true, status: "text" } } }),
  line({ id: "l4", shot_id: "sh3", order_index: 0, kind: "narration", speaker: "Narrador", text: "Aquella noche, nadie durmió en Breval." }),
  line({ id: "l5", shot_id: "sh3", order_index: 1, speaker: "Bibo", text: "…" }),
];
const input = D.buildDubPromptInput({
  series: { title: "El arca de los creadores", language: "es-ES" },
  node: {
    code: "E1",
    title: "El guante",
    script_doc: { logline: "Bibo encuentra un guante que brilla.", scenes: [{ id: "S1", heading: "INT. TALLER — NOCHE", objective: "esconder el guante", conflict: "MATER vigila" }] } as never,
    montage: { titles: [{ id: "t1", text: "BREVAL · ESA MISMA NOCHE", from: 0, to: 3, kind: "place_time" }], title_translations: null } as never,
  },
  lang: "fr-FR",
  lines,
  shots: [
    { id: "sh1", order_index: 0, scene_id: "S1" },
    { id: "sh2", order_index: 1, scene_id: "S1" },
    { id: "sh3", order_index: 2, scene_id: null },
  ],
  characters: [
    { id: "c_bibo", name: "Bibo", kind: "character", personality: "niño curioso, habla deprisa" },
    { id: "c_elian", name: "Elian", kind: "character", personality: "hermano mayor, seco" },
  ],
  locations: [{ name: "Breval" }],
});

// Entrada: orden en que suenan, qué se traduce y qué va de contexto.
{
  assert.deepEqual(input.lines.map((l) => l.line_id), ["l1", "l2", "l3", "l4"], "orden de plano y de frase; «…» fuera");
  assert.deepEqual(input.lines.map((l) => l.translate), [true, true, false, true], "la editada no se traduce");
  assert.equal(input.lines[2].fixed, "Je te le jure.");
  assert.equal(input.lines[1].seconds, 2.2, "segundos medidos en la voz aislada");
  assert.equal(input.lines[0].direction, "susurrando");
  assert.equal(input.lines[3].speaker, "Narrador");
  assert.ok(input.names.includes("Breval") && input.names.includes("Elian"));
  assert.deepEqual(input.titles, [{ key: "T1", id: "t1", text: "BREVAL · ESA MISMA NOCHE" }]);
  console.log("✓ entrada del episodio: orden, editadas como contexto, segundos, rótulos");
}

// needsTranslation.
{
  assert.equal(D.needsTranslation({ text: "a" }, undefined), true);
  assert.equal(D.needsTranslation({ text: "a" }, { text: "x", source_text: "a", status: "text" }), false);
  assert.equal(D.needsTranslation({ text: "a" }, { text: "x", source_text: "a", status: "text" }, true), true, "retranslate");
  assert.equal(D.needsTranslation({ text: "b" }, { text: "x", source_text: "a", status: "voiced" }), true, "cambió la frase original");
  assert.equal(D.needsTranslation({ text: "b" }, { text: "x", source_text: "a", edited: true, status: "text" }, true), false, "editada: nunca");
  console.log("✓ qué se traduce: falta, vieja o retranslate; editadas nunca");
}

// Prompt.
{
  const { system, user } = D.buildTranslationPrompt(input);
  assert.match(system, /FIT THE TIME/);
  assert.match(system, /PROPER NAMES/);
  assert.match(system, /Do not add or remove/);
  assert.match(system, /Pas un mot sur le gant, à personne\./, "regla de comas de XTTS con su ejemplo");
  assert.match(user, /from [^\n]*Spanish[^\n]* \[es-ES\] into French[^\n]* \[fr-FR\]/, "nombre del idioma según el ICU de Node");
  assert.match(user, /L2 \[TRANSLATE\] Elian · 2\.2 s · ~\d+ syllables/);
  assert.match(user, /L1 \[TRANSLATE\] Bibo · .* · direction: susurrando/);
  assert.match(user, /L3 \[CONTEXT\] .*\n   "Te lo juro\." → "Je te le jure\."/);
  assert.match(user, /SCENE S1 · INT\. TALLER — NOCHE \(esconder el guante \/ MATER vigila\)/);
  assert.match(user, /- Bibo: niño curioso/);
  assert.match(user, /Narrador \(voice-over narration\)/);
  assert.match(user, /T1 "BREVAL · ESA MISMA NOCHE"/);
  assert.match(user, /Proper names \(keep exactly as written\): .*Breval/);
  console.log("✓ prompt: reglas, segundos y sílabas, hablante y personalidad, escena, contexto y rótulos");
}

// Respuesta del LLM.
{
  const r = D.parseTranslationResponse(
    'Voilà :\n```json\n{"lines": {"L1": "« Tu l\'as vu, Elian ? »", "L2": "Pas un mot sur le gant, à personne.", "L4": "  "}, "titles": {"T1": "BREVAL · CETTE MÊME NUIT"}}\n```',
    input,
  );
  assert.equal(r.lines.get("l1"), "Tu l'as vu, Elian ?", "sin comillas de alrededor");
  assert.equal(r.lines.get("l2"), "Pas un mot sur le gant, à personne.");
  assert.equal(r.lines.has("l3"), false, "la de contexto no se devuelve");
  assert.deepEqual(r.missing, ["L4"], "vacía = falta");
  assert.equal(r.titles.get("t1"), "BREVAL · CETTE MÊME NUIT");
  const list = D.parseTranslationResponse('{"lines": [{"key": "L1", "text": "[whispers] Tu l\'as vu ?"}], "titles": []}', input);
  assert.equal(list.lines.get("l1"), "Tu l'as vu ?", "lista y sin acotaciones");
  assert.deepEqual(list.missing, ["L2", "L4", "T1"]);
  assert.deepEqual(D.parseTranslationResponse("no hay json", input).missing.length, 4);
  console.log("✓ respuesta: JSON con texto alrededor, lista, comillas y acotaciones fuera, las que faltan");
}

// Coste.
{
  const c = D.estimateTranslationCost(input);
  assert.ok(c > 0.005 && c < 0.05, `episodio pequeño: céntimos (${c})`);
  const big = { ...input, lines: Array.from({ length: 20 }, (_, k) => ({ ...input.lines[0], key: `L${k + 1}`, line_id: `x${k}` })) };
  const cb = D.estimateTranslationCost(big);
  assert.ok(cb > c && cb < 0.12, `episodio de 20 frases: ~0,05 $ (${cb})`);
  const none = { ...input, lines: input.lines.map((l) => ({ ...l, translate: false })), titles: [] };
  assert.equal(D.estimateTranslationCost(none), 0, "nada que traducir: gratis");
  console.log(`✓ coste estimado: ${c.toFixed(4)} $ (4 frases), ${cb.toFixed(4)} $ (20 frases)`);
}

// Sin LLM (modo demo): translateEpisode no llama a nadie y lo dice.
{
  const fakeRepo = { listLines: async () => { throw new Error("no debería escribir"); } } as never;
  const r = await D.translateEpisode(fakeRepo, "s", "fr-FR", { node: { id: "n1", code: "E1" } as never, input });
  assert.match(r.error ?? "", /no hay LLM/);
  assert.equal(r.translated, 0);
  console.log("✓ sin LLM: error claro, sin escribir nada");
}

console.log("dub-translate: OK");
