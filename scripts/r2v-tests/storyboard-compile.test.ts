// Storyboard visual en el prompt del vídeo (docs/storyboard-visual-y-continuidad.md): en un plano B/C el
// fotograma APROBADO va como referencia «así empieza» (en lugar del último fotograma real del anterior), el
// estado estructurado entra en START STATE / END STATE / CONSTRAINTS, y sin storyboard nada cambia.
// Ejecutar: node --no-warnings scripts/r2v-tests/storyboard-compile.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { SceneSetup, Shot, ShotState } from "@/lib/types";
register("./_alias-loader.mjs", import.meta.url);
const { compileShot, storyboardPlan } = await import("@/lib/r2v/compiler");
const { makeGraph, makeShot, node } = await import("./_fixtures");

const MODEL = "seedance_25_vulcano_wiro";
const PREV_FRAME = "https://x/a-last.jpg";
const KEYFRAME = "https://x/b-keyframe.png";

const state: ShotState = {
  characters: [
    {
      ref: "@maria",
      look: "default",
      accessories: ["gafas rectangulares negras, puestas"],
      injuries: ["corte en la mejilla izquierda"],
      hands: { left: "vacía", right: "@smoker, encendido" },
      position: "de pie junto a la colmena, a la izquierda del cuadro",
      emotion: "preocupada",
    },
  ],
  props: [],
  environment: [{ item: "puerta del cobertizo", state: "abierta" }],
  allowed_changes: ["Maria se gira hacia la puerta"],
  forbidden_changes: ["quitarse las gafas"],
  end: { characters: [{ ref: "@maria", position: "de espaldas, mirando la puerta" }] },
};
const setup: SceneSetup = {
  scene_id: "S1",
  layout: "colmenas en fila a la derecha; cobertizo al fondo a la izquierda",
  lighting: "luz dorada de atardecer desde la izquierda",
  environment: [{ item: "puerta del cobertizo", state: "cerrada" }, { item: "farol", state: "apagado, colgado del cobertizo" }],
};
const sbNode = { ...node, scene_setups: [setup] };

const a = makeShot({ id: "a", order_index: 0, scene_id: "S1", transition: "cut", last_frame_url: PREV_FRAME, clip_video_url: "https://x/a.mp4" });
const bBase = makeShot({
  id: "b", order_index: 1, scene_id: "S1", transition: "cut",
  description: "Plano medio de @maria junto a la colmena; se gira hacia la puerta.",
  continuity_states: [{ ref: "maria", kind: "character", state: "con el sombrero de apicultora" }],
});
const b: Shot = { ...bBase, state, keyframe: { url: KEYFRAME, prompt: "…", source: "scene_master", approved_at: "2026-12-25T10:00:00Z" } };

const graphWith = (ps: object, shots: Shot[]) => {
  const g = makeGraph({ shots, nodes: [sbNode] });
  return { ...g, series: { ...g.series, production_settings: { ...(g.series.production_settings as object), ...ps } as never } };
};
const on = graphWith({ visual_storyboard: "on" }, [a, b]);
// Como lo llama scene-qa (con el fotograma real del anterior): con storyboard se ignora en un B/C.
const cutFrame = { url: PREV_FRAME, observed: "Left to right: Maria." };

// 1) «Fotograma primero» (26-12-2026): B con fotograma aprobado → va como @Image1 (la PRIMERA referencia),
// sin la ficha de la localización ni el fotograma real del anterior, y con el prompt corto.
{
  const c = compileShot({ graph: on, node: sbNode, shot: b, lines: [], modelId: MODEL, cutFrame });
  const images = c.payload.reference_images as string[];
  assert.equal(images[0], KEYFRAME, "el fotograma aprobado va el PRIMERO");
  assert.ok(!images.includes(PREV_FRAME), "no va el último fotograma real del anterior");
  assert.ok(!c.refs.some((r) => r.kind === "location" && r.url), "la localización no viaja como imagen");
  assert.equal(c.payload.start_frame_in_refs, "keyframe");
  assert.match(c.prompt, /^START FRAME:\n\[Image 1\] is the FIRST FRAME of this shot \(the approved storyboard frame\): the clip opens exactly on it/);
  assert.match(c.prompt, /\[Image 2\] is Maria: use the face, hair and clothes, not the white background or the multi-view layout of the sheet/, "las fichas empiezan en la 2");
  assert.match(c.prompt, /KEEP FOR THE WHOLE CLIP \(as in the first frame\):\nMaria: gafas rectangulares negras, puestas; right hand: Smoker, encendido\./);
  assert.match(c.prompt, /Never: quitarse las gafas\./);
  for (const gone of ["START STATE", "VISUAL STYLE", "CONSTRAINTS", "Set layout", "OPENING COMPOSITION"]) assert.ok(!c.prompt.includes(gone), `el prompt corto no lleva ${gone}`);
  assert.ok(c.prompt.split(/\s+/).length < 300, `prompt corto: ${c.prompt.split(/\s+/).length} palabras`);
  assert.deepEqual(c.blockers, []);
}

// 1a) Prompt COMPACTO (video_prompt_style "compact", a lo Buzzy): pocas líneas, sin apartados ni «Never».
{
  const framed = { ...b, shot_type: "Plano medio · a la altura de los ojos · tres cuartos", camera_motion: "Static camera.", sound: "Zumbido de abejas." };
  const c = compileShot({ graph: graphWith({ visual_storyboard: "on", video_prompt_style: "compact" }, [a, framed]), node: sbNode, shot: framed, lines: [], modelId: MODEL, cutFrame });
  assert.equal((c.payload.reference_images as string[])[0], KEYFRAME, "la viñeta sigue siendo la imagen 1");
  assert.match(c.prompt, /^\[Image 1\] is the FIRST FRAME of this shot/);
  assert.match(c.prompt, /\[Image 2\] is Maria: use the face, hair and clothes/);
  assert.match(c.prompt, /Throughout the clip, as in \[Image 1\]: Maria: gafas rectangulares negras, puestas/);
  assert.match(c.prompt, /Medium shot \(from the waist up\), eye level, three-quarter angle\. Static camera locked off on a tripod/);
  assert.match(c.prompt, /Zumbido de abejas\. No background music\. One continuous shot with no cuts, and no on-screen text\.$/);
  for (const gone of ["START FRAME:", "REFERENCES:", "RULES:", "Never:", "KEEP FOR"]) assert.ok(!c.prompt.includes(gone), `el compacto no lleva ${gone}`);
  const words = c.prompt.split(/\s+/).length;
  assert.ok(words < 170, `compacto: ${words} palabras`);
}

// 1b) El prompt LARGO (sin fotograma primero) sigue llevando el decorado y el estado estructurado.
{
  const c = compileShot({ graph: graphWith({}, [a, b]), node: sbNode, shot: b, lines: [], modelId: MODEL });

  // START STATE: decorado de la escena + estado estructurado (no el continuity_states de texto libre).
  const start = c.prompt.split("START STATE:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(start, /Set layout, fixed for the whole scene \(never moves\): colmenas en fila a la derecha; cobertizo al fondo a la izquierda\./);
  assert.match(start, /Scene lighting, the same for the whole clip: luz dorada de atardecer/);
  assert.match(start, /puerta del cobertizo: abierta/, "el entorno del plano pisa al de la escena");
  assert.match(start, /farol: apagado/, "lo demás del entorno de la escena sigue");
  assert.match(start, new RegExp(`At the start of the clip: Maria: outfit of the reference sheet; accessories: gafas rectangulares negras, puestas; visible marks: corte en la mejilla izquierda; left hand: vacía; right hand: Smoker, encendido; position: de pie junto a la colmena`));
  assert.ok(!c.prompt.includes("sombrero de apicultora"), "con state, continuity_states no entra");

  // END STATE desde state.end (no hay last_frame_context).
  assert.match(c.prompt, /END STATE:\nAt the end of the clip: Maria: position: de espaldas, mirando la puerta\./, "solo lo que cambia");
  const gogglesOff = compileShot({ graph: graphWith({}, [a, b]), node: sbNode, shot: { ...b, state: { ...state, end: { characters: [{ ref: "@maria", accessories: [] }] } } }, lines: [], modelId: MODEL });
  assert.match(gogglesOff.prompt, /At the end of the clip: Maria: no accessories any more\./);
  // Lo que el propio plano cambia al acabar no se exige «durante todo el clip».
  const offConstraints = gogglesOff.prompt.split("CONSTRAINTS:\n")[1] ?? "";
  assert.ok(!offConstraints.includes("keeps this exactly as it is during the whole clip: gafas"), offConstraints);
  assert.ok(!offConstraints.includes("no se quita ni cambia: gafas"));
  assert.match(offConstraints, /Maria mantiene: corte en la mejilla izquierda/, "lo demás sigue fijado");
  const changesLook = compileShot({ graph: graphWith({}, [a, b]), node: sbNode, shot: { ...b, state: { ...state, end: { characters: [{ ref: "@maria", look: "traje de apicultora" }] } } }, lines: [], modelId: MODEL });
  const lookConstraints = changesLook.prompt.split("CONSTRAINTS:\n")[1] ?? "";
  assert.ok(!lookConstraints.includes("Maria wears") && !lookConstraints.includes("Maria no cambia de vestuario"), lookConstraints);

  // CONSTRAINTS en positivo y en negativo.
  const constraints = c.prompt.split("CONSTRAINTS:\n")[1] ?? "";
  assert.match(constraints, /Maria wears the outfit of their reference sheet during the whole clip\./);
  assert.match(constraints, /Maria keeps this exactly as it is during the whole clip: gafas rectangulares negras, puestas\./);
  assert.match(constraints, /Maria keeps this visible and in the same place during the whole clip: corte en la mejilla izquierda\./);
  assert.match(constraints, /The only changes in this clip are: Maria se gira hacia la puerta\./);
  assert.match(constraints, /Always true in this clip: Maria no cambia de vestuario; Maria no se quita ni cambia: gafas rectangulares negras, puestas; Maria mantiene: corte en la mejilla izquierda; el mobiliario y la distribución del decorado no se mueven, salvo lo que un personaje mueva a la vista; no aparece ningún mueble ni objeto que no esté en el decorado descrito; la luz de la escena no cambia\./);
  assert.match(constraints, /Forbidden in this clip \(never happens\): quitarse las gafas\./);

  // Con last_frame_context, el END STATE es ese (el del estado no se duplica).
  const withEnd = compileShot({ graph: graphWith({}, [a, b]), node: sbNode, shot: { ...b, last_frame_context: "@maria mira la puerta." }, lines: [], modelId: MODEL });
  assert.match(withEnd.prompt, /END STATE:\nThe last frame of the clip shows: Maria mira la puerta\./);
  assert.ok(!withEnd.prompt.includes("At the end of the clip:"));
}

// 2) B sin fotograma aprobado: ninguna imagen extra (tampoco la real del anterior) y un aviso; el envío bloquea.
{
  const pending: Shot = { ...b, keyframe: { ...b.keyframe!, approved_at: null } };
  const c = compileShot({ graph: graphWith({ visual_storyboard: "on" }, [a, pending]), node: sbNode, shot: pending, lines: [], modelId: MODEL, cutFrame });
  const images = c.payload.reference_images as string[];
  assert.ok(!images.includes(KEYFRAME) && !images.includes(PREV_FRAME));
  assert.ok(c.warnings.some((w) => /no está aprobado/.test(w)), c.warnings.join(" | "));
  assert.ok(!c.prompt.includes("OPENING COMPOSITION"));
}

// 3) A ("continue") con fotograma primero: el último fotograma real del anterior va como @Image1, prompt corto.
{
  const aShot: Shot = { ...b, transition: "continue", keyframe: { url: null, prompt: "", source: "previous_shot", approved_at: null } };
  const g = graphWith({ visual_storyboard: "on" }, [a, aShot]);
  const plan = storyboardPlan(g, sbNode, aShot);
  assert.equal(plan.case, "A");
  assert.equal(plan.planned, false);
  const c = compileShot({ graph: g, node: sbNode, shot: aShot, lines: [], modelId: MODEL, previousShotLastFrameUrl: PREV_FRAME });
  assert.equal((c.payload.reference_images as string[])[0], PREV_FRAME, "el último fotograma del anterior va el primero");
  assert.equal(c.payload.start_frame_in_refs, "previous");
  assert.match(c.prompt, /\[Image 1\] is the FIRST FRAME of this shot \(the last frame of the previous clip\)/);
  assert.ok(!c.warnings.some((w) => /Storyboard visual/.test(w)), "un A no necesita fotograma propio");
  assert.match(c.prompt, /Never: quitarse las gafas\./);
  // Sin el fotograma del anterior (aún no hay clip), el prompt largo de siempre.
  const noPrev = compileShot({ graph: g, node: sbNode, shot: aShot, lines: [], modelId: MODEL });
  assert.ok(!noPrev.prompt.includes("START FRAME") && noPrev.payload.start_frame_in_refs === undefined);
}

// 4) Casos del storyboard para el envío: B y C se miden contra el plan; sin storyboard, nada.
{
  assert.deepEqual(
    (({ active, case: k, planned, keyframeUrl }) => ({ active, k, planned, keyframeUrl }))(storyboardPlan(on, sbNode, b)),
    { active: true, k: "B", planned: true, keyframeUrl: KEYFRAME },
  );
  const cShot: Shot = { ...b, scene_id: "S2" };
  assert.equal(storyboardPlan(graphWith({ visual_storyboard: "on" }, [a, cShot]), sbNode, cShot).case, "C");
  assert.equal(storyboardPlan(on, sbNode, b, true).planned, false, "Start & end frame: usa sus imágenes");
  const off = storyboardPlan(graphWith({}, [a, b]), sbNode, b);
  assert.equal(off.active, false);
  assert.equal(off.planned, false);
}

// 5) Sin storyboard visual (off o sin definir, 26-12-2026): el estado y el decorado de la escena van igual al
// prompt (la disposición se fija por texto), pero sin fotograma del storyboard: en el corte sigue el último
// fotograma REAL del anterior como referencia de continuidad.
for (const ps of [{}, { visual_storyboard: "off" }]) {
  const c = compileShot({ graph: graphWith(ps, [a, b]), node: sbNode, shot: b, lines: [], modelId: MODEL, cutFrame });
  assert.ok(c.prompt.includes("LAST FRAME OF THE PREVIOUS SHOT"), `ps=${JSON.stringify(ps)}`);
  assert.ok(!c.prompt.includes("OPENING COMPOSITION"));
  assert.ok(!JSON.stringify(c.payload).includes(KEYFRAME), "el fotograma del storyboard no va");
  assert.ok(JSON.stringify(c.payload).includes(PREV_FRAME));
  assert.match(c.prompt, /Set layout, fixed for the whole scene \(never moves\): colmenas en fila/);
  assert.match(c.prompt, /The set contains only what is described here/);
  assert.match(c.prompt, /gafas rectangulares negras, puestas/);
  assert.ok(!c.prompt.includes("sombrero de apicultora"), "el estado sustituye a continuity_states");
  assert.ok(!c.warnings.some((w) => /Storyboard visual/.test(w)));
}

// 6) Cámara situada y vista del plano (26-12-2026): CAMERA lleva dónde está la cámara; START STATE, qué queda
// delante, en medio y al fondo y el orden de izquierda a derecha; END STATE, la vista al acabar. Con vista
// propia, la referencia del corte ya no pide «el mismo orden de izquierda a derecha» (en un contraplano se invierte).
{
  const camSetup: SceneSetup = { ...setup, cameras: [{ id: "A", position: "junto al cobertizo, mirando hacia las colmenas" }, { id: "B", position: "detrás de las colmenas, mirando hacia el cobertizo" }] };
  const camNode = { ...node, scene_setups: [camSetup] };
  const viewState: ShotState = {
    ...state,
    view: { camera: "B", foreground: "la fila de colmenas", midground: "@maria, de cintura para arriba", background: "el cobertizo con la puerta abierta", left_to_right: ["@maria"] },
    end: { ...state.end, view: { foreground: "la fila de colmenas", background: "@maria de espaldas ante la puerta del cobertizo" } },
  };
  const shot: Shot = { ...bBase, state: viewState, camera_motion: "Camera: locked-off static shot." };
  const g = makeGraph({ shots: [a, shot], nodes: [camNode] });
  const c = compileShot({ graph: g, node: camNode, shot, lines: [], modelId: MODEL, cutFrame });
  const camera = c.prompt.split("CAMERA:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(camera, /^Camera placed in the set: detrás de las colmenas, mirando hacia el cobertizo\. Keep the set exactly as it is seen from this position\. Camera: locked-off static shot\./);
  const start = c.prompt.split("START STATE:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(start, /Seen from this camera at the start of the clip: foreground \(closest to the camera\): la fila de colmenas; middle ground: Maria, de cintura para arriba; background: el cobertizo con la puerta abierta\. Left to right in frame: Maria\./);
  assert.match(start, /the left-to-right order is the one seen from this camera/);
  assert.doesNotMatch(start, /same left-to-right order of the people/);
  const refs = c.prompt.split("REFERENCES:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(refs, /seen from this clip's camera, the left-to-right order is the one given in START STATE/);
  const end = c.prompt.split("END STATE:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(end, /seen from the same camera: foreground \(closest to the camera\): la fila de colmenas; background: Maria de espaldas ante la puerta del cobertizo/);
  // Cámara que no es de la escena: no se inventa su posición.
  const bad: Shot = { ...shot, state: { ...viewState, view: { ...viewState.view!, camera: "Z" } } };
  const cb = compileShot({ graph: makeGraph({ shots: [a, bad], nodes: [camNode] }), node: camNode, shot: bad, lines: [], modelId: MODEL, cutFrame });
  assert.doesNotMatch(cb.prompt, /Camera placed in the set/);
}

console.log("storyboard-compile.test.ts OK");

// 5) Envío real con Muse («fotograma primero»): la imagen de partida va como @Image1 en reference_images, sin
// `image` aparte (TextToVideo con referencias) y sin volver a colocar el fotograma detrás de las fichas.
{
  const { assembleR2VJobPayload } = await import("@/lib/jobs/submit");
  const { buildVulcanoVideoRequest } = await import("@/lib/providers/vulcano");
  const { getR2VModel } = await import("@/lib/r2v/registry");
  const muse = getR2VModel("muse_video_2_vulcano_wiro")!;
  const aShot: Shot = { ...b, transition: "continue", keyframe: null };
  const g = graphWith({ visual_storyboard: "on" }, [a, aShot]);
  const compiled = compileShot({ graph: g, node: sbNode, shot: aShot, lines: [], modelId: muse.id, previousShotLastFrameUrl: PREV_FRAME });
  const out = assembleR2VJobPayload({ payload: { prompt: "x", generation_mode: "r2v", frame_image_url: PREV_FRAME } as never, compiled, entry: muse, shot: aShot, frames: null, previousFrame: PREV_FRAME });
  assert.equal(out.frame_image_url, undefined, "sin image aparte");
  assert.equal((out.reference_images as string[])[0], PREV_FRAME);
  assert.equal((out.reference_images as string[]).filter((u) => u === PREV_FRAME).length, 1, "el fotograma va una sola vez");
  assert.ok(String(out.prompt).startsWith("START FRAME:\n@Image1 is the FIRST FRAME"), String(out.prompt).slice(0, 120));
  assert.equal((out as { start_frame_in_refs?: unknown }).start_frame_in_refs, undefined, "la marca no viaja");
  assert.equal(buildVulcanoVideoRequest(out).route, "model/TextToVideo");
  // Corte con viñeta aprobada en Muse: también @Image1.
  const cut = compileShot({ graph: on, node: sbNode, shot: b, lines: [], modelId: muse.id });
  const cutOut = assembleR2VJobPayload({ payload: { prompt: "x", generation_mode: "r2v" } as never, compiled: cut, entry: muse, shot: b, frames: null, previousFrame: null });
  assert.equal((cutOut.reference_images as string[])[0], KEYFRAME);
  console.log("✓ fotograma primero: @Image1 en Muse, sin image aparte");
}
