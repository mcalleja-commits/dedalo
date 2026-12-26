// ESCENA MONTADA (rama v5_escena_montada, 26-12-2026, «como Buzzy o WaveSpeed»): una generación por escena con
// sus planos dentro. El prompt describe la escena, las referencias, el estilo y el eje, los planos con su
// encuadre, su acción y la frase de quien habla, y al final lo técnico (cortes, sonido sin música, sin
// subtítulos). Y los avisos del planificador para este tipo de clip. Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/scene-prompt.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { DialogueLine, Shot } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;

const { compileShot, clipKindFor, SCENE_PROMPT_MAX_WORDS } = await import("@/lib/r2v/compiler");
const { buzzyShotWarnings } = await import("@/lib/director/tool-groups/shots");
const { makeGraph, makeShot, makeLine, maria, beekeeper, node } = await import("./_fixtures");

const SEEDANCE_WIRO = "seedance_25_vulcano_wiro";
const graphOf = (shots: Shot[], lines: DialogueLine[] = []) => {
  const g = makeGraph({ shots, lines });
  return { ...g, series: { ...g.series, production_settings: { ...(g.series.production_settings as object), prompt_style: null } as never } };
};

// Solo `clip_kind: "scene"` es escena montada; los planos antiguos son plano a plano.
{
  assert.equal(clipKindFor({ clip_kind: "scene" }), "scene");
  assert.equal(clipKindFor({ clip_kind: null }), "shot");
  assert.equal(clipKindFor({}), "shot");
}

// Estructura: escena → referencias → estilo y eje → planos con su frase → lo técnico.
{
  const shot = makeShot({
    clip_kind: "scene",
    duration_seconds: 10,
    description: "En el @apiary al atardecer: @maria, a la izquierda, sostiene el ahumador; @beekeeper la mira desde la derecha.",
    location_id: "loc_apiary",
    character_ids: [maria.id, beekeeper.id],
    camera_motion: null,
    axis: "La cámara al sur de las colmenas; @maria a la izquierda, @beekeeper a la derecha.",
    timeline: [
      { from: 0, to: 3, shot: "Wide shot, three-quarter angle, static", action: "@maria levanta el ahumador junto a la colmena." },
      { from: 3, to: 6.5, shot: "Close-up of @maria, static", action: "@maria sonríe y le dice la frase." },
      { from: 6.5, to: 10, shot: "Medium shot of @beekeeper, slow push-in", action: "@beekeeper asiente despacio." },
    ],
    last_frame_context: "@beekeeper a la derecha, asintiendo; @maria fuera de cuadro.",
  });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel." });
  const graph = graphOf([shot], [line]);
  const c = compileShot({ graph, node, shot, lines: [line], modelId: SEEDANCE_WIRO });
  const p = c.prompt;
  const at = (re: RegExp) => p.search(re);

  assert.match(p, /^Scene: En el .*Only Maria and Beekeeper appear, each one once\.$/m, "la escena primero, con quién sale");
  assert.match(p, /is Maria: the same face, hair, build and outfit\./, "una línea de uso por referencia");
  assert.match(p, /is Apiary: the same place, layout and materials; each shot sees only the part it needs\./);
  assert.match(p, /Pose, expression and light come from each shot\./);
  assert.match(p, /^Axis: La cámara al sur .*Keep it in every shot\.$/m, "el eje, en todos los planos");
  assert.match(p, /^Shot 1 \(0-3 s\): Wide shot, three-quarter angle, static\. Maria levanta el ahumador junto a la colmena\.$/m, "en los planos, solo el nombre");
  assert.match(p, /^Shot 2 \(3-6\.5 s\): Close-up of Maria, static\. Maria sonríe y le dice la frase\. Maria says: "Mira cuánta miel\."$/m, "la frase dentro de su plano");
  assert.match(p, /^Shot 3 \(6\.5-10 s\): Medium shot of Beekeeper, slow push-in\. Beekeeper asiente despacio\.$/m);
  assert.match(p, /^End: Beekeeper a la derecha/m);
  assert.match(p, /Dialogue spoken in Spanish( from Spain)?, word for word/);
  assert.match(p, /Beekeeper does not speak\./);
  assert.match(p, /^Editing: 3 shots with hard cuts at the times above; every shot a different size or angle; the same place, positions, props, wardrobe and light in every shot\.$/m);
  assert.match(p, /no music\./);
  assert.match(p, /^No subtitles, no on-screen text, no logos\.$/m);
  assert.ok(!/One continuous shot/.test(p), "no pide una toma continua");
  assert.ok(!/^Camera:/m.test(p), "la cámara va en cada plano");
  assert.ok(at(/^Scene:/m) < at(/is Maria:/) && at(/is Maria:/) < at(/^Axis:/m) && at(/^Axis:/m) < at(/^Shot 1/m) && at(/^Shot 3/m) < at(/^Editing:/m), "orden: escena, referencias, eje, planos, técnico");
  const words = p.split(/\s+/).length;
  assert.ok(words < SCENE_PROMPT_MAX_WORDS, `corto (${words} palabras)`);
  assert.equal(c.line_timings?.length, 1, "la frase conserva su turno para los subtítulos");
  assert.ok(c.line_timings![0].start >= 3 && c.line_timings![0].start < 6.5, "turno dentro del plano 2");
  assert.equal((c.payload.reference_images as unknown[]).length >= 2, true, "las referencias viajan igual");
}

// Avisos de la escena: un solo plano, sin encuadre, dos encuadres iguales, plano demasiado corto.
{
  const shot = makeShot({
    clip_kind: "scene",
    duration_seconds: 6,
    description: "En el @apiary: @maria trabaja.",
    timeline: [
      { from: 0, to: 1, shot: "Close-up of @maria", action: "@maria mira." },
      { from: 1, to: 3, shot: "Close-up of @maria", action: "@maria sonríe." },
      { from: 3, to: 6, action: "@maria se gira." },
    ],
  });
  const c = compileShot({ graph: graphOf([shot]), node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(c.warnings.some((w) => /Plano 1 de la escena dura 1 s/.test(w)), "plano demasiado corto");
  assert.ok(c.warnings.some((w) => /Planos 1 y 2 de la escena con el mismo encuadre/.test(w)), "encuadres iguales seguidos");
  assert.ok(c.warnings.some((w) => /Plano 3 de la escena sin encuadre/.test(w)), "plano sin encuadre");
}

// Lo que solo sale en un plano (un objeto en un detalle) también lleva su ficha.
{
  const shot = makeShot({
    clip_kind: "scene",
    duration_seconds: 6,
    description: "En el @apiary: @maria trabaja junto a la colmena.",
    timeline: [
      { from: 0, to: 3, shot: "Medium shot of @maria, static", action: "@maria levanta la tapa." },
      { from: 3, to: 6, shot: "Insert of @smoker, static", action: "El @smoker humea sobre la tapa." },
    ],
  });
  const c = compileShot({ graph: graphOf([shot]), node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.match(c.prompt, /is Smoker: the same shape/, "el objeto del detalle va como referencia");
  const plain = makeShot({ ...shot, clip_kind: null });
  const c2 = compileShot({ graph: graphOf([plain]), node, shot: plain, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(!/is Smoker:/.test(c2.prompt), "plano a plano: solo lo que nombra la descripción");
}

// Avisos del planificador para una escena montada: la escena admite 50 palabras y no exige cámara.
{
  assert.deepEqual(
    buzzyShotWarnings({ description: "palabra ".repeat(48), axis: "La cámara al sur.", characters: ["Maria"], camera_motion: "word ".repeat(20) }, "Clip 1", "scene"),
    [],
  );
  assert.ok(buzzyShotWarnings({ description: "palabra ".repeat(60), characters: ["Maria"] }, "Clip 1", "scene").some((w) => /la escena tiene 60 palabras/.test(w)));
}

console.log("scene-prompt.test.ts OK");
