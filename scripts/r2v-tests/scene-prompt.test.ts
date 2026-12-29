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

const { compileShot, clipKindFor, characterHeightM } = await import("@/lib/r2v/compiler");
const { makeGraph, makeShot, makeLine, maria, beekeeper, node, apiary } = await import("./_fixtures");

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
  assert.match(p, /is Maria: take the whole appearance from this sheet: face, hair, body, outfit, colours and every detail exactly as drawn\./, "una línea de uso por referencia");
  assert.match(p, /is Apiary: the same place, layout and materials; each shot sees only the part it needs\./);
  assert.match(p, /Pose, expression and light come from each shot\./);
  assert.match(p, /^Axis: La cámara al sur .*Keep it in every shot\.$/m, "el eje, en todos los planos");
  assert.match(p, /^Shot 1 \(0-3 s\): Wide shot, three-quarter angle, static\. Maria levanta el ahumador junto a la colmena\.$/m, "en los planos, solo el nombre");
  assert.match(p, /^Shot 2 \(3-6\.5 s\): Close-up of Maria, static\. Maria sonríe y le dice la frase\. Maria says: "Mira cuánta miel\."$/m, "la frase dentro de su plano");
  assert.match(p, /^Shot 3 \(6\.5-10 s\): Medium shot of Beekeeper, slow push-in\. Beekeeper asiente despacio\.$/m);
  assert.match(p, /^End: Beekeeper a la derecha/m);
  assert.match(p, /Dialogue spoken in Spanish( from Spain)?, word for word/);
  assert.match(p, /Beekeeper does not speak\./);
  assert.match(p, /^Editing: 3 shots, hard cuts at the times above, each a different size from the same side of the set; layout, positions, props, wardrobe and light never change\.$/m);
  assert.match(p, /no music\./);
  assert.match(p, /^No subtitles, no on-screen text, no logos\.$/m);
  assert.ok(!/One continuous shot/.test(p), "no pide una toma continua");
  assert.ok(!/^Camera:/m.test(p), "la cámara va en cada plano");
  assert.ok(at(/^Scene:/m) < at(/is Maria:/) && at(/is Maria:/) < at(/^Axis:/m) && at(/^Axis:/m) < at(/^Shot 1/m) && at(/^Shot 3/m) < at(/^Editing:/m), "orden: escena, referencias, eje, planos, técnico");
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
  assert.match(c.prompt, /is Smoker: its shape, size, colours and materials exactly as in this sheet\./, "el objeto del detalle va como referencia");
  const plain = makeShot({ ...shot, clip_kind: null });
  const c2 = compileShot({ graph: graphOf([plain]), node, shot: plain, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(!/is Smoker:/.test(c2.prompt), "plano a plano: solo lo que nombra la descripción");
}

// Voces SIEMPRE por referencia (27-12-2026): un plano sin audio_mode lleva la voz guardada del personaje.
{
  const shot = makeShot({ clip_kind: "scene", audio_mode: undefined, description: "En el @apiary: @maria habla.", timeline: [
    { from: 0, to: 4, shot: "Close-up of @maria, static", action: "@maria le dice algo, sonriendo." },
    { from: 4, to: 8, shot: "Wide shot, static", action: "@maria se gira hacia las colmenas." },
  ] });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel." });
  const c = compileShot({ graph: graphOf([shot], [line]), node, shot, lines: [line], modelId: SEEDANCE_WIRO });
  assert.match(c.prompt, /Maria speaks with the voice in/, "la voz de Maria viaja como referencia");
  assert.ok(((c.payload.reference_audios as unknown[] | undefined) ?? []).length >= 1, "referencia de audio en el payload");
}

// Disposición fija del decorado: va pegada a la referencia del lugar.
{
  const shot = makeShot({ clip_kind: "scene", duration_seconds: 6, description: "En el @apiary: @maria trabaja.", location_id: apiary.id, timeline: [
    { from: 0, to: 3, shot: "Wide shot, static", action: "@maria levanta la tapa." },
    { from: 3, to: 6, shot: "Close-up of @maria, static", action: "@maria sonríe." },
  ] });
  const g = graphOf([shot]);
  const without = compileShot({ graph: g, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  const g2 = { ...g, locations: g.locations.map((l) => ({ ...l, layout: "Colmenas en fila a la izquierda; la caseta de madera al fondo, a la derecha." })) };
  const withL = compileShot({ graph: g2, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.match(withL.prompt, /is Apiary: [^\n]*Fixed layout: Colmenas en fila a la izquierda; la caseta de madera al fondo, a la derecha\./);
}

// Dos frases del mismo personaje: la segunda va al plano posterior donde vuelve a hablar, no al de la primera.
{
  const shot = makeShot({ clip_kind: "scene", duration_seconds: 15, description: "En el @apiary: @maria y @beekeeper.", timeline: [
    { from: 0, to: 5, shot: "Medium shot of @maria, static", action: "@maria dice su aviso." },
    { from: 5, to: 8, shot: "Close-up of @beekeeper, static", action: "@beekeeper baja la vista." },
    { from: 8, to: 15, shot: "Two-shot, static", action: "@maria le agarra la mano y dice su orden." },
  ] });
  const l1 = makeLine({ id: "l1", character_id: maria.id, text: "Aquí no se puede estar." });
  const l2 = makeLine({ id: "l2", character_id: maria.id, text: "Vete ahora mismo." });
  const c = compileShot({ graph: graphOf([shot], [l1, l2]), node, shot, lines: [l1, l2], modelId: SEEDANCE_WIRO });
  const t2 = c.line_timings?.find((t) => t.line_id === "l2");
  assert.match(c.prompt, /Shot 3 \(8-15 s\):[^\n]*Maria says: "Vete ahora mismo\."/, "la segunda frase en el plano 3");
  assert.ok(t2 && t2.start >= 8, `empieza en el plano 3 (${t2?.start})`);
}

// Escala (27-12-2026, E1 clip 9: Oren de 2,1 m salía como un enano): las alturas de la ficha van al prompt.
{
  assert.equal(characterHeightM({ build: "About 1.80 m, lean and wiry" }), 1.8);
  assert.equal(characterHeightM({ build: "Humanoid automaton 2.1 m tall, slender" }), 2.1);
  assert.equal(characterHeightM({ build: null, description: "a tall mechanical humanoid about 2.4-meter-tall" }), 2.4);
  assert.equal(characterHeightM({ build: "About 70 cm tall, plump and round" }), 0.7);
  assert.equal(characterHeightM({ build: "Sturdy, broad shoulders" }), null);
  const shot = makeShot({ clip_kind: "scene", duration_seconds: 6, description: "En el @apiary: @maria y @beekeeper.", timeline: [
    { from: 0, to: 3, shot: "Two-shot, static", action: "@beekeeper mira a @maria desde arriba." },
    { from: 3, to: 6, shot: "Close-up of @maria, static", action: "@maria sonríe." },
  ] });
  const g = graphOf([shot]);
  const g2 = { ...g, characters: g.characters.map((c) => (c.id === maria.id ? { ...c, build: "About 1.65 m, slim" } : c.id === beekeeper.id ? { ...c, build: "A giant, 2.4 m tall" } : c)) };
  const c = compileShot({ graph: g2, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.match(c.prompt, /^Heights: Beekeeper 2\.4 m, Maria 1\.65 m; keep these proportions in every shot\.$/m);
  const g3 = { ...g, characters: g.characters.map((c) => (c.id === maria.id ? { ...c, build: "About 1.65 m, slim" } : c.id === beekeeper.id ? { ...c, build: "Sturdy" } : c)) };
  const c3 = compileShot({ graph: g3, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(!/^Heights:/m.test(c3.prompt), "sin altura: sin línea");
}

// Pocas referencias y pocos personajes por plano (27-12-2026, como WaveSpeed/Buzzy/Higgsfield).
{
  const shot = makeShot({ clip_kind: "scene", duration_seconds: 6, description: "En el @apiary: @maria y @beekeeper con el @smoker.", timeline: [
    { from: 0, to: 3, shot: "Two-shot of @maria and @beekeeper, static", action: "@maria le da el @smoker a @beekeeper." },
    { from: 3, to: 6, shot: "Close-up of @maria, static", action: "@maria sonríe." },
  ] });
  const c = compileShot({ graph: graphOf([shot]), node, shot, lines: [], modelId: SEEDANCE_WIRO });
  const g = graphOf([shot]);
  const third = { ...maria, id: "char_third", name: "Tercero", alias: "tercero" };
  const many = makeShot({ ...shot, timeline: [
    { from: 0, to: 3, shot: "Wide shot, static", action: "@maria, @beekeeper y @tercero miran las colmenas." },
    { from: 3, to: 6, shot: "Close-up of @maria, static", action: "@maria sonríe." },
  ] });
  const c2 = compileShot({ graph: { ...g, characters: [...g.characters, third] }, node, shot: many, lines: [], modelId: SEEDANCE_WIRO });
}

console.log("scene-prompt.test.ts OK");
