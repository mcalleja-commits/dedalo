// Matriz de pruebas de vídeo por el CÓDIGO REAL de Dedalo, para CUALQUIER proveedor/modelo de la lista
// blanca (`src/config/video-models.json`) y los dos modos del clip:
//   buildShotJobData (payload base, con las capacidades reales del JSON) → resolveR2VPayload (compilador
//   + adaptadores de jobs/submit.ts) → VulcanoVideoProvider.submit (body HTTP real) → poll.
//
// Clip: «Guardianes del Santuario» (8F5WnPNACjD4D7si), Ep. 1 · clip 2 (UCepz391PSaMKbJ7), con la
// variante `tres_guardianes` (tres personajes que hablan, @alias de la localización) EN MEMORIA.
//
// Uso:
//   node scripts/r2v-live/run-matrix.ts --provider wiroai --model klingai/kling-v4-reference --mode r2v
//   node scripts/r2v-live/run-matrix.ts --provider grok --model grok_imagine_video_15 --mode first_last --start <url> --end <url>
//   node scripts/r2v-live/run-matrix.ts --make-frames            (las 2 imágenes de inicio/final, nano-banana-3)
//   … añade `--run --yes-paid` para lanzarlo de verdad (cuesta dinero). Sin eso: en seco, sin red a Vulcano.
//   node scripts/r2v-live/run-matrix.ts … --mode first_last --variant caida --key-prefix first_last_refs   (2.ª tanda: fotogramas v2, Cástor se cae)
// Opciones: --audio-mode model|references (diagnóstico: forzar el modo de voz), --duration N (por defecto max(mínimo del modelo, 4)), --resolution R (por defecto la más baja),
//   --composed <url> (fotograma «compuesto» para modelos sin referencias en Omni Reference; por defecto --start).
//
// Reglas: `.data/db.json` en SOLO LECTURA (todo cambio es en memoria); `.env.local` se carga sin imprimir
// nada; cada resultado va a /tmp/dedalo-r2v-live/matrix/<modo>-<provider>-<slug>.json, el vídeo a
// ~/Downloads/dedalo-pruebas-r2v/matriz/ y el coste REAL a /tmp/dedalo-r2v-live/matrix/_ledger.json.
// Se niega a lanzar nada de pago si el acumulado del ledger llega a 46 USD (tope duro: 50).
import { register } from "node:module";
import { readFileSync, mkdirSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";

register("../r2v-tests/_alias-loader.mjs", import.meta.url);

const ROOT = new URL("../../", import.meta.url).pathname;
for (const line of readFileSync(`${ROOT}.env.local`, "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const has = (k: string) => args.includes(`--${k}`);

const OUT = "/tmp/dedalo-r2v-live/matrix";
const DL = `${os.homedir()}/Downloads/dedalo-pruebas-r2v/matriz`;
mkdirSync(OUT, { recursive: true });
mkdirSync(DL, { recursive: true });
const LEDGER = `${OUT}/_ledger.json`;
const VOICES = `${OUT}/_voices.json`;
const BUDGET_STOP = 46;

type LedgerRow = { key: string; cost: number; status: string; at: string };
// Un fichero por job (se lanzan varios a la vez) + resumen en _ledger.json.
const LEDGER_DIR = `${OUT}/_ledger`;
mkdirSync(LEDGER_DIR, { recursive: true });
const readLedger = (): LedgerRow[] =>
  readdirSync(LEDGER_DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`${LEDGER_DIR}/${f}`, "utf8")));
const ledgerTotal = () => readLedger().reduce((a, r) => a + (Number(r.cost) || 0), 0);
function addLedger(row: Omit<LedgerRow, "at">) {
  const at = new Date().toISOString();
  writeFileSync(`${LEDGER_DIR}/${at.replace(/[:.]/g, "-")}-${row.key}.json`, JSON.stringify({ ...row, at }));
  const rows = readLedger().sort((x, y) => x.at.localeCompare(y.at));
  writeFileSync(LEDGER, JSON.stringify(rows, null, 2));
  console.log(`ledger: +${row.cost} USD → acumulado ${ledgerTotal().toFixed(4)} USD`);
}

const RUN = has("run");
if (RUN && !has("yes-paid")) {
  console.error("--run cuesta dinero: añade también --yes-paid.");
  process.exit(2);
}
if (RUN && ledgerTotal() >= BUDGET_STOP) {
  console.error(`PARADO: el acumulado real (${ledgerTotal().toFixed(2)} USD) llega al tope de seguridad (${BUDGET_STOP} USD).`);
  process.exit(3);
}

const SERIES = "8F5WnPNACjD4D7si";
const SHOT = "UCepz391PSaMKbJ7";

// ── Repo de solo lectura sobre db.json + variante en memoria ─────────────────
const db = JSON.parse(readFileSync(`${ROOT}.data/db.json`, "utf8"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const mine = (r: Row) => r.series_id === SERIES;

const VARIANT_BASE = {
  description:
    "@patio por la mañana, bajo la parra, luz dorada. Plano general. Tres chicos adolescentes desayunan en la mesa de madera: " +
    "@aristeo, con quitón blanco; @castor, con quitón rojo teja de un hombro; @ofion, alto, con quitón gris y clámide violeta. " +
    "Cástor alarga la mano con disimulo hacia el último higo del plato de Ofión; Ofión le sujeta la muñeca sin levantar la vista " +
    "y Aristeo levanta una mano para calmarlos. Anime shōnen, cel shading, ambiente cálido y cómico.",
  lines: [
    { character: "Cástor", text: "¡El último higo es mío, Víbora!" },
    { character: "Ofión", text: "Tócalo y te muerdo, Tigre." },
    { character: "Aristeo", text: "Ya basta, los dos." },
  ],
  locationName: "Patio de los guardianes",
  locationAlias: "patio",
};
// `--variant caida`: la acción de los fotogramas v2 (Cástor se cae de la silla), con su diálogo.
const VARIANT_CAIDA = {
  ...VARIANT_BASE,
  description:
    "@patio por la mañana, bajo la parra, luz dorada. Plano general fijo. Tres chicos adolescentes desayunan sentados en sus sillas " +
    "alrededor de la mesa de madera: @aristeo en el centro, con quitón blanco; @castor a la izquierda, con quitón rojo teja de un hombro; " +
    "@ofion a la derecha, alto, con quitón gris y clámide violeta. Cástor alarga la mano hacia el último higo del plato de Ofión, " +
    "se echa demasiado hacia atrás en la silla y se cae de espaldas al suelo, con la silla volcada y las piernas en alto. " +
    "Aristeo se levanta a medias de su silla, sorprendido, y Ofión sigue sentado y lo mira de reojo con media sonrisa. " +
    "Anime shōnen, cel shading, ambiente cálido y cómico.",
  // Los dos fotogramas v2 tienen el mismo encuadre: el travelling del plano original no encaja.
  camera_motion: "Cámara fija, mismo encuadre de principio a fin.",
  lines: [
    { character: "Cástor", text: "¡El último higo es mío, Víbora!" },
    { character: "Ofión", text: "Tócalo y te muerdo, Tigre." },
    { character: "Aristeo", text: "¿Estás bien, Cástor?" },
  ],
};
const VARIANT: typeof VARIANT_BASE & { camera_motion?: string } = arg("variant") === "caida" ? VARIANT_CAIDA : VARIANT_BASE;
// Prefijo de la clave de ledger/ficheros (por defecto, el modo): p. ej. `first_last_refs`.
const KEY_PREFIX = arg("key-prefix");
// Poses de las 2 imágenes de Start & end frame (prompt del fotograma; el resto lo añade buildShotJobData).
const FRAME_PROMPTS = {
  start:
    "Plano general en el patio de los guardianes por la mañana, bajo la parra, luz dorada. Los tres chicos adolescentes desayunan " +
    "sentados a la mesa de madera con pan, cuencos de leche y un plato de higos. Aristeo en el centro, con quitón blanco, sonríe tranquilo; " +
    "Cástor a la izquierda, con quitón rojo teja de un hombro, mira de reojo el último higo del plato de Ofión; Ofión a la derecha, el más alto, " +
    "con quitón gris y clámide violeta, bebe de su cuenco sin levantar la vista. Los tres con la boca cerrada. Anime shōnen, cel shading.",
  end:
    "El mismo plano general en el patio de los guardianes por la mañana, bajo la parra, luz dorada, la misma mesa de madera con pan, cuencos " +
    "de leche y un plato de higos. Cástor, a la izquierda con quitón rojo teja, se ha inclinado y tiene los dedos sobre el último higo del plato " +
    "de Ofión, con cara de pillo; Ofión, a la derecha con quitón gris y clámide violeta, le sujeta la muñeca con media sonrisa fría sin soltar su " +
    "cuenco; Aristeo, en el centro con quitón blanco, levanta una mano para calmarlos aguantándose la risa. Expresiones exageradas de anime, " +
    "anime shōnen, cel shading.",
};
// Segunda tanda (`--frames-set v2`): el final cambia de verdad respecto al inicio (Cástor se cae de la silla),
// para comprobar si cada modelo llega al fotograma final. Mismo encuadre fijo en los dos.
const FRAME_PROMPTS_V2 = {
  start:
    "Plano general fijo, cámara a la altura de la mesa, en el patio de los guardianes por la mañana, bajo la parra, luz dorada. " +
    "Los tres chicos adolescentes desayunan sentados cada uno en su silla de madera alrededor de la mesa, con pan, cuencos de leche y un plato de higos. " +
    "Cástor a la izquierda, con quitón rojo teja de un hombro, sentado en su silla y echado hacia atrás con aire chulesco; Aristeo en el centro, con quitón blanco, " +
    "sonríe tranquilo; Ofión a la derecha, el más alto, con quitón gris y clámide violeta, bebe de su cuenco. Los tres de cuerpo entero, con la boca cerrada. " +
    "Anime shōnen, cel shading.",
  end:
    "El mismo plano general fijo, mismo encuadre y misma cámara a la altura de la mesa, en el patio de los guardianes por la mañana, bajo la parra, luz dorada, " +
    "la misma mesa de madera con pan, cuencos de leche y un plato de higos. Cástor, con quitón rojo teja de un hombro, se ha caído de la silla: su silla de madera " +
    "está volcada en el suelo a la izquierda de la mesa y él está tumbado boca arriba en las losas del patio, con las piernas en alto y cara de aturdido cómico. " +
    "Aristeo, en el centro con quitón blanco, se ha levantado a medias de su silla y lo mira sorprendido; Ofión, a la derecha con quitón gris y clámide violeta, " +
    "sigue sentado con su cuenco y lo mira de reojo con media sonrisa. Expresiones exageradas de anime, anime shōnen, cel shading.",
};
const FRAMES_SET = arg("frames-set", "v1")!;
const FRAMES_SUFFIX = FRAMES_SET === "v1" ? "" : `-${FRAMES_SET}`;

const characters: Row[] = db.characters.filter(mine);
const loc = db.locations.find((l: Row) => mine(l) && l.name === VARIANT.locationName);
if (!loc) throw new Error("No existe la localización del clip");
loc.alias = VARIANT.locationAlias;
// Recortes de voz ya hechos en ejecuciones anteriores (lo que la app guardaría en la ficha con updateCharacter).
const savedVoices: Record<string, Row> = existsSync(VOICES) ? JSON.parse(readFileSync(VOICES, "utf8")) : {};
for (const c of characters) if (savedVoices[c.id]) c.voice = { ...(c.voice ?? {}), ...savedVoices[c.id] };

const baseShot = db.shots.find((s: Row) => s.id === SHOT);
const speakerIds = VARIANT.lines.map((l) => characters.find((c) => c.name === l.character)?.id);
if (speakerIds.some((x) => !x)) throw new Error("Falta algún personaje de la variante");
const lines = VARIANT.lines.map((l, i) => ({
  id: `matrix-${i}`, series_id: SERIES, node_id: baseShot.node_id, shot_id: SHOT, order_index: i, kind: "dialogue",
  character_id: speakerIds[i], speaker: l.character, text: l.text, voice_id: null, direction: null, audio_url: null,
  status: "pending", cost_usd: 0, created_at: new Date().toISOString(),
}));

const { getJsonVideoCapabilities, listJsonVideoProviders } = await import("@/lib/models/video-source");
const { buildShotJobData } = await import("@/lib/production");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { findR2VEntryByNativeModel } = await import("@/lib/r2v/registry");
const { VulcanoVideoProvider, VulcanoImageProvider, VULCANO_URL } = await import("@/lib/providers/vulcano");
if (!VULCANO_URL) throw new Error("Falta DEDALO_VULCANO_URL en .env.local");

function makeGraph(shotOverrides: Row) {
  const shots: Row[] = db.shots.filter(mine).map((s: Row) =>
    s.id === SHOT
      ? { ...s, description: VARIANT.description, location_id: loc.id, character_ids: speakerIds, start_frame_url: null, end_frame_url: null, last_frame_url: null, ...(VARIANT.camera_motion ? { camera_motion: VARIANT.camera_motion } : {}), ...shotOverrides }
      : s,
  );
  const shotIds = new Set(shots.map((s) => s.id));
  const graph: Row = {
    series: db.series.find((s: Row) => s.id === SERIES),
    characters,
    locations: db.locations.filter(mine),
    props: db.props.filter(mine),
    variables: (db.variables ?? []).filter(mine),
    nodes: db.nodes.filter(mine),
    choices: (db.choices ?? []).filter(mine),
    shots,
    lines: [...(db.lines ?? []).filter((l: Row) => shotIds.has(l.shot_id) && l.shot_id !== SHOT), ...lines],
    character_refs: Object.fromEntries(characters.map((c) => [c.id, (db.character_refs ?? []).filter((r: Row) => r.character_id === c.id)])),
  };
  const repo = {
    getGraph: async () => graph,
    listShots: async () => shots,
    updateCharacter: async (id: string, patch: Row) => {
      // Solo lectura sobre db.json: el recorte de voz (ya subido a S3) se recuerda en /tmp para la próxima vez.
      if (!patch?.voice) return;
      const all = existsSync(VOICES) ? JSON.parse(readFileSync(VOICES, "utf8")) : {};
      const { reference_url, reference_duration_secs, reference_source_url } = patch.voice;
      all[id] = { reference_url, reference_duration_secs, reference_source_url };
      writeFileSync(VOICES, JSON.stringify(all, null, 2));
    },
    updateShot: async () => {},
  };
  return { graph, shots, repo, shot: shots.find((s) => s.id === SHOT) };
}

/** Intercepta SOLO las llamadas a Vulcano: en seco no salen; en real se dejan pasar y se captura el body. */
let sent: { route: string; body: Record<string, unknown> } | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!u.startsWith(VULCANO_URL!)) return realFetch(url, init);
  const route = u.slice(VULCANO_URL!.length).replace(/^\//, "");
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (/^model\//.test(route)) sent = { route, body };
  if (!RUN) return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: "DRY-RUN" } } }), { status: 200 });
  return realFetch(url, init);
}) as typeof fetch;

async function pollUntilDone(provider: { poll: (id: string) => Promise<Row> }, extId: string, maxMin = 25) {
  const t0 = Date.now();
  let last: Row = { status: "running" };
  while (Date.now() - t0 < maxMin * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 15000));
    try {
      last = await provider.poll(extId);
    } catch (e) {
      last = { status: "running", poll_error: String((e as Error).message ?? e) };
    }
    process.stdout.write(`  ${Math.round((Date.now() - t0) / 1000)}s · ${last.status}${last.poll_error ? " · " + last.poll_error : ""}\n`);
    if (last.status === "done" || last.status === "failed") break;
  }
  return { ...last, elapsed_s: Math.round((Date.now() - t0) / 1000) };
}

function download(url: string, file: string) {
  execFileSync("curl", ["-s", "-o", file, url]);
  console.log("descargado:", file);
}

// ── Fase 2: imágenes de inicio y final (camino real del fotograma: nano-banana-3 vía Wiro) ─────────
if (has("make-frames")) {
  const out: Record<string, Row> = {};
  for (const which of ["start", "end"] as const) {
    const prompts = FRAMES_SET === "v1" ? FRAME_PROMPTS : FRAME_PROMPTS_V2;
    const { graph, shot } = makeGraph({ frame_prompt: prompts[which], aspect_ratio: "9:16" });
    const jd = buildShotJobData("image", { shot, graph, caps: null });
    const payload = jd.payload as Row;
    // v2: el final se compone TAMBIÉN a partir de la imagen de inicio ya generada (última referencia), para
    // que conserve el mismo encuadre, fondo y objetos y solo cambien las poses.
    if (FRAMES_SET === "v2" && which === "end" && out.start?.url) {
      const refs = [...((payload.reference_image_urls as string[] | undefined) ?? []), out.start.url as string];
      payload.reference_image_urls = refs;
      payload.prompt =
        `${payload.prompt}\n\nImage ${refs.length} — the START frame of this same shot: keep exactly its framing, camera angle, ` +
        `background, table, chairs, food and lighting; change only the characters' poses as described above.`;
    }
    // v3: el final es una EDICIÓN de la imagen de inicio (v2 cambió de encuadre y de fondo, y Cástor salió
    // moreno). La instrucción va al principio para que mande sobre el resto del prompt.
    if (FRAMES_SET === "v3" && which === "end" && out.start?.url) {
      const refs = [...((payload.reference_image_urls as string[] | undefined) ?? []), out.start.url as string];
      payload.reference_image_urls = refs;
      payload.prompt =
        `EDIT Image ${refs.length} (the START frame of this same shot). Keep EXACTLY the same camera, framing, background ` +
        `(the same arches, walls, plants and pergola), table position, chairs, food, lighting and every character's hair colour, ` +
        `face and clothes. Change ONLY the poses described below.\n\n${payload.prompt}`;
    }
    sent = null;
    const prov = new VulcanoImageProvider();
    const sub = await prov.submit({ ...payload, model: jd.model, vulcano_provider: jd.provider } as never);
    const cap = sent as { route: string; body: Record<string, unknown> } | null;
    const { prompt, ...rest } = cap?.body ?? {};
    console.log(`\n=== fotograma ${which} · ${cap?.route}`);
    console.log("body (sin prompt):", JSON.stringify(rest, null, 2));
    console.log("prompt:\n" + prompt);
    if (!RUN) continue;
    const fin = await pollUntilDone(prov, sub.extId, 10);
    const cost = Number(fin.cost ?? 0);
    addLedger({ key: `frame-${which}${FRAMES_SUFFIX}`, cost, status: fin.status });
    out[which] = { route: cap?.route, body: cap?.body, async_id: sub.extId, ...fin };
    if (fin.url) download(fin.url, `${DL}/fotograma-${which}${FRAMES_SUFFIX}.${/\.png/i.test(fin.url) ? "png" : "jpg"}`);
    writeFileSync(`${OUT}/frame-${which}${FRAMES_SUFFIX}.json`, JSON.stringify(out[which], null, 2));
    console.log("resultado:", fin.status, fin.url ?? fin.error ?? "", "· coste real:", fin.cost);
  }
  process.exit(0);
}

// ── Fase 3: un clip con un modelo y un modo ───────────────────────────────────
const providerId = arg("provider")!;
const modelId = arg("model")!;
const mode = (arg("mode", "r2v") as "r2v" | "first_last");
const jsonProv = listJsonVideoProviders().find((p) => p.provider === providerId);
const jsonModel = jsonProv?.models.find((m) => m.model === modelId);
if (!jsonProv || !jsonModel) {
  console.error(`No está en la lista blanca: ${providerId}/${modelId}`);
  process.exit(2);
}
const resRank = (r: string) => {
  const m = r.match(/^(\d+)\s*p$/i);
  if (m) return Number(m[1]);
  const k = r.match(/^(\d+)\s*k$/i);
  return k ? Number(k[1]) * 1000 : 99999;
};
const duration = Number(arg("duration", String(Math.max(jsonModel.durations.min, 4))));
const resolution = arg("resolution", [...jsonModel.resolutions].sort((a, b) => resRank(a) - resRank(b))[0])!;
const ratio = jsonModel.ratios.includes("9:16") ? "9:16" : jsonModel.ratios[0];
const startUrl = arg("start") ?? null;
const endUrl = arg("end") ?? null;
const entry = findR2VEntryByNativeModel({ provider: providerId, model: modelId });

// Capacidades reales del JSON. En Start & end frame se fuerza el modo en memoria para los modelos con
// `first_last_frame:false` (si no, buildShotJobData lo degradaría a Omni Reference): queremos ver qué
// hace el proveedor de verdad.
const videoCaps = getJsonVideoCapabilities().map((p) => ({
  ...p,
  models: p.models.map((m) =>
    p.provider === providerId && m.model === modelId && mode === "first_last" && !m.generation_modes.includes("first_last")
      ? { ...m, generation_modes: [...m.generation_modes, "first_last" as const] }
      : m,
  ),
}));
if (mode === "first_last" && !jsonModel.first_last_frame) console.log("(en memoria) se fuerza first_last: el JSON dice first_last_frame:false");
const caps = { video: videoCaps, image: [], audio: [] };

const overrides: Row = {
  provider: providerId, model: modelId,
  // Voz por referencia donde el modelo la admite; si no (Kling 4.0 Flash), la voz va descrita en el prompt.
  audio_mode: arg("audio-mode") ?? (entry && !entry.audio ? "model" : "references"), duration_seconds: duration, resolution, aspect_ratio: ratio,
  generation_mode: mode, transition: "cut",
};
if (mode === "first_last") {
  if (!startUrl || !endUrl) throw new Error("first_last necesita --start y --end");
  overrides.start_frame_url = startUrl;
  overrides.end_frame_url = endUrl;
} else if (!entry) {
  // Modelo sin referencias: en Omni Reference la app compone antes un fotograma desde las fichas (job de
  // imagen con nano-banana-3) y lo guarda en start_frame_url. Aquí se usa la imagen de inicio ya compuesta.
  overrides.start_frame_url = arg("composed") ?? startUrl;
  if (!overrides.start_frame_url) throw new Error("Modelo sin referencias: pasa --composed <url> (o --start)");
  console.log("(en memoria) modelo sin referencias: fotograma compuesto =", overrides.start_frame_url);
}
const { graph, repo, shot } = makeGraph(overrides);

const jobData = buildShotJobData("video", { shot, graph, caps });
const job = { id: "matrix-test", kind: "video", series_id: SERIES, shot_id: SHOT, provider: jobData.provider, model: jobData.model, payload: jobData.payload };
const resolved = await resolveR2VPayload(repo as never, job as never, jobData.payload as never);

const slug = modelId.replace(/[/.]/g, "_");
const key = `${KEY_PREFIX ?? mode}-${providerId}-${slug}${arg("audio-mode") ? `-audio_${arg("audio-mode")}` : ""}`;
console.log(`\n=== ${key} · ${duration}s · ${resolution} · ${ratio} ===`);
console.log("registro:", entry?.id ?? "(sin entrada: ruta legacy)", "· transporte:", resolved.debug.transport, "· modo debug:", resolved.debug.mode ?? "-");
const warnings = (resolved.debug.warnings as string[] | undefined) ?? [];
if (warnings.length) console.log("avisos:", warnings.join(" | "));
if (resolved.blockedMessage) {
  console.log("BLOQUEADO:", resolved.blockedMessage);
  writeFileSync(`${OUT}/${key}.json`, JSON.stringify({ key, blocked: resolved.blockedMessage, debug: resolved.debug }, null, 2));
  process.exit(1);
}

sent = null;
const provider = new VulcanoVideoProvider();
let submitted: { extId: string; cost?: number };
try {
  submitted = await provider.submit(resolved.payload as never);
} catch (e) {
  const err = String((e as Error).message ?? e);
  console.log("ERROR al enviar:", err);
  const cap = sent as { route: string; body: Record<string, unknown> } | null;
  writeFileSync(`${OUT}/${key}.json`, JSON.stringify({ key, route: cap?.route, body: cap?.body, status: "failed", error: err, submit_error: true }, null, 2));
  if (RUN) addLedger({ key, cost: 0, status: "submit_error" });
  process.exit(1);
}
const capture = sent as { route: string; body: Record<string, unknown> } | null;
const { prompt, ...rest } = (capture?.body ?? {}) as Record<string, unknown>;
console.log("ruta:", capture?.route);
console.log("body (sin prompt):", JSON.stringify(rest, null, 2));
console.log("prompt:\n" + prompt);

if (!RUN) {
  writeFileSync(`${OUT}/${key}.dry.json`, JSON.stringify({ key, route: capture?.route, body: capture?.body, debug: resolved.debug }, null, 2));
  console.log("\n(en seco: no se ha llamado a Vulcano)");
  process.exit(0);
}

console.log("\nenviado · id asíncrono:", submitted.extId, "· coste estimado:", submitted.cost);
const final = await pollUntilDone(provider, submitted.extId);
const cost = Number(final.cost ?? 0);
addLedger({ key, cost, status: final.status });
let local: string | null = null;
if (final.url) {
  local = `${DL}/${key}.mp4`;
  download(final.url, local);
}
writeFileSync(
  `${OUT}/${key}.json`,
  JSON.stringify({ key, provider: providerId, model: modelId, mode, duration, resolution, ratio, registry_entry: entry?.id ?? null, route: capture?.route, body: capture?.body, async_id: submitted.extId, ...final, local }, null, 2),
);
console.log("resultado:", final.status, final.url ?? final.error ?? "", "· coste real:", final.cost);
