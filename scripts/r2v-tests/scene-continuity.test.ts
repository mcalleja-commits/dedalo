// Continuidad entre clips por memoria (31-12-2026, E2 de «Fuera de su tiempo»): la escena nueva en el mismo sitio
// hereda cómo acabó el anterior (también la luz, que cambia DENTRO del clip), el gesto a medias pasa al clip
// siguiente y solo a ese, y la música de escenas seguidas va en UNA pista con secciones. Sin red ni ffmpeg.
// Ejecutar: node --no-warnings scripts/r2v-tests/scene-continuity.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const sm = await import("@/lib/scene-memory");
const { buildDefaultTimeline } = await import("@/lib/montage/timeline");
const { musicCompositionPlan } = await import("@/lib/music/prompts");

type AnyShot = Record<string, unknown> & { id: string; order_index: number };
const shot = (id: string, order: number, scene: string, loc: string, extra: Record<string, unknown> = {}): AnyShot => ({
  id, order_index: order, node_id: "n1", scene_id: scene, location_id: loc, transition: "cut", clip_kind: "shot", duration_seconds: 8, ...extra,
});
const memory = (scene: string, light: string, extra: Record<string, unknown> = {}) => ({
  scene_id: scene, layout: "cockpit", camera_axis: "front", light, characters: [{ ref: "@jack" }],
  start_state: { characters: [{ ref: "@jack", posture: "sitting", looks_at: "ahead", right_hand: "on the stick" }] }, ...extra,
});
const graphOf = (shots: AnyShot[], mems: unknown[]) => ({
  nodes: [{ id: "n1", scene_memories: mems }],
  shots,
  characters: [{ id: "c1", alias: "jack", name: "Jack Callahan" }],
  locations: [], props: [],
}) as never;

// ── La escena nueva en el mismo sitio parte de cómo acabó la anterior, con su luz ──
{
  const s7 = shot("s7", 6, "S6", "cabina", { state_after: { characters: [{ ref: "@jack", looks_at: "up through the canopy", moving: "lifting his head" }] } });
  const ext = shot("x", 7, "S5b", "cielo");
  const s8 = shot("s8", 8, "S7", "cabina", { state_after: { characters: [{ ref: "@jack", right_hand: "raised shading his eyes" }] } });
  const s9 = shot("s9", 9, "S7", "cabina", { transition: "continue" });
  const g = graphOf([s7, ext, s8, s9], [memory("S6", "green aurora light"), memory("S7", "blinding white light")]);
  const at8 = sm.sceneStateAt(g, s8 as never)!;
  const jack = at8.characters!.find((c) => c.ref === "@jack")!;
  assert.equal(jack.looks_at, "up through the canopy", "hereda la mirada del clip 7 aunque haya un exterior en medio");
  assert.equal(jack.moving, "lifting his head", "el gesto a medias del 7 llega al 8");
  assert.equal(at8.light, "green aurora light", "el 8 empieza con la luz con la que acabó el 7");
  const change = sm.sceneLightChange(g, s8 as never);
  assert.deepEqual(change, { from: "green aurora light", to: "blinding white light" });
  const block = sm.sceneStateStartBlock(g, memory("S7", "blinding white light") as never, at8, change);
  assert.match(block, /Light at the first frame: green aurora light .*turns into: blinding white light/);
  assert.match(block, /Already in motion at the first frame: lifting his head/);
  const at9 = sm.sceneStateAt(g, s9 as never)!;
  assert.equal(at9.light, "blinding white light", "tras el clip del cambio, la luz nueva");
  assert.equal(at9.characters!.find((c) => c.ref === "@jack")!.moving, undefined, "el gesto a medias no se arrastra");
  assert.equal(sm.sceneLightChange(g, s9 as never), null, "solo el primer clip de la escena cambia la luz");
  console.log("✓ la escena nueva en el mismo sitio hereda el final del anterior y la luz cambia dentro del clip");
}

// ── Salto de tiempo: fresh_start no hereda ──
{
  const a = shot("a", 0, "S1", "cabina", { state_after: { characters: [{ ref: "@jack", looks_at: "the photo" }] } });
  const b = shot("b", 1, "S2", "cabina");
  const g = graphOf([a, b], [memory("S1", "night"), memory("S2", "day", { fresh_start: true })]);
  const at = sm.sceneStateAt(g, b as never)!;
  assert.equal(at.characters![0].looks_at, "ahead");
  assert.equal(sm.sceneLightChange(g, b as never), null);
  console.log("✓ con fresh_start la escena empieza de su propio estado");
}

// ── Música: escenas seguidas en UNA pista con una sección por escena ──
{
  const clips = [
    { shot: shot("m1", 0, "S1", "cielo") as never, duration: 8 },
    { shot: shot("m2", 1, "S2", "cabina") as never, duration: 10 },
    { shot: shot("m3", 2, "S3", "cabina") as never, duration: 2 },
    { shot: shot("m4", 3, "S4", "cabina") as never, duration: 9 },
  ];
  const sc = (id: string, k: number, fn: string, silence = false) => ({
    id, order_index: k, heading: id, character_ids: [], objective: "", conflict: "", change: "", audience_before: "", audience_after: "", beats: [], duration_seconds: 8,
    music: { function: fn, mood: `mood ${id}`, intensity: 3, silence_before: silence },
  });
  const script = { version: 1, logline: "", hook: "", protagonist_goal: "", ending_hook: "", target_duration_seconds: 30, status: "approved", updated_at: "",
    scenes: [sc("S1", 0, "accion"), sc("S2", 1, "tension"), sc("S3", 2, "misterio"), sc("S4", 3, "revelacion", true)] };
  const kit = { identity: "", main_theme: null, leitmotifs: [], cues: [{ id: "cue_t", function: "tension", intensity: 3, prompt: "Modern thriller tension cue. Cold dark analog synthesizer drones, low cello clusters" }] };
  const { montage } = buildDefaultTimeline(clips, [], script as never, null, null, kit as never);
  assert.equal(montage.music.length, 2, "se corta solo en el silencio pedido");
  const first = montage.music[0];
  assert.deepEqual(first.scene_ids, ["S1", "S2", "S3"]);
  assert.deepEqual(first.sections!.map((x) => x.duration_seconds), [8, 12], "la sección de 2 s se suma a la anterior");
  assert.ok(first.sections![1].styles.some((st) => /analog synthesizer drones/i.test(st)), "los estilos salen del cue del kit");
  const plan = musicCompositionPlan(first.sections!);
  assert.equal(plan.chunks.length, 2);
  assert.equal(plan.chunks[1].duration_ms, 12000);
  assert.ok((plan.chunks[0].negative_styles as string[]).includes("vocals"));
  console.log("✓ música: una pista por secuencia con secciones del kit");
}

// ── Sonido de escena: por defecto cada clip conserva sus efectos; el montaje los pone si el clip trajo música ──
{
  const clips = [
    { shot: shot("e1", 0, "S1", "cabina", { sound: "ráfaga de ametralladora" }) as never, duration: 8, has_audio: true },
    { shot: shot("e2", 1, "S1", "cabina") as never, duration: 8, has_audio: true },
  ];
  const sfx = (settings: unknown, cs = clips) => buildDefaultTimeline(cs, [], null, settings as never).montage.ambience.filter((a) => a.kind === "shot_sfx").length;
  assert.equal(sfx(null), 0, "native por defecto: los efectos son los del clip");
  assert.equal(sfx({ clip_audio: "scene_mix" }), 1, "scene_mix: efecto de cada plano con sonido");
  const withMusic = [{ ...clips[0], shot: { ...(clips[0].shot as object), clip_fx: "montage" } as never }, clips[1]];
  assert.equal(sfx(null, withMusic), 1, "clip con música (clip_fx montage): sus efectos los pone el montaje");
  console.log("✓ sonido de escena: efectos del clip, o del montaje si trajo música");
}

{
  // La misma luz con otras palabras no es un cambio (E2 #11 anunciaba «turns into» la luz que ya tenía).
  assert.equal(sm.sameLight("clear blue midday sky outside the canopy, clean sunlight", "clear blue midday sky, clean sunlight"), true);
  assert.equal(sm.sameLight("normal daylight again, clear blue sky behind the canopy, clean sunlight", "clear blue midday sky outside the canopy, clean sunlight"), true);
  assert.equal(sm.sameLight("green and violet aurora light flooding the cockpit", "blinding white light filling the whole cockpit"), false);
  assert.equal(sm.sameLight("grey storm darkness, rain on the canopy", "green and violet aurora light flooding the cockpit"), false);
  console.log("✓ misma luz con otras palabras: sin cambio de luz");
}
