// Tests de src/lib/r2v/compiler.ts. Ejecutar: node scripts/r2v-tests/compiler.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { compileShot } = await import("@/lib/r2v/compiler");
const { maria, beekeeper, sinVoz, node, makeShot, makeLine, makeGraph } = await import("./_fixtures");

const XAI = "grok_imagine_video_15_xai_direct";
const SEEDANCE_WIRO = "seedance_25_vulcano_wiro"; // max 1 referencia de imagen.
const NO_R2V = "grok_imagine_video_15"; // modelo de Vulcano sin entrada en el registro.

// 1) Alias repetido reutiliza su etiqueta.
{
  const shot = makeShot({ description: "@maria smiles. Later @maria waves again." });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: XAI });
  assert.equal(Object.keys(compiled.aliasMap).length, 1);
  assert.equal(compiled.aliasMap.maria, "<IMAGE_0>");
  const mariaRefs = compiled.refs.filter((r) => r.alias === "maria");
  assert.equal(mariaRefs.length, 1, "la mención repetida no debe generar dos referencias");
  // La imagen de Maria solo debe aparecer una vez en el payload.
  const images = compiled.payload.reference_images as { url: string }[];
  assert.equal(images.length, 1);
}

// 2) Dos personajes en orden invertido reciben las etiquetas en ESE orden (no en otro canónico).
{
  const shotA = makeShot({ id: "shot_a", description: "@beekeeper lifts the frame. @maria watches." });
  const shotB = makeShot({ id: "shot_b", description: "@maria watches. @beekeeper lifts the frame." });
  const graphA = makeGraph({ shots: [shotA] });
  const graphB = makeGraph({ shots: [shotB] });
  const a = compileShot({ graph: graphA, node, shot: shotA, lines: [], modelId: XAI });
  const b = compileShot({ graph: graphB, node, shot: shotB, lines: [], modelId: XAI });
  assert.equal(a.aliasMap.beekeeper, "<IMAGE_0>");
  assert.equal(a.aliasMap.maria, "<IMAGE_1>");
  assert.equal(b.aliasMap.maria, "<IMAGE_0>");
  assert.equal(b.aliasMap.beekeeper, "<IMAGE_1>");
}

// 3) Alias desconocido → aviso (bloqueo duro), no excepción.
{
  const shot = makeShot({ description: "@maria talks to @ghost in the apiary." });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: XAI });
  assert.ok(compiled.blockers.some((w) => w.includes("ghost")));
  assert.equal("ghost" in compiled.aliasMap, false);
  // El alias desconocido se deja tal cual en el prompt (no se sustituye, no se inventa nada).
  assert.ok(compiled.prompt.includes("@ghost"));
}

// 4) Exceso de referencias trunca con aviso (Seedance vía Wiro: máximo 1 imagen).
{
  const shot = makeShot({ description: "@maria looks at @beekeeper." });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(compiled.warnings.some((w) => w.toLowerCase().includes("máximo")));
  const tagged = compiled.refs.filter((r) => r.tag);
  assert.equal(tagged.length, 1);
}

// 5) Desplazamiento de xAI: el fotograma inicial ocupa <IMAGE_0> y las referencias empiezan en 1.
{
  const shot = makeShot({ transition: "continue", description: "@maria smiles." });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({
    graph,
    node,
    shot,
    lines: [],
    modelId: XAI,
    previousShotLastFrameUrl: "https://cdn.example.com/prev-last-frame.png",
  });
  assert.equal(compiled.aliasMap.maria, "<IMAGE_1>");
  const images = compiled.payload.reference_images as { url: string }[];
  assert.equal(images[0].url, "https://cdn.example.com/prev-last-frame.png");
  assert.equal(images[1].url, maria.sheet_url);
}

// 6) Modelo sin soporte R2V: refs:[] sin excepción (se mantiene el flujo de siempre).
{
  const shot = makeShot();
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: NO_R2V });
  assert.deepEqual(compiled.refs, []);
  assert.equal(compiled.transport, "legacy");
}

// 7) Voz: con referencia disponible se adjunta; sin ella, se describe en texto (nunca en silencio).
{
  const shot = makeShot({ description: "@maria speaks.", audio_mode: "references" });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel han producido." });
  const graph = makeGraph({ shots: [shot], lines: [line] });
  const withRef = compileShot({ graph, node, shot, lines: [line], modelId: XAI });
  assert.equal(withRef.voiceCheck.ok, true);
  assert.deepEqual(withRef.payload.reference_audios, [{ voice_id: "eve" }]);
  assert.deepEqual(withRef.blockers, [], "con la voz disponible, pedir audio_mode:references no debe bloquear");
  assert.ok(withRef.prompt.includes("speaks using <AUDIO_0>"), "la cabecera debe anotar la voz realmente adjunta");

  const shot2 = makeShot({ id: "shot_2", description: "@extra speaks.", audio_mode: "references" });
  const line2 = makeLine({ id: "line_2", character_id: sinVoz.id, text: "No tengo voz registrada." });
  const graph2 = makeGraph({ shots: [shot2], lines: [line2] });
  const withoutRef = compileShot({ graph: graph2, node, shot: shot2, lines: [line2], modelId: XAI });
  assert.equal(withoutRef.voiceCheck.ok, false);
  assert.equal("reference_audios" in withoutRef.payload, false);
  assert.ok(withoutRef.prompt.includes("No tengo voz registrada"), "el diálogo debe seguir en el prompt");
  assert.ok(
    withoutRef.blockers.some((b) => b.includes("Extra")),
    "pedir audio_mode:references sin voz disponible debe quedar como bloqueo duro, no como degradación silenciosa",
  );
}

// 8) Orden de montaje del prompt: cabecera → descripción (con "Name from TAG") → cámara (incluida la
// pose mantenida en "continue") → diálogo → idioma/restricción → cierre de consistencia.
{
  const shot = makeShot({
    transition: "continue",
    camera_motion: "Slow dolly push-in",
    description: "@beekeeper gently lifts the honeycomb frame while @maria watches him.",
  });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel han producido." });
  const graph = makeGraph({ shots: [shot], lines: [line] });
  const compiled = compileShot({ graph, node, shot, lines: [line], modelId: XAI });

  const p = compiled.prompt;
  const idxHeader = p.indexOf("<IMAGE_0> is Beekeeper.");
  const idxDescription = p.indexOf("Beekeeper from <IMAGE_0> gently lifts");
  const idxPose = p.indexOf("Start by holding the exact pose");
  const idxCamera = p.indexOf("Slow dolly push-in.");
  const idxDialogue = p.indexOf('Maria says: "Mira cuánta miel han producido."');
  const idxLanguage = p.indexOf("Natural dialogue in Spanish from Spain.");
  const idxFooter = p.indexOf("Preserve each character's and location's identity");
  for (const [label, idx] of [
    ["header", idxHeader],
    ["description", idxDescription],
    ["pose", idxPose],
    ["camera", idxCamera],
    ["dialogue", idxDialogue],
    ["language", idxLanguage],
    ["footer", idxFooter],
  ] as const) {
    assert.ok(idx >= 0, `no se encontró el fragmento esperado para "${label}" en: ${p}`);
  }
  assert.ok(idxHeader < idxDescription, "la cabecera debe ir antes que la descripción");
  assert.ok(idxDescription < idxPose, "la descripción debe ir antes que la cámara");
  assert.ok(idxPose < idxCamera, "la pose mantenida va antes que el resto de la frase de cámara");
  assert.ok(idxCamera < idxDialogue, "la cámara debe ir antes que el diálogo");
  assert.ok(idxDialogue < idxLanguage, "el diálogo debe ir antes que la línea de idioma");
  assert.ok(idxLanguage < idxFooter, "el idioma/restricción debe ir antes que el cierre de consistencia");
}

console.log("compiler.test.ts OK");

// 9) Voz por referencia: narración con personaje cuenta como voz; límite de voces por modelo;
// Seedance vía Vulcano (max 1) recibe UNA URL suelta, no un array.
{
  const narr = makeLine({ id: "line_n", kind: "narration", character_id: maria.id, text: "Aquel verano todo cambió." });
  const shot = makeShot({ id: "shot_n", description: "Wide shot of the hives.", audio_mode: "references" });
  const graph = makeGraph({ shots: [shot], lines: [narr] });
  const x = compileShot({ graph, node, shot, lines: [narr], modelId: XAI });
  assert.deepEqual(x.payload.reference_audios, [{ voice_id: "eve" }], "la narración de un personaje debe adjuntar su voz");
  assert.ok(x.prompt.includes("speaks using <AUDIO_0>"));

  const s = compileShot({ graph, node, shot, lines: [narr], modelId: SEEDANCE_WIRO });
  assert.equal(s.payload.audio, "https://cdn.example.com/maria-voice.mp3", "max 1 → URL suelta");
  assert.ok(s.prompt.includes("speaks using [Audio 1]"));

  const two = makeShot({ id: "shot_2v", description: "@maria and @beekeeper talk.", audio_mode: "references" });
  const l1 = makeLine({ id: "l1", character_id: maria.id, text: "Hola." });
  const l2 = makeLine({ id: "l2", character_id: beekeeper.id, text: "Buenas." });
  const g2 = makeGraph({ shots: [two], lines: [l1, l2] });
  const over = compileShot({ graph: g2, node, shot: two, lines: [l1, l2], modelId: SEEDANCE_WIRO });
  assert.ok(over.blockers.some((b) => b.includes("admite 1 voz")), "más voces que el máximo del modelo debe bloquear");
  assert.equal("audio" in over.payload, false);
}

// 10) Plan de voces (fila «Audio» del panel Referencias): etiqueta y valor solo si se adjunta.
{
  const shot = makeShot({ id: "shot_v", description: "@maria speaks.", audio_mode: "references" });
  const line = makeLine({ id: "lv", character_id: maria.id, text: "Hola." });
  const graph = makeGraph({ shots: [shot], lines: [line] });
  const on = compileShot({ graph, node, shot, lines: [line], modelId: XAI });
  assert.deepEqual(
    on.voices.map((v) => [v.name, v.tag, v.value, v.attached]),
    [["Maria", "<AUDIO_0>", "eve", true]],
  );
  const offShot = { ...shot, audio_mode: "model" as const };
  const off = compileShot({ graph, node, shot: offShot, lines: [line], modelId: XAI });
  assert.equal(off.voices[0].attached, false);
  assert.equal(off.voices[0].tag, null);
  const legacy = compileShot({ graph, node, shot, lines: [line], modelId: NO_R2V });
  assert.equal(legacy.voices.length, 1);
  assert.equal(legacy.voices[0].attached, false);
  assert.equal(legacy.voices[0].sample_url, "https://cdn.example.com/maria-voice.mp3");
}
