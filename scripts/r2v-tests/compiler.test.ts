// Tests de src/lib/r2v/compiler.ts. Ejecutar: node scripts/r2v-tests/compiler.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { compileShot } = await import("@/lib/r2v/compiler");
const { maria, beekeeper, sinVoz, node, makeShot, makeLine, makeGraph } = await import("./_fixtures");

const XAI = "grok_imagine_video_15_xai_direct";
const GROK_VULCANO = "grok_imagine_video_15_vulcano";
const SEEDANCE_WIRO = "seedance_25_vulcano_wiro"; // [Image n] hasta 30, [Audio n] hasta 10 (arrays de URLs).
const SEEDANCE_IR_VULCANO = "seedance_25_vulcano_imagerouter"; // Vulcano usa solo la 1.ª imagen y nada de audio.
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

// 4) Exceso de referencias trunca con aviso (ImageRouter vía Vulcano: máximo 1 imagen).
{
  const SEEDANCE_IMAGEROUTER = SEEDANCE_IR_VULCANO;
  const shot = makeShot({ description: "@maria looks at @beekeeper." });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: SEEDANCE_IMAGEROUTER });
  assert.ok(compiled.warnings.some((w) => w.toLowerCase().includes("máximo")));
  const tagged = compiled.refs.filter((r) => r.tag);
  assert.equal(tagged.length, 1);
}

// 5) Desplazamiento de xAI: el fotograma inicial ocupa <IMAGE_0> y las referencias empiezan en 1.
{
  process.env.DEDALO_R2V_TRANSPORT = "direct"; // Force xai_direct, not vulcano_grok (default).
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
  delete process.env.DEDALO_R2V_TRANSPORT;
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

// 8) Prompt por secciones, en orden: REFERENCES → VISUAL STYLE → CAMERA (justo detrás del estilo) →
// START STATE (pose mantenida en "continue") → SCENE (con "Name from TAG") → TIMELINE → END STATE →
// DIALOGUE (idioma y turnos) → SOUND (sin música) → CONSTRAINTS (sin texto en pantalla).
{
  const shot = makeShot({
    transition: "continue",
    camera_motion: "Slow dolly push-in",
    description: "@beekeeper gently lifts the honeycomb frame while @maria watches him.",
    timeline: [
      { from: 0, to: 2, action: "@beekeeper lifts the frame." },
      { from: 2, to: 5, action: "@maria leans in towards @beekeeper and speaks." },
    ],
    last_frame_context: "@maria smiles at the honeycomb.",
    sound: "Soft buzzing of bees.",
  });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel han producido." });
  const graph = makeGraph({ shots: [shot], lines: [line] });
  graph.series.visual_style = "Hand-painted anime";
  const compiled = compileShot({ graph, node, shot, lines: [line], modelId: GROK_VULCANO, previousShotLastFrameUrl: "https://x/prev-last.png" });

  const p = compiled.prompt;
  const order: [string, string][] = [
    ["references", "REFERENCES:\n<IMAGE_0> is Beekeeper"],
    ["style", "VISUAL STYLE"],
    ["camera", "CAMERA:\nSlow dolly push-in."],
    ["pose", "Start by holding the exact pose"],
    ["description", "Beekeeper from <IMAGE_0> gently lifts"],
    ["timeline", "0-2 s: Beekeeper lifts the frame."],
    ["end", "END STATE:\nThe last frame of the clip shows: Maria smiles"],
    ["dialogue", 'Maria (the person from <IMAGE_1>) says: "Mira cuánta miel han producido."'],
    ["language", "Natural dialogue in Spanish from Spain."],
    ["sound", "SOUND:\nSoft buzzing of bees. Sound effects synchronized with every visible action"],
    ["constraints", "No on-screen text, titles, subtitles, logos or watermarks."],
  ];
  let last = -1;
  for (const [label, frag] of order) {
    const idx = p.indexOf(frag);
    assert.ok(idx >= 0, `no se encontró el fragmento esperado para "${label}" en: ${p}`);
    assert.ok(idx > last, `"${label}" está fuera de orden en: ${p}`);
    last = idx;
  }
  assert.equal(p.split("Slow dolly push-in").length - 1, 1, "la cámara sale una sola vez");
  assert.ok(!p.includes('."."'), "sin doble punto tras la cita");
  assert.ok(!compiled.warnings.some((w) => w.includes("movimiento de cámara")), "una descripción solo de escena no avisa");
  // La frase de Maria cae en su tramo (desde 2 s), no al principio.
  assert.ok(p.includes("From 2.2 s to"), `el turno de Maria debe alinearse con su tramo: ${p}`);
}

// 8c) Alineado de frases con los tramos: gana el tramo que dice que habla, luego el que protagoniza.
{
  const { alignLineTimings } = await import("@/lib/r2v/compiler");
  const graph = makeGraph({ shots: [], lines: [] });
  const beats = [
    { from: 0, to: 3, action: "@beekeeper gesticula mirando a @maria." },
    { from: 3, to: 6, action: "@maria deja el cuadro y lo mira." },
    { from: 6, to: 10, action: "@beekeeper se ríe y @maria le contesta." },
  ];
  const lines = [makeLine({ id: "a", character_id: beekeeper.id, text: "Uno dos tres." }), makeLine({ id: "b", character_id: maria.id, text: "Cuatro cinco." })];
  const t = alignLineTimings(lines, beats, 10, graph)!;
  assert.equal(t[0].start, 0.3, JSON.stringify(t));
  assert.equal(t[1].start, 6.2, `la frase de Maria va al tramo en que «contesta»: ${JSON.stringify(t)}`);
}

// 8a) Plano sin personajes: sin cabecera de voces, sin recuento, sin "Characters:" del estilo; avisa
// si la descripción pide un rótulo.
{
  const shot = makeShot({ description: "Vista aérea del santuario al amanecer con el rótulo «GRECIA».", camera_motion: "Slow aerial push-in." });
  const base = makeGraph({ shots: [shot], lines: [] });
  const graph = { ...base, series: { ...base.series, visual_style_spec: { medium: "2D anime", palette: "warm ochre", light: "dawn", characters: "big expressive eyes", effects: "glowing auras" } as never } };
  const c = compileShot({ graph, node, shot, lines: [], modelId: GROK_VULCANO });
  assert.ok(!c.prompt.includes("exactly"), c.prompt);
  assert.ok(!c.prompt.includes("big expressive eyes"), "el dibujo de personajes no va en un plano sin personajes");
  assert.ok(c.prompt.includes("2D anime"), c.prompt);
  assert.ok(c.warnings.some((w) => w.includes("on_screen_text")), JSON.stringify(c.warnings));
}

// 8b) El encuadre va en la descripción (no avisa); el movimiento de cámara en ella sí avisa. No se
// compila ningún encuadre aparte a partir de `shot_type`.
{
  const ok = makeShot({ shot_type: "close_up", camera_motion: "Camera: static.", description: "Plano medio de @maria junto a la colmena." });
  const a = compileShot({ graph: makeGraph({ shots: [ok], lines: [] }), node, shot: ok, lines: [], modelId: GROK_VULCANO });
  assert.ok(!a.prompt.includes("Shot:"), a.prompt);
  assert.ok(!a.warnings.some((w) => w.includes("movimiento de cámara")), JSON.stringify(a.warnings));
  const bad = makeShot({ camera_motion: "Camera: static.", description: "Lento travelling de avance hacia @maria junto a la colmena." });
  const b = compileShot({ graph: makeGraph({ shots: [bad], lines: [] }), node, shot: bad, lines: [], modelId: GROK_VULCANO });
  assert.ok(b.warnings.some((w) => w.includes("«travelling»")), JSON.stringify(b.warnings));
}

console.log("compiler.test.ts OK");

// 9) Voz por referencia: narración con personaje cuenta como voz; Seedance vía Vulcano (Wiro) recibe
// `reference_audios` como array de URLs y admite varias voces; ImageRouter vía Vulcano no admite audio.
{
  const narr = makeLine({ id: "line_n", kind: "narration", character_id: maria.id, text: "Aquel verano todo cambió." });
  const shot = makeShot({ id: "shot_n", description: "Wide shot of the hives.", audio_mode: "references" });
  const graph = makeGraph({ shots: [shot], lines: [narr] });
  const x = compileShot({ graph, node, shot, lines: [narr], modelId: XAI });
  assert.deepEqual(x.payload.reference_audios, [{ voice_id: "eve" }], "la narración de un personaje debe adjuntar su voz");
  assert.ok(x.prompt.includes("speaks using <AUDIO_0>"));

  const s = compileShot({ graph, node, shot, lines: [narr], modelId: SEEDANCE_WIRO });
  assert.deepEqual(s.payload.reference_audios, ["https://cdn.example.com/maria-voice.mp3"], "Wiro: array de URLs");
  assert.equal("audio" in s.payload, false);
  assert.ok(s.prompt.includes("speaks using [Audio 1]"));

  const two = makeShot({ id: "shot_2v", description: "@maria and @beekeeper talk.", audio_mode: "references" });
  const l1 = makeLine({ id: "l1", character_id: maria.id, text: "Hola." });
  const l2 = makeLine({ id: "l2", character_id: beekeeper.id, text: "Buenas." });
  const beeVoz = { ...beekeeper, voice: { sample_url: "https://cdn.example.com/bee-voice.mp3", voice_ids: { xai: "rex" } } };
  const g2 = makeGraph({ shots: [two], lines: [l1, l2] });
  g2.characters = g2.characters.map((c) => (c.id === beekeeper.id ? beeVoz : c));
  const both = compileShot({ graph: g2, node, shot: two, lines: [l1, l2], modelId: SEEDANCE_WIRO });
  assert.deepEqual(both.blockers, [], "Wiro admite varias voces");
  assert.equal((both.payload.reference_audios as string[]).length, 2);
  assert.ok(both.prompt.includes("[Audio 1]") && both.prompt.includes("[Audio 2]"));

  const ir = compileShot({ graph, node, shot: { ...shot, audio_mode: "model" }, lines: [narr], modelId: SEEDANCE_IR_VULCANO });
  assert.equal("reference_audios" in ir.payload, false, "ImageRouter vía Vulcano no lleva audio");
  assert.ok(ir.prompt.includes("Aquel verano todo cambió."), "la narración sigue en el texto");
}

// 9b) Plano SIN ratio ni resolución propios: hereda los de la serie (9:16), no el primero de la lista
// del modelo (en Grok es «1:1» → salía vídeo cuadrado).
{
  const shot = { ...makeShot({ id: "shot_ar", description: "@maria smiles." }), aspect_ratio: null, resolution: null };
  const graph = makeGraph({ shots: [shot] });
  const g = compileShot({ graph, node, shot, lines: [], modelId: GROK_VULCANO });
  assert.equal(g.payload.aspect_ratio, "9:16", "Grok debe heredar el ratio de la serie");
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

// 11) Grok via Vulcano: 2 speakers produce reference_audios as wrapped objects (compiler output), prompt with <AUDIO_0>/<AUDIO_1>.
{
  const two = makeShot({ id: "shot_gv", description: "@maria and @beekeeper talk.", audio_mode: "references" });
  const l1 = makeLine({ id: "lgv1", character_id: maria.id, text: "Hola." });
  const l2 = makeLine({ id: "lgv2", character_id: beekeeper.id, text: "Buenas." });
  const g = makeGraph({ shots: [two], lines: [l1, l2] });
  const compiled = compileShot({ graph: g, node, shot: two, lines: [l1, l2], modelId: GROK_VULCANO });

  // El compilador produce [{voice_id: "eve"}, {voice_id: "rex"}] porque format: "voice_id"
  const audios = compiled.payload.reference_audios as Array<{ voice_id: string }>;
  assert.ok(Array.isArray(audios), "reference_audios debe ser array");
  assert.equal(audios.length, 2);
  assert.deepEqual(audios, [{ voice_id: "eve" }, { voice_id: "rex" }]);

  // El prompt usa <AUDIO_0> y <AUDIO_1>
  assert.ok(compiled.prompt.includes("speaks using <AUDIO_0>"));
  assert.ok(compiled.prompt.includes("speaks using <AUDIO_1>"));

  // Voices plan
  assert.equal(compiled.voices.length, 2);
  assert.equal(compiled.voices[0].tag, "<AUDIO_0>");
  assert.equal(compiled.voices[0].value, "eve");
  assert.equal(compiled.voices[1].tag, "<AUDIO_1>");
  assert.equal(compiled.voices[1].value, "rex");
}

// 12) Grok via Vulcano: max 3 voices blocker.
{
  // Necesitamos 4 personajes con voces para superar el límite de 3
  const char3: typeof maria = {
    ...maria,
    id: "char_3",
    name: "Third",
    alias: "third",
    voice: { voice_ids: { xai: "luna" } },
  };
  const char4: typeof maria = {
    ...maria,
    id: "char_4",
    name: "Fourth",
    alias: "fourth",
    voice: { voice_ids: { xai: "sirius" } },
  };

  const shot = makeShot({ id: "shot_4v", description: "Four people talk.", audio_mode: "references" });
  const l1 = makeLine({ id: "l4v1", character_id: maria.id, text: "1" });
  const l2 = makeLine({ id: "l4v2", character_id: beekeeper.id, text: "2" });
  const l3 = makeLine({ id: "l4v3", character_id: char3.id, text: "3" });
  const l4 = makeLine({ id: "l4v4", character_id: char4.id, text: "4" });

  const graph = makeGraph({
    characters: [maria, beekeeper, char3, char4],
    shots: [shot],
    lines: [l1, l2, l3, l4],
  });

  const compiled = compileShot({ graph, node, shot, lines: [l1, l2, l3, l4], modelId: GROK_VULCANO });
  assert.ok(compiled.blockers.some((b) => b.includes("admite 3 voz")), "4 voces deben bloquear (max 3)");
  assert.equal("reference_audios" in compiled.payload, false);
}

// 13) Grok via Vulcano: image refs with <IMAGE_0>, plain URL array (not wrapped).
{
  const shot = makeShot({ id: "shot_gi", description: "@maria and @beekeeper" });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: GROK_VULCANO });

  const images = compiled.payload.reference_images as string[];
  assert.ok(Array.isArray(images), "reference_images debe ser array de URLs planas");
  assert.equal(images.length, 2);
  // Orden de primera mención: maria, luego beekeeper
  assert.equal(images[0], maria.sheet_url);
  assert.equal(images[1], beekeeper.sheet_url);

  // Tags empiezan en 0
  assert.equal(compiled.aliasMap.maria, "<IMAGE_0>");
  assert.equal(compiled.aliasMap.beekeeper, "<IMAGE_1>");
}

// 14) Continuidad y turnos (16-12-2026): estado inicial de un "continue", recuento de personas, cada
//     réplica atada a su cara/voz con su turno, quién calla, y sin «No other speech or music».
{
  const { lineTimings } = await import("@/lib/r2v/compiler");
  const shot = makeShot({ id: "shot_cont", transition: "continue", duration_seconds: 6, description: "@maria hands the honeycomb to @beekeeper." });
  const l1 = makeLine({ id: "l1", character_id: maria.id, text: "Toma, es la última que queda." });
  const l2 = makeLine({ id: "l2", order_index: 1, character_id: beekeeper.id, speaker: "Beekeeper", text: "Gracias, María." });
  const graph = makeGraph({ shots: [shot], lines: [l1, l2] });
  const startState = { text: "@maria stands on the left holding ONE honeycomb; @beekeeper sits on the right.", source: "planned" as const };

  const withFrame = compileShot({ graph, node, shot, lines: [l1, l2], modelId: GROK_VULCANO, previousShotLastFrameUrl: "https://x/prev.png", startState });
  const p = withFrame.prompt;
  const iState = p.indexOf("The clip opens exactly on the input frame, where the previous clip ended: Maria stands on the left holding ONE honeycomb; Beekeeper sits on the right.");
  const iCount = p.indexOf("The main characters in this shot are exactly 2: Maria and Beekeeper.");
  const iDesc = p.indexOf("Maria from <IMAGE_0> hands the honeycomb");
  assert.ok(iState >= 0 && iCount > iState && iDesc > iCount, `orden estado → recuento → descripción: ${p}`);
  assert.ok(p.includes("nobody walks in, sits down again or appears twice"), p);
  assert.ok(/holding the exact pose/i.test(p), "con fotograma real sí se pide mantener la pose");
  assert.ok(/From 0\.3 s to [\d.]+ s, Maria \(the person from <IMAGE_0>\) says: "Toma, es la última que queda\."/.test(p), p);
  assert.ok(/From [\d.]+ s to [\d.]+ s, Beekeeper \(the person from <IMAGE_1>\) says: "Gracias, María\."/.test(p), p);
  assert.ok(p.includes("Only one person speaks at a time, in this order: Maria, then Beekeeper."), p);
  assert.ok(!p.includes("No other speech or music"), "la música la decide solo la cláusula de banda sonora");

  // Sin fotograma del anterior: el estado inicial va igual, pero no se habla de «input frame» ni de pose.
  const noFrame = compileShot({ graph, node, shot, lines: [l1, l2], modelId: GROK_VULCANO, startState });
  assert.ok(noFrame.prompt.includes("At the start of the clip, exactly where the previous clip ended: Maria stands"), noFrame.prompt);
  assert.ok(!/input frame|holding the exact pose/i.test(noFrame.prompt), noFrame.prompt);

  // Un corte no hereda estado inicial aunque se le pase.
  const cut = compileShot({ graph, node, shot: { ...shot, transition: "cut" }, lines: [l1, l2], modelId: GROK_VULCANO, startState });
  assert.ok(!cut.prompt.includes("previous clip ended"), cut.prompt);

  // Voz por referencia: la etiqueta de audio va en la misma frase que la cara y el texto.
  const refShot = { ...shot, audio_mode: "references" as const };
  const g2 = makeGraph({ shots: [refShot], lines: [l1] });
  const withVoice = compileShot({ graph: g2, node, shot: refShot, lines: [l1], modelId: SEEDANCE_WIRO });
  assert.ok(/Maria \(the person from \[Image \d+\]\), with the voice of \[Audio 1\], says: "Toma/.test(withVoice.prompt), withVoice.prompt);
  assert.ok(withVoice.prompt.includes("Beekeeper does not speak at any point and keeps their mouth closed."), withVoice.prompt);

  // Turnos: ~2,5 palabras/s y comprimidos si no caben en el clip.
  const t = lineTimings([{ text: "uno dos tres cuatro cinco" }, { text: "seis siete" }], 10);
  assert.deepEqual(t[0], { start: 0.3, end: 2.3 });
  assert.ok(t[1].start > t[0].end);
  const tight = lineTimings([{ text: "a b c d e f g h i j" }, { text: "k l m n o p q r s t" }], 4);
  assert.ok(tight[1].end <= 4, `comprimido al clip: ${JSON.stringify(tight)}`);
  // Y si no cabe, se avisa (no se bloquea).
  const long = makeLine({ id: "l3", order_index: 2, character_id: maria.id, text: "Esta réplica es demasiado larga para un clip de seis segundos con otras dos delante." });
  const crowded = compileShot({ graph: makeGraph({ shots: [shot], lines: [l1, l2, long] }), node, shot, lines: [l1, l2, long], modelId: GROK_VULCANO });
  assert.ok(crowded.warnings.some((w) => /no cabe holgada en 6 s/.test(w)), JSON.stringify(crowded.warnings));
  assert.ok(!withFrame.warnings.some((w) => /no cabe/.test(w)), "dos réplicas cortas caben en 6 s");
}

// 15) Estilo visual de la serie en TODOS los clips, también sin personajes (16-12-2026: un plano de
//     establecimiento salió fotorrealista en una serie de anime porque el prompt no llevaba el estilo).
{
  const { series } = await import("./_fixtures");
  const shot = makeShot({ id: "shot_est", description: "Plano general del colmenar al amanecer." });
  const styled = makeGraph({ shots: [shot], series: { ...series, visual_style: "Anime shōnen de los 90, cel shading, colores vivos" } });
  const a = compileShot({ graph: styled, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(a.prompt.includes("VISUAL STYLE (whole series: the rendering look is mandatory in every frame):\nAnime shōnen de los 90, cel shading, colores vivos."), a.prompt);
  assert.ok(a.prompt.indexOf("VISUAL STYLE") < a.prompt.indexOf("Plano general"), "el estilo va antes que la descripción");
  assert.ok(a.prompt.includes("Keep this style in every frame"), a.prompt);
  assert.ok(!a.warnings.some((w) => /estilo visual/.test(w)));
  // Sin estilo guardado: el género como pista, y aviso.
  const unstyled = makeGraph({ shots: [shot], series: { ...series, visual_style: null, visual_style_spec: null, genre: "anime shōnen de aventuras" } });
  const b = compileShot({ graph: unstyled, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(b.prompt.includes("mandatory in every frame):\nanime shōnen de aventuras."), b.prompt);
  assert.ok(b.warnings.some((w) => /no tiene estilo visual guardado/.test(w)), JSON.stringify(b.warnings));
}

// 16) Fallos del 20-12-2026: luz de la escena sobre la luz base, ojos que no cambian con un efecto, y
//     boca que se mueve al hablar (con aviso si el tramo invita a hablar con los labios cerrados).
{
  const shot = makeShot({
    id: "shot_fx",
    description: "Primer plano de @maria al amanecer, sol bajo en el horizonte.",
    timeline: [
      { from: 0, to: 2, action: "@maria alza la vista." },
      { from: 2, to: 4, action: "@maria le dice su amenaza en voz baja, con media sonrisa fría." },
    ],
  });
  const line = makeLine({ id: "lfx", shot_id: "shot_fx", character_id: maria.id, text: "Ni se te ocurra." });
  const base = makeGraph({ shots: [shot], lines: [line] });
  const graph = { ...base, series: { ...base.series, visual_style_spec: { medium: "2D anime", light: "bright midday sun" } as never } };
  const c = compileShot({ graph, node, shot, lines: [line], modelId: SEEDANCE_WIRO });
  assert.ok(c.prompt.includes("Base light, only when the scene does not set its own time of day or light: bright midday sun."), c.prompt);
  assert.ok(c.prompt.includes("eye colour") && c.prompt.includes("effects never change them"), c.prompt);
  assert.ok(c.prompt.includes("visibly opens and moves their mouth"), c.prompt);
  // 21-12-2026: ya no es un aviso; el compilador añade al tramo que quien habla mueve los labios.
  assert.ok(c.prompt.includes("2-4 s: Maria le dice su amenaza en voz baja, con media sonrisa fría, y quien habla lo hace moviendo los labios."), c.prompt);
  assert.ok(!c.warnings.some((w) => w.includes("moviendo los labios")), JSON.stringify(c.warnings));
  const fixed = { ...shot, timeline: [shot.timeline![0], { from: 2, to: 4, action: "@maria le dice su amenaza en voz baja, moviendo despacio los labios." }] };
  const c2 = compileShot({ graph: { ...graph, shots: [fixed] }, node, shot: fixed, lines: [line], modelId: SEEDANCE_WIRO });
  assert.ok(c2.prompt.includes("2-4 s: Maria le dice su amenaza en voz baja, moviendo despacio los labios."), c2.prompt);
  assert.ok(!c2.prompt.includes("quien habla lo hace moviendo"), "si ya mueve los labios, no se añade");
}

// 17) Imágenes de referencia SOLO de los @alias de la descripción (20-12-2026): un personaje fijado en el
//     plano o nombrado en la línea de tiempo sin @alias en la descripción no se adjunta ni se cuenta, y avisa.
{
  const shot = makeShot({
    id: "shot_only_desc",
    description: "Plano general del colmenar al amanecer.",
    character_ids: [maria.id],
    timeline: [{ from: 0, to: 4, action: "@beekeeper cruza al fondo." }],
  });
  const graph = makeGraph({ shots: [shot], lines: [] });
  const c = compileShot({ graph, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.equal("reference_images" in c.payload && (c.payload.reference_images as string[]).length > 0, false, JSON.stringify(c.payload));
  assert.ok(!c.prompt.includes("exactly"), c.prompt);
  assert.ok(c.warnings.some((w) => w.includes("Maria") && w.includes("Beekeeper") && w.includes("@alias")), JSON.stringify(c.warnings));
  assert.deepEqual(c.line_timings, []);
}

console.log("compiler.test.ts OK");

// 18) Una frase que no cabe en su tramo (acaba dentro del siguiente) avisa con el prefijo del tramo.
{
  const shot = makeShot({
    id: "s_over", provider: "wiroai", model: "bytedance/seedance-2-5-reference", duration_seconds: 8,
    description: "@maria y @beekeeper junto a la colmena.",
    timeline: [
      { from: 0, to: 2, action: "@maria dice algo a @beekeeper." },
      { from: 2, to: 8, action: "@beekeeper la mira en silencio." },
    ],
  });
  const line = makeLine({ id: "l_over", shot_id: "s_over", character_id: maria.id, text: "Mira cuánta miel han producido este año las abejas del valle." });
  const g = makeGraph({ shots: [shot], lines: [line] });
  const c = compileShot({ graph: g, node, shot, lines: [line], modelId: SEEDANCE_WIRO });
  assert.ok(c.warnings.some((w) => /^Tramo 0-2 s: la frase de Maria/.test(w) && /alarga este tramo o acorta la frase/.test(w)), c.warnings.join(" | "));
}
console.log("compiler 18: OK");

// 19) La segunda mención de un @alias en la descripción va por su nombre, nunca como `[Image n]` suelto.
{
  const shot = makeShot({
    id: "s_twice", provider: "wiroai", model: "bytedance/seedance-2-5-reference", duration_seconds: 5,
    description: "@maria junto a la colmena; a su lado, el panal que @maria recogerá.",
  });
  const g = makeGraph({ shots: [shot], lines: [] });
  const c = compileShot({ graph: g, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  const scene = c.prompt.slice(c.prompt.indexOf("SCENE"));
  assert.ok(/Maria from \[Image \d+\] junto/.test(scene), scene);
  assert.ok(scene.includes("que Maria recogerá"), scene);
}
console.log("compiler 19: OK");

// 20) Verbos de habla ampliados: «pronuncia el juramento» lleva la frase a su tramo, no al principio.
{
  const { alignLineTimings } = await import("@/lib/r2v/compiler");
  const graph = makeGraph({ shots: [], lines: [] });
  const beats = [
    { from: 0, to: 2, action: "@maria toma aire y mira a su alrededor." },
    { from: 2, to: 8, action: "@maria pronuncia el juramento moviendo los labios." },
  ];
  const lines = [makeLine({ id: "j", character_id: maria.id, text: "Juro proteger este valle." })];
  const t = alignLineTimings(lines, beats, 8, graph)!;
  assert.equal(t[0].start, 2.2, JSON.stringify(t));
}
console.log("compiler 20: OK");

// 21) El recuento es de los personajes con ficha: deja sitio a los figurantes que pide la escena.
{
  const shot = makeShot({
    id: "s_extras", provider: "wiroai", model: "bytedance/seedance-2-5-reference", duration_seconds: 5,
    description: "@maria y @beekeeper ante siete apicultores figurantes en fila.",
  });
  const g = makeGraph({ shots: [shot], lines: [] });
  const c = compileShot({ graph: g, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(c.prompt.includes("The main characters in this shot are exactly 2: Maria and Beekeeper."), c.prompt);
  assert.ok(c.prompt.includes("Besides them, only the extras the scene describes may appear, if any."), c.prompt);
}
console.log("compiler 21: OK");

// 22) Una transformación a propósito no choca con la regla de identidad (y sin ella, la regla de siempre).
{
  const mk = (id: string, action: string) =>
    makeShot({
      id, provider: "wiroai", model: "bytedance/seedance-2-5-reference", duration_seconds: 6,
      description: "Plano medio de @maria junto a la colmena.",
      timeline: [{ from: 0, to: 6, action }],
    });
  const tr = mk("s_tr", "@maria se convierte en piedra desde los pies hasta el pelo.");
  const g1 = makeGraph({ shots: [tr], lines: [] });
  const c1 = compileShot({ graph: g1, node, shot: tr, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(c1.prompt.includes("except for the transformation the scene and the timeline describe"), c1.prompt);
  assert.ok(c1.prompt.includes("only the transformation the scene describes changes them"), c1.prompt);
  const plain = mk("s_plain", "@maria sonríe y recoge un panal.");
  const g2 = makeGraph({ shots: [plain], lines: [] });
  const c2 = compileShot({ graph: g2, node, shot: plain, lines: [], modelId: SEEDANCE_WIRO });
  assert.ok(c2.prompt.includes("glows, flashes and other effects never change them."), c2.prompt);
  assert.ok(!c2.prompt.includes("transformation"), c2.prompt);
}
console.log("compiler 22: OK");

// 23) «lee» es verbo de habla: la frase va al tramo de lectura, no al de silencio (E2, clip 11, 21-12-2026).
{
  const { alignLineTimings } = await import("@/lib/r2v/compiler");
  const graph = makeGraph({ shots: [], lines: [] });
  const beats = [
    { from: 0, to: 2, action: "@maria baja la mirada hacia el pergamino, con la boca cerrada." },
    { from: 2, to: 6, action: "@maria lee en voz baja, despacio." },
  ];
  const lines = [makeLine({ id: "r", character_id: maria.id, text: "Aquí dice hijo de Umbreth." })];
  const t = alignLineTimings(lines, beats, 6, graph)!;
  assert.equal(t[0].start, 2.2, JSON.stringify(t));
}
console.log("compiler 23: OK");

// 24) Continuity states: estados iniciales de personajes/objetos en START STATE.
{
  const shot = makeShot({
    transition: "continue",
    description: "@maria stands with the crown on her head.",
    continuity_states: [
      { ref: "maria", kind: "character", state: "corona en la cabeza" },
      { ref: "espada", kind: "prop", state: "envainada en el cinturón" },
    ],
  });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: GROK_VULCANO, previousShotLastFrameUrl: "https://x/prev.png" });
  assert.ok(compiled.prompt.includes("START STATE"));
  assert.ok(compiled.prompt.includes("Initial states at the start of the clip: Maria: corona en la cabeza; espada: envainada en el cinturón"));
}
console.log("compiler 24: OK");

// 25) Narration mode \"montage\": la narración NO va en el clip, solo el diálogo en cuadro.
{
  const shot = makeShot({ description: "@maria smiles." });
  const lineDialogue = makeLine({ id: "line_d", character_id: maria.id, text: "Mira cuánta miel." });
  const lineNarration = makeLine({ id: "line_n", kind: "narration", character_id: beekeeper.id, text: "Había muchas abejas ese año." });
  const graphMontage = makeGraph({ shots: [shot], lines: [lineDialogue, lineNarration] });
  graphMontage.series.production_settings = {
    provider: "wiroai",
    model: "wiroai_dynamic",
    resolution: "720p",
    aspect_ratio: "9:16",
    soundtrack: { enabled: true },
    narration_mode: "montage",
    prompt_style: "sections",
  };
  const compiledMontage = compileShot({ graph: graphMontage, node, shot, lines: [lineDialogue, lineNarration], modelId: GROK_VULCANO });
  assert.ok(compiledMontage.prompt.includes("Mira cuánta miel"), "el diálogo debe estar en el prompt");
  assert.ok(!compiledMontage.prompt.includes("Había muchas abejas ese año"), "la narración NO debe estar en el prompt con narration_mode:montage");
  // Con 1 línea, lineTimings devuelve null (sin turnos), así que line_timings queda vacío.
  assert.equal(compiledMontage.line_timings.length, 0, `con 1 línea no hay turnos (tiene ${compiledMontage.line_timings.length})`);

  // Con narration_mode \"clip\", sí va.
  const graphClip = makeGraph({ shots: [shot], lines: [lineDialogue, lineNarration] });
  graphClip.series.production_settings = {
    provider: "wiroai",
    model: "wiroai_dynamic",
    resolution: "720p",
    aspect_ratio: "9:16",
    soundtrack: { enabled: true },
    narration_mode: "clip",
    prompt_style: "sections",
  };
  const compiledClip = compileShot({ graph: graphClip, node, shot, lines: [lineDialogue, lineNarration], modelId: GROK_VULCANO });
  assert.ok(compiledClip.prompt.includes("Había muchas abejas ese año"), "la narración debe estar con narration_mode:clip");
  assert.equal(compiledClip.line_timings.length, 2, "diálogo y narración deben tener timing");
}
console.log("compiler 25: OK");

console.log("✓ Todos los tests de compiler.ts pasaron (incluyendo continuity_states y narration_mode).");


// La localización del plano va siempre como referencia, aunque la descripción no la nombre con @ (E1,
// 22-12-2026: el plano 19 sin la ficha de la forja salió «al aire libre»). Al final, sin mover las demás.
{
  const shot = makeShot({ description: "Close-up of @maria, looking left, in the warm light of the apiary.", location_id: "loc_apiary" });
  const graph = makeGraph({ shots: [shot] });
  const compiled = compileShot({ graph, node, shot, lines: [], modelId: SEEDANCE_WIRO });
  assert.deepEqual(compiled.refs.map((r) => r.alias), ["maria", "apiary"], "maria primero, la localización al final");
  assert.ok((compiled.payload.reference_images as unknown[]).length === 2, "se envían las dos imágenes");
  assert.ok(/Apiary/.test(compiled.prompt) && /architecture, layout and landmarks/.test(compiled.prompt), "el prompt dice qué es esa imagen");
  // Si ya la nombra, no se duplica; sin location_id, nada cambia.
  const named = makeShot({ description: "@maria walks through @apiary.", location_id: "loc_apiary" });
  assert.equal(compileShot({ graph: makeGraph({ shots: [named] }), node, shot: named, lines: [], modelId: SEEDANCE_WIRO }).refs.filter((r) => r.alias === "apiary").length, 1);
  const noLoc = makeShot({ description: "Close-up of @maria." });
  assert.deepEqual(compileShot({ graph: makeGraph({ shots: [noLoc] }), node, shot: noLoc, lines: [], modelId: SEEDANCE_WIRO }).refs.map((r) => r.alias), ["maria"]);
  // Objetos fijados en el plano (prop_ids) sin @: también van (E1, plano 25 sin la ficha del medallón).
  const withProp = makeShot({ description: "Close-up of @maria holding the smoker.", prop_ids: ["prop_smoker"], location_id: "loc_apiary" });
  assert.deepEqual(compileShot({ graph: makeGraph({ shots: [withProp] }), node, shot: withProp, lines: [], modelId: SEEDANCE_WIRO }).refs.map((r) => r.alias), ["maria", "apiary", "smoker"]);
  // Con un objeto nombrado, el lugar añadido va delante de él (orden que Muse acepta).
  const propNamed = makeShot({ description: "Close-up of @maria holding @smoker.", location_id: "loc_apiary" });
  assert.deepEqual(compileShot({ graph: makeGraph({ shots: [propNamed] }), node, shot: propNamed, lines: [], modelId: SEEDANCE_WIRO }).refs.map((r) => r.alias), ["maria", "apiary", "smoker"]);
  // Aunque el texto nombre el lugar DESPUÉS del objeto, el objeto va detrás.
  const late = makeShot({ description: "@maria holds @smoker in @apiary." });
  assert.deepEqual(compileShot({ graph: makeGraph({ shots: [late] }), node, shot: late, lines: [], modelId: SEEDANCE_WIRO }).refs.map((r) => r.alias), ["maria", "apiary", "smoker"]);
  console.log("✓ la localización y los objetos del plano viajan siempre como referencia");
}
