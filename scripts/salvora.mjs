// Autoría completa de "La Luz de Sálvora" en .data/db.json (idempotente).
// Reemplaza la serie salvora y todo su contenido. No toca "El contrato".
import { promises as fs } from "fs";
import path from "path";

const DB = path.join(process.cwd(), ".data", "db.json");
const SID = "slv_salvora";
const now = new Date().toISOString();

const db = JSON.parse(await fs.readFile(DB, "utf8"));
for (const k of ["series","characters","locations","variables","nodes","choices","shots","lines"]) {
  db[k] = (db[k] ?? []).filter((r) => (k === "series" ? r.id !== SID : r.series_id !== SID));
}

db.series.push({
  id: SID, title: "La Luz de Sálvora",
  logline: "Doce años después de la desaparición de su hermana, una bióloga vuelve a la isla cuyo faro acaba de encenderse solo.",
  synopsis: "Lucía Varela regresa a Sálvora, el peñasco de granito y niebla a la entrada de la ría, cuando alguien ve encenderse el faro que lleva doce años apagado —desde la noche en que Irene desapareció—. Lo que encuentra arriba no es un recuerdo: es una señal. Y la bitácora está escrita con su propia letra.",
  genre: "terror / misterio", tone: "opresivo, atmosférico, gótico atlántico",
  format: "interactive", language: "es-ES", aspect_ratio: "9:16", status: "writing",
  cover_url: null, owner: null, created_at: now, updated_at: now,
});

const chars = [
  { id: "slv_narrador", name: "Narrador", age: null, role: "Voz en off", voice_id: "Charon",
    description: "Voz en off grave y pausada; distante pero íntima, como quien ya conoce el final de la historia." ,
    image_prompt: null },
  { id: "slv_lucia", name: "Lucía Varela", age: 34, role: "Protagonista", voice_id: "Kore",
    description: "Mujer gallega de 34 años, bióloga marina. Pelo castaño oscuro corto y húmedo, piel pálida, ojeras, ojos verdes intensos. Chubasquero amarillo gastado sobre jersey de lana. Determinación contenida sobre un duelo no cerrado.",
    image_prompt: "Cinematic vertical portrait 9:16 of a 34-year-old Galician woman, marine biologist, short wet dark-brown hair, pale skin, intense green eyes, worn yellow raincoat over wool sweater, standing on wet granite rocks before an old stone lighthouse at dusk, cold Atlantic fog, moody gothic horror-thriller atmosphere, volumetric light, photorealistic film still, 35mm" },
  { id: "slv_irene", name: "Irene Varela", age: 29, role: "La hermana desaparecida", voice_id: "Leda",
    description: "Hermana menor de Lucía, 29 años cuando desapareció. Pelo largo claro, rostro dulce y frágil. Aparece solo como voz (radio, recuerdo, susurro), nunca del todo presente.",
    image_prompt: "Cinematic vertical portrait 9:16 of a fragile 29-year-old woman with long light hair, soft pale face, faded and slightly translucent, standing inside a dark lighthouse lantern room lit by a slow rotating beam, ghostly melancholic atmosphere, grain, photorealistic film still" },
  { id: "slv_mateo", name: "Mateo", age: 71, role: "El farero", voice_id: "Fenrir",
    description: "Anciano farero, 71 años, piel curtida por la sal, barba blanca, ojos acuosos. Habla poco y advierte mucho. Guarda la isla y su secreto.",
    image_prompt: "Cinematic vertical portrait 9:16 of a weathered 71-year-old lighthouse keeper, white beard, salt-cured skin, watery eyes, oilskin coat, by a dim fireplace in a stone cottage at night, candlelight, gothic Atlantic horror atmosphere, photorealistic film still" },
];
for (const c of chars) db.characters.push({ series_id: SID, base_image_url: null, created_at: now, ...c });

const locs = [
  { id: "slv_isla", name: "La isla y el embarcadero", description: "Peñasco de granito, niebla baja, un embarcadero de piedra resbaladizo y el faro recortado al fondo contra el cielo de plomo.",
    image_prompt: "Vertical 9:16 cinematic wide shot of a rocky granite Atlantic island at dusk, low fog, slippery stone jetty, a tall stone lighthouse silhouetted against a leaden sky, cold moody horror atmosphere, photorealistic film still" },
  { id: "slv_faro", name: "El faro de Sálvora", description: "Interior del faro: escalera de caracol de hierro, paredes de cal descascarillada, olor a sal y a aceite quemado; arriba, la linterna y la óptica girando sola.",
    image_prompt: "Vertical 9:16 cinematic interior of an old lighthouse, cast-iron spiral staircase, peeling whitewashed walls, dim amber light, rotating lantern optic at the top, eerie gothic horror atmosphere, volumetric light, photorealistic film still" },
  { id: "slv_casa", name: "La casa del farero", description: "Casa baja de piedra junto al faro, una lumbre encendida, una taza aún caliente, redes y una radio antigua.",
    image_prompt: "Vertical 9:16 cinematic interior of a small stone keeper's cottage at night, lit fireplace, old fishing nets, a vintage radio, a steaming cup on the table, candlelight, unsettling atmosphere, photorealistic film still" },
];
for (const l of locs) db.locations.push({ series_id: SID, image_url: null, created_at: now, ...l });

const vars = [
  { id: "slv_pistas", name: "pistas", initial_value: "0", description: "Cuánto ha descubierto Lucía sobre lo que pasó realmente." },
  { id: "slv_miedo", name: "miedo", initial_value: "0", description: "Tensión / terror acumulado." },
  { id: "slv_contacto", name: "contacto", initial_value: "0", description: "1 si Lucía ha respondido a la señal de Irene." },
];
for (const v of vars) db.variables.push({ series_id: SID, ...v });

const nodes = [
  { id: "slv_n1", code: "N1", title: "La isla de Sálvora", summary: "Lucía desembarca de noche; el faro, apagado 12 años, está encendido.", loc: "slv_isla", start: true, pos: [300, 0] },
  { id: "slv_n2a", code: "N2A", title: "La escalera de caracol", summary: "Entra al faro; la bitácora tiene la letra de Irene.", loc: "slv_faro", pos: [110, 170] },
  { id: "slv_n2b", code: "N2B", title: "La casa del farero", summary: "Una lumbre encendida y Mateo, que la advierte.", loc: "slv_casa", pos: [500, 170] },
  { id: "slv_n3", code: "N3", title: "La linterna", summary: "Arriba, la óptica gira sola y una radio repite coordenadas con la voz de Irene.", loc: "slv_faro", pos: [300, 340] },
  { id: "slv_n4a", code: "N4A", title: "La respuesta", summary: "Lucía responde a la radio; algo responde desde el mar.", loc: "slv_faro", pos: [120, 510] },
  { id: "slv_n4b", code: "N4B", title: "La oscuridad", summary: "Lucía apaga la luz; Mateo grita que era lo único que los mantenía fuera.", loc: "slv_faro", pos: [480, 510] },
  { id: "slv_n5", code: "N5", title: "La última página", summary: "El giro: la última entrada de la bitácora, fechada esta noche, está escrita con la letra de Lucía.", loc: "slv_faro", pos: [300, 680] },
  { id: "slv_fa", code: "FINAL_A", title: "La señal", summary: "Una luz se acerca desde el mar. Continuará.", loc: "slv_isla", ending: "La señal · Continuará", pos: [120, 850] },
  { id: "slv_fb", code: "FINAL_B", title: "Lo que sube", summary: "En la escalera, muy abajo, algo empieza a subir. Continuará.", loc: "slv_faro", ending: "Lo que sube · Continuará", pos: [480, 850] },
];
for (const n of nodes) db.nodes.push({
  id: n.id, series_id: SID, code: n.code, title: n.title, summary: n.summary, script: null,
  location_id: n.loc ?? null, is_start: !!n.start, is_ending: !!n.ending, ending_label: n.ending ?? null,
  pos_x: n.pos[0], pos_y: n.pos[1], created_at: now, updated_at: now,
});

const choices = [
  ["slv_n1", "slv_n2a", "Subir directa al faro", "miedo += 1", 0],
  ["slv_n1", "slv_n2b", "Rodear la casa del farero primero", null, 1],
  ["slv_n2a", "slv_n3", "Subir a la linterna", "pistas += 1", 0],
  ["slv_n2b", "slv_n3", "Ir al faro a buscar a Irene", "pistas += 1", 0],
  ["slv_n3", "slv_n4a", "Responder a la radio", "contacto = 1", 0],
  ["slv_n3", "slv_n4b", "Apagar la luz y acabar con esto", "miedo += 1", 1],
  ["slv_n4a", "slv_n5", "Abrir de nuevo la bitácora", null, 0],
  ["slv_n4b", "slv_n5", "Abrir de nuevo la bitácora", null, 0],
  ["slv_n5", "slv_fa", "Mirar por el cristal hacia el mar", null, 0],
  ["slv_n5", "slv_fb", "Bajar corriendo del faro", "miedo += 1", 1],
];
choices.forEach(([f, t, label, effect, oi], i) => db.choices.push({
  id: `slv_c${i + 1}`, series_id: SID, from_node_id: f, to_node_id: t, label, effect: effect ?? null, order_index: oi, created_at: now,
}));

// Guion hablado: narración (N) + diálogos. [node, kind, charId, speaker, text, direction]
const L = [
  ["slv_n1","narration","slv_narrador","Narrador","Sálvora. Un peñasco de granito y niebla a la entrada de la ría. Su faro llevaba doce años apagado. Desde la noche en que Irene desapareció.","grave, pausado"],
  ["slv_n1","dialogue","slv_lucia","Lucía","Doce años. Y esta noche, desde el continente, alguien ha visto su luz encenderse.","incrédula, en voz baja"],
  ["slv_n1","narration","slv_narrador","Narrador","Lucía Varela volvió a pisar la isla que se había jurado no volver a ver.","sobrio"],
  ["slv_n1","dialogue","slv_lucia","Lucía","Si hay alguien ahí arriba… voy a averiguar quién.","decidida"],

  ["slv_n2a","narration","slv_narrador","Narrador","La puerta del faro cedió sin llave. Dentro, el aire olía a sal y a aceite quemado.","tenso"],
  ["slv_n2a","dialogue","slv_lucia","Lucía","La bitácora sigue aquí… y esta es la letra de mi hermana.","un nudo en la garganta"],
  ["slv_n2a","dialogue","slv_irene","Irene","Si lees esto, Lucía, es que la luz te ha traído. No subas sola.","susurro frágil, desde el recuerdo"],

  ["slv_n2b","narration","slv_narrador","Narrador","La casa del farero debería estar vacía. Pero había una lumbre encendida y una taza todavía caliente.","inquietante"],
  ["slv_n2b","dialogue","slv_mateo","Mateo","No deberías haber venido de noche. La luz llama a lo que no sabe volver.","áspero, grave, advirtiendo"],
  ["slv_n2b","dialogue","slv_lucia","Lucía","¿Quién es usted? ¿Dónde está Irene?","alarmada"],
  ["slv_n2b","dialogue","slv_mateo","Mateo","Tu hermana cuida el faro. Igual que lo cuidaste tú.","enigmático"],

  ["slv_n3","narration","slv_narrador","Narrador","Arriba, la óptica giraba sola. Y una radio vieja repetía, en bucle, las mismas coordenadas.","creciente desasosiego"],
  ["slv_n3","dialogue","slv_irene","Irene","…cuarenta y dos grados norte… no apaguéis la luz… no la apaguéis…","voz de radio, entrecortada"],
  ["slv_n3","dialogue","slv_lucia","Lucía","Es su voz. Es Irene. Está… viva.","entre el pánico y la esperanza"],

  ["slv_n4a","dialogue","slv_lucia","Lucía","Irene, soy yo. Estoy en el faro. Dime qué hago.","temblorosa"],
  ["slv_n4a","dialogue","slv_irene","Irene","Mantén la luz. Mientras brille, no pueden subir. Ya casi estoy ahí.","urgente, lejana"],
  ["slv_n4a","narration","slv_narrador","Narrador","En el mar negro, muy lejos, otra luz parpadeó. Una respuesta.","sobrecogido"],

  ["slv_n4b","dialogue","slv_lucia","Lucía","Doce años persiguiendo a un fantasma. Se acabó.","rabia contenida"],
  ["slv_n4b","narration","slv_narrador","Narrador","Lucía tiró del interruptor. El faro se apagó. Y la isla entera contuvo el aliento.","seco, definitivo"],
  ["slv_n4b","dialogue","slv_mateo","Mateo","¡No! ¡Era lo único que los mantenía fuera!","grito desgarrado, lejano"],

  ["slv_n5","narration","slv_narrador","Narrador","Entonces Lucía volvió a abrir la bitácora. La última entrada estaba fechada esta misma noche.","lento, helador"],
  ["slv_n5","dialogue","slv_lucia","Lucía","No puede ser. Esta letra… es mía. La he escrito yo.","terror puro, un hilo de voz"],
  ["slv_n5","dialogue","slv_irene","Irene","Siempre vuelves, Lucía. Todas las noches vuelves.","susurro muy cercano"],

  ["slv_fa","narration","slv_narrador","Narrador","Al otro lado del cristal, la luz del mar se acercaba. Y no era un barco.","suspendido"],
  ["slv_fa","dialogue","slv_lucia","Lucía","Irene… ¿qué sois ahora?","quebrada"],
  ["slv_fa","narration","slv_narrador","Narrador","La radio crepitó una última vez antes de callar. Continuará.","cierre, caer a negro"],

  ["slv_fb","narration","slv_narrador","Narrador","En la escalera de caracol, muy abajo, algo empezó a subir. Pasos mojados, uno tras otro.","terror ascendente"],
  ["slv_fb","dialogue","slv_lucia","Lucía","Vuelve a encenderse. Por favor, vuelve a encenderse.","súplica en un susurro"],
  ["slv_fb","narration","slv_narrador","Narrador","El faro permaneció a oscuras. Continuará.","cierre, caer a negro"],
];
const perNode = {};
L.forEach(([node, kind, cid, speaker, text, direction], i) => {
  perNode[node] = (perNode[node] ?? 0);
  db.lines.push({
    id: `slv_l${i + 1}`, series_id: SID, node_id: node, order_index: perNode[node]++,
    kind, character_id: cid, speaker, text, voice_id: null, direction,
    audio_url: null, status: "pending", cost_usd: 0, created_at: now,
  });
});

await fs.writeFile(DB, JSON.stringify(db, null, 2), "utf8");
console.log(`OK · nodes=${db.nodes.filter(n=>n.series_id===SID).length} choices=${db.choices.filter(c=>c.series_id===SID).length} chars=${db.characters.filter(c=>c.series_id===SID).length} locs=${db.locations.filter(l=>l.series_id===SID).length} lines=${db.lines.filter(l=>l.series_id===SID).length}`);
