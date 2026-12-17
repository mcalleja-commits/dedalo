// Prueba Omni Reference de UN clip real (cualquier proyecto) contra los modelos de la lista blanca
// (`src/config/video-models.json`), por el CÓDIGO REAL de Dedalo:
//   buildShotJobData → resolveR2VPayload (compilador + adaptadores) → VulcanoVideoProvider.submit → poll.
// El clip se usa TAL CUAL está en `.data/db.json` (descripción, diálogo, personajes, localización, voces).
// Genera una página HTML con un vídeo por modelo y, con --publish, la sube a S3 (pública, sin caducidad).
//
// Uso:
//   node scripts/r2v-live/omni-test.ts --series <project_id> --episode <1|N3A> --clip <n>
//       → EN SECO: resume la escena, el payload de cada modelo y el coste ESTIMADO. No gasta nada.
//   … --run --yes-paid --budget <USD>      → lo lanza de verdad (cuesta dinero; se niega si la estimación pasa del tope).
//   … --models grok/grok_imagine_video_15,openrouter/bytedance/seedance-2.5   (solo esos; por defecto, los 18)
//   … --duration N                         (por defecto la del clip, ajustada al rango de cada modelo)
//   … --html                               (solo rehace la página con los resultados ya guardados)
//   … --publish                            (sube página + vídeos a S3: share/pruebas-r2v/<tanda>/)
//
// Episodio: número («3») o código del nodo («N3A»); si el número es ambiguo (ramas), lista los códigos.
// Clip: el número que muestra el editor («Clip 2» = el segundo plano del episodio).
//
// Reglas: `.data/db.json` en SOLO LECTURA; `.env.local` se carga sin imprimir nada; resultados en
// /tmp/dedalo-r2v-live/omni/<tanda>/ (un JSON por modelo + _ledger.json con el coste REAL) y vídeos en
// ~/Downloads/dedalo-pruebas-r2v/omni/<tanda>/. La página no lleva enlaces firmados ni rutas locales.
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
const die = (msg: string, code = 2): never => {
  console.error(msg);
  process.exit(code);
};

const RUN = has("run");
if (RUN && !has("yes-paid")) die("--run cuesta dinero: añade también --yes-paid y --budget <USD>.");
const BUDGET = arg("budget") != null ? Number(arg("budget")) : null;
if (RUN && (BUDGET == null || !(BUDGET > 0))) die("--run necesita --budget <USD> (tope de gasto autorizado para esta tanda).");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const db = JSON.parse(readFileSync(`${ROOT}.data/db.json`, "utf8"));

// ── Escena: proyecto → episodio (nodo) → clip (plano) ───────────────────────
const SERIES = arg("series") ?? die("Falta --series <project_id>");
const series = db.series.find((s: Row) => s.id === SERIES) ?? die(`No existe el proyecto ${SERIES}`);
const mine = (r: Row) => r.series_id === SERIES;
const nodes: Row[] = db.nodes.filter(mine);
const epArg = (arg("episode") ?? die("Falta --episode <número o código, p. ej. 1 o N3A>")).trim();
const epNumber = (n: Row): number | null => {
  const t = String(n.title ?? "").match(/^\s*Ep\.?\s*(\d+)/i);
  if (t) return Number(t[1]);
  const c = String(n.code ?? "").match(/^N(\d+)/i);
  return c ? Number(c[1]) : null;
};
let node = nodes.find((n) => String(n.code ?? "").toLowerCase() === epArg.toLowerCase());
if (!node && /^\d+$/.test(epArg)) {
  const cands = nodes.filter((n) => epNumber(n) === Number(epArg));
  if (cands.length > 1) die(`El episodio ${epArg} tiene varias ramas; usa el código:\n${cands.map((n) => `  ${n.code} · ${n.title}`).join("\n")}`);
  node = cands[0];
}
if (!node) die(`No encuentro el episodio «${epArg}». Episodios:\n${nodes.map((n) => `  ${n.code} · ${n.title}`).join("\n")}`);
const nodeShots: Row[] = db.shots.filter((s: Row) => s.node_id === node!.id).sort((a: Row, b: Row) => a.order_index - b.order_index);
const clipN = Number(arg("clip") ?? die("Falta --clip <n>"));
const baseShot = nodeShots[clipN - 1] ?? die(`El episodio ${node!.code} tiene ${nodeShots.length} clips; no existe el clip ${clipN}.`);
const SHOT = baseShot.id as string;

const TANDA = `${SERIES}-${node!.code}-clip${clipN}`;
const OUT = `/tmp/dedalo-r2v-live/omni/${TANDA}`;
const DL = `${os.homedir()}/Downloads/dedalo-pruebas-r2v/omni/${TANDA}`;
mkdirSync(OUT, { recursive: true });
mkdirSync(DL, { recursive: true });
const VOICES = `${OUT}/_voices.json`;
const LEDGER = `${OUT}/_ledger.json`;
const readLedger = (): Row[] => (existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, "utf8")) : []);
const spent = () => readLedger().reduce((a: number, r: Row) => a + (Number(r.cost) || 0), 0);
function addLedger(key: string, cost: number, status: string) {
  writeFileSync(LEDGER, JSON.stringify([...readLedger(), { key, cost, status, at: new Date().toISOString() }], null, 2));
}

const characters: Row[] = db.characters.filter(mine);
// Recortes de voz hechos en ejecuciones anteriores (lo que la app guardaría en la ficha): solo en /tmp.
const savedVoices: Record<string, Row> = existsSync(VOICES) ? JSON.parse(readFileSync(VOICES, "utf8")) : {};
for (const c of characters) if (savedVoices[c.id]) c.voice = { ...(c.voice ?? {}), ...savedVoices[c.id] };
const shotLines: Row[] = (db.lines ?? []).filter((l: Row) => l.shot_id === SHOT).sort((a: Row, b: Row) => a.order_index - b.order_index);
const charName = (id: string | null) => characters.find((c) => c.id === id)?.name ?? null;

function makeGraph(shotOverrides: Row) {
  const shots: Row[] = db.shots.filter(mine).map((s: Row) => (s.id === SHOT ? { ...s, ...shotOverrides } : s));
  const shotIds = new Set(shots.map((s) => s.id));
  const graph: Row = {
    series,
    characters,
    locations: db.locations.filter(mine),
    props: db.props.filter(mine),
    variables: (db.variables ?? []).filter(mine),
    nodes,
    choices: (db.choices ?? []).filter(mine),
    shots,
    lines: (db.lines ?? []).filter((l: Row) => shotIds.has(l.shot_id)),
    character_refs: Object.fromEntries(characters.map((c) => [c.id, (db.character_refs ?? []).filter((r: Row) => r.character_id === c.id)])),
  };
  const repo = {
    getGraph: async () => graph,
    listShots: async () => shots,
    updateCharacter: async (id: string, patch: Row) => {
      if (!patch?.voice) return; // solo lectura: el recorte de voz (ya en S3) se recuerda en /tmp
      const all = existsSync(VOICES) ? JSON.parse(readFileSync(VOICES, "utf8")) : {};
      const { reference_url, reference_duration_secs, reference_source_url } = patch.voice;
      all[id] = { reference_url, reference_duration_secs, reference_source_url };
      writeFileSync(VOICES, JSON.stringify(all, null, 2));
    },
    updateShot: async () => {},
  };
  return { graph, repo, shot: shots.find((s) => s.id === SHOT) };
}

const { getJsonVideoCapabilities, listJsonVideoProviders } = await import("@/lib/models/video-source");
const { buildShotJobData } = await import("@/lib/production");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { findR2VEntryByNativeModel } = await import("@/lib/r2v/registry");
const { VulcanoVideoProvider, VulcanoImageProvider, VULCANO_URL } = await import("@/lib/providers/vulcano");
const { putPublicObject } = await import("@/lib/storage");
if (!VULCANO_URL) die("Falta DEDALO_VULCANO_URL en .env.local");

/** Intercepta SOLO las llamadas a Vulcano: en seco no salen; en real se dejan pasar y se captura el body. */
let sent: { route: string; body: Record<string, unknown> } | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!u.startsWith(VULCANO_URL!)) return realFetch(url, init);
  const route = u.slice(VULCANO_URL!.length).replace(/^\//, "");
  if (/^model\//.test(route)) sent = { route, body: init?.body ? JSON.parse(String(init.body)) : {} };
  if (!RUN) return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: "DRY-RUN" } } }), { status: 200 });
  return realFetch(url, init);
}) as typeof fetch;

// USD/s REALES medidos en la prueba del 16-12-2026 (480p o la resolución mínima del modelo). Si el modelo
// no está aquí, `cost_per_second` del JSON; si tampoco, 0,15 USD/s (estimación prudente).
const OBSERVED_USD_PER_S: Record<string, number> = {
  "grok/grok_imagine_video_15": 0.08,
  "wiroai/bytedance/seedance-2-5-reference": 0.104, "wiroai/bytedance/seedance-v2-5-flash-reference": 0.068,
  "wiroai/minimax/h3-max-r2v": 0.08, "wiroai/alibaba/happywan-r2v": 0.042, "wiroai/alibaba/wan-3-0-r2v": 0.05,
  "wiroai/klingai/kling-v4-reference": 0.157, "wiroai/klingai/kling-v4-flash-reference": 0.094,
  "wiroai/klingai/kling-v4-5-preview": 0.049, "wiroai/sandai/magi-2": 0.08,
  "openrouter/bytedance/seedance-2.5": 0.104, "openrouter/bytedance/seedance-2.5-flash": 0.068,
  "openrouter/bytedance/seedance-2.0": 0.071, "openrouter/bytedance/seedance-2.0-fast": 0.057,
  "openrouter/bytedance/seedance-2.0-mini": 0.036, "openrouter/minimax/hailuo-3": 0.13,
  "openrouter/alibaba/happywan": 0.05, "openrouter/alibaba/wan-3.0": 0.03,
};
const FRAME_ESTIMATE = 0.06; // fotograma compuesto con nano-banana-3 (medido: 0,0504 USD)

const resRank = (r: string) => {
  const m = r.match(/^(\d+)\s*p$/i);
  if (m) return Number(m[1]);
  const k = r.match(/^(\d+)\s*k$/i);
  return k ? Number(k[1]) * 1000 : 99999;
};
type Plan = { provider: string; model: string; key: string; duration: number; resolution: string; ratio: string; estimate: number; hasRefs: boolean };
const wanted = arg("models")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
const plans: Plan[] = [];
for (const p of listJsonVideoProviders()) {
  for (const m of p.models) {
    const id = `${p.provider}/${m.model}`;
    if (wanted && !wanted.includes(id)) continue;
    const want = Number(arg("duration") ?? baseShot.duration_seconds ?? 5);
    const duration = Math.min(Math.max(Math.round(want), m.durations.min), m.durations.max);
    const resolution = [...m.resolutions].sort((a, b) => resRank(a) - resRank(b))[0];
    const ratio = m.ratios.includes("9:16") ? "9:16" : m.ratios[0];
    const rate = OBSERVED_USD_PER_S[id] ?? (m as Row).cost_per_second ?? 0.15;
    plans.push({
      provider: p.provider, model: m.model, key: id.replace(/[/.]/g, "_"), duration, resolution, ratio,
      estimate: Math.round(rate * duration * 1000) / 1000,
      hasRefs: !!findR2VEntryByNativeModel({ provider: p.provider, model: m.model }),
    });
  }
}
if (wanted) for (const w of wanted) if (!plans.some((p) => `${p.provider}/${p.model}` === w)) die(`No está en la lista blanca: ${w}`);

/** Payload real (compilador + adaptadores) de un modelo. `composed` = fotograma para modelos sin referencias. */
async function buildFor(plan: Plan, composed: string | null) {
  const entry = findR2VEntryByNativeModel({ provider: plan.provider, model: plan.model });
  const overrides: Row = {
    provider: plan.provider, model: plan.model, generation_mode: "r2v",
    // Voz por referencia donde el modelo la admite; si no, la voz va descrita en el prompt.
    audio_mode: entry && entry.audio ? "references" : "model",
    duration_seconds: plan.duration, resolution: plan.resolution, aspect_ratio: plan.ratio,
    start_frame_url: null, end_frame_url: null, last_frame_url: null,
  };
  // Modelo sin referencias: la app compone antes un fotograma desde las fichas y lo usa como inicio.
  if (!entry) overrides.start_frame_url = composed;
  const { graph, repo, shot } = makeGraph(overrides);
  const caps = { video: getJsonVideoCapabilities(), image: [], audio: [] };
  const jobData = buildShotJobData("video", { shot, graph, caps });
  const job = { id: `omni-${plan.key}`, kind: "video", series_id: SERIES, shot_id: SHOT, provider: jobData.provider, model: jobData.model, payload: jobData.payload };
  const resolved = await resolveR2VPayload(repo as never, job as never, jobData.payload as never);
  return { resolved, entry };
}

/** Cuántas imágenes / voces de referencia lleva el body enviado (claves comunes o extra_params de Wiro). */
function countRefs(body: Row) {
  const ex = body?.extra_params ?? {};
  const len = (v: unknown) => (Array.isArray(v) ? v.length : v ? 1 : 0);
  return {
    images: len(body?.reference_images) + len(ex.inputImageReference),
    audios: len(body?.reference_audios) + len(ex.inputAudio),
    imageUrls: [...((body?.reference_images as string[]) ?? []), ...((ex.inputImageReference as string[]) ?? [])].filter((u) => typeof u === "string"),
    audioUrls: [...((body?.reference_audios as unknown[]) ?? []), ...((ex.inputAudio as unknown[]) ?? [])].filter((u): u is string => typeof u === "string"),
  };
}

async function pollUntilDone(provider: { poll: (id: string) => Promise<Row> }, extId: string, label: string, maxMin = 25) {
  const t0 = Date.now();
  let last: Row = { status: "running" };
  while (Date.now() - t0 < maxMin * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 15000));
    try {
      last = await provider.poll(extId);
    } catch (e) {
      last = { status: "running", poll_error: String((e as Error).message ?? e) };
    }
    if (last.status === "done" || last.status === "failed") break;
  }
  console.log(`  ${label}: ${last.status} en ${Math.round((Date.now() - t0) / 1000)} s${last.error ? ` · ${last.error}` : ""}`);
  return { ...last, elapsed_s: Math.round((Date.now() - t0) / 1000) };
}

/** Fotograma compuesto desde las fichas (camino real: job de imagen nano-banana-3), para modelos sin referencias. */
async function composeFrame(): Promise<string | null> {
  const cache = `${OUT}/_composed.json`;
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8")).url ?? null;
  const { graph, shot } = makeGraph({ frame_prompt: baseShot.frame_prompt || baseShot.description, aspect_ratio: "9:16" });
  const jd = buildShotJobData("image", { shot, graph, caps: null });
  const prov = new VulcanoImageProvider();
  const sub = await prov.submit({ ...(jd.payload as Row), model: jd.model, vulcano_provider: jd.provider } as never);
  if (!RUN) return "DRY-RUN-composed";
  const fin = await pollUntilDone(prov, sub.extId, "fotograma compuesto", 10);
  addLedger("frame-composed", Number(fin.cost ?? 0), fin.status);
  if (!fin.url) return null;
  // Persistido en S3 (las URLs del proveedor caducan): misma carpeta que los vídeos publicados.
  const buf = execFileSync("curl", ["-s", fin.url], { maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(`${DL}/fotograma-compuesto.jpg`, buf);
  const url = await putPublicObject(`share/pruebas-r2v/${TANDA}/fotograma-compuesto.jpg`, buf, "image/jpeg");
  writeFileSync(cache, JSON.stringify({ url, cost: fin.cost }, null, 2));
  return url;
}

// ── Resumen de la escena ─────────────────────────────────────────────────────
const loc = db.locations.find((l: Row) => l.id === baseShot.location_id);
console.log(`\n${series.title} · ${node!.code} «${node!.title}» · clip ${clipN} (${SHOT})`);
console.log(`Localización: ${loc?.name ?? "—"} · personajes: ${(baseShot.character_ids ?? []).map(charName).filter(Boolean).join(", ") || "—"} · duración del clip: ${baseShot.duration_seconds ?? "?"} s`);
console.log(`Descripción: ${baseShot.description ?? ""}`);
for (const l of shotLines) console.log(`  ${l.kind === "narration" ? "(narración) " : ""}${charName(l.character_id) ?? l.speaker ?? "?"}: ${l.text}`);
console.log(`Tanda: ${TANDA}\n`);

if (!has("html")) {
  const needsComposed = plans.some((p) => !p.hasRefs);
  const existingFrame: string | null = baseShot.start_frame_url ?? null;
  const total = plans.reduce((a, p) => a + p.estimate, 0) + (needsComposed && !existingFrame ? FRAME_ESTIMATE : 0);
  console.log(`Coste ESTIMADO: ${total.toFixed(2)} USD (${plans.length} modelos)${BUDGET != null ? ` · tope: ${BUDGET} USD · ya gastado en esta tanda: ${spent().toFixed(2)} USD` : ""}`);
  if (RUN && spent() + total > BUDGET!) die(`PARADO: lo gastado (${spent().toFixed(2)}) + la estimación (${total.toFixed(2)}) pasa del tope de ${BUDGET} USD.`, 3);

  const composed = needsComposed ? existingFrame ?? (await composeFrame()) : null;
  const pending: { plan: Plan; extId: string; route: string; body: Row; debug: Row }[] = [];
  for (const plan of plans) {
    const label = `${plan.provider}/${plan.model}`;
    try {
      const { resolved } = await buildFor(plan, composed);
      const warnings = (resolved.debug.warnings as string[] | undefined) ?? [];
      if (resolved.blockedMessage) {
        console.log(`✗ ${label}: BLOQUEADO · ${resolved.blockedMessage}`);
        writeFileSync(`${OUT}/${plan.key}.json`, JSON.stringify({ ...plan, status: "blocked", error: resolved.blockedMessage }, null, 2));
        continue;
      }
      sent = null;
      const provider = new VulcanoVideoProvider();
      const sub = await provider.submit(resolved.payload as never);
      const cap = sent as { route: string; body: Row } | null;
      const refs = countRefs(cap?.body);
      console.log(`· ${label}: ${plan.duration} s · ${plan.resolution} · ≈${plan.estimate.toFixed(2)} $ · ${cap?.route} · ${refs.images} img / ${refs.audios} voces${warnings.length ? ` · avisos: ${warnings.join(" | ")}` : ""}`);
      if (has("verbose")) console.log(`    prompt: ${cap?.body?.prompt}`);
      if (!RUN) {
        writeFileSync(`${OUT}/${plan.key}.dry.json`, JSON.stringify({ ...plan, route: cap?.route, body: cap?.body, debug: resolved.debug }, null, 2));
        continue;
      }
      pending.push({ plan, extId: sub.extId, route: cap!.route, body: cap!.body, debug: resolved.debug });
    } catch (e) {
      const err = String((e as Error).message ?? e);
      console.log(`✗ ${label}: ERROR al enviar · ${err}`);
      if (RUN) {
        addLedger(plan.key, 0, "submit_error");
        writeFileSync(`${OUT}/${plan.key}.json`, JSON.stringify({ ...plan, route: (sent as Row)?.route, body: (sent as Row)?.body, status: "failed", error: err }, null, 2));
      }
    }
  }
  if (!RUN) {
    console.log("\n(en seco: no se ha llamado a Vulcano; añade --run --yes-paid --budget <USD> para lanzarlo)");
    process.exit(0);
  }
  console.log(`\nEnviados ${pending.length}; esperando resultados…`);
  const provider = new VulcanoVideoProvider();
  await Promise.all(
    pending.map(async ({ plan, extId, route, body, debug }) => {
      const fin = await pollUntilDone(provider, extId, `${plan.provider}/${plan.model}`);
      const cost = Number(fin.cost ?? 0);
      addLedger(plan.key, cost, fin.status);
      let file: string | null = null;
      if (fin.url) {
        file = `${plan.key}.mp4`;
        execFileSync("curl", ["-s", "-o", `${DL}/${file}`, fin.url]);
      }
      // Sin `url` del proveedor: es un enlace firmado que caduca; el vídeo va descargado y luego a S3.
      const rest: Row = { ...fin };
      delete rest.url;
      writeFileSync(`${OUT}/${plan.key}.json`, JSON.stringify({ ...plan, route, body, debug, async_id: extId, ...rest, cost, file }, null, 2));
    }),
  );
  console.log(`\nGastado en esta tanda: ${spent().toFixed(3)} USD`);
}

// ── Página HTML (desde los JSON guardados de la tanda) ──────────────────────
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const PUBLIC_BASE = (process.env.DEDALO_S3_PUBLIC_BASE || "").replace(/\/$/, "");
// Solo URLs de nuestro CDN público (nunca enlaces firmados de proveedores, que caducan).
const isPublic = (u: unknown): u is string => typeof u === "string" && !!PUBLIC_BASE && u.startsWith(`${PUBLIC_BASE}/`);
const ORDER: Record<string, number> = { grok: 0, wiroai: 1, openrouter: 2 };

function resultNote(r: Row): string {
  if (r.status === "blocked") return `Bloqueado: ${r.error}`;
  if (r.status !== "done") return `Error: ${r.error ?? r.status}`;
  if (!r.hasRefs) return "OK sin referencias (el modelo no las admite: fotograma compuesto desde las fichas)";
  const refs = countRefs(r.body);
  return refs.audios === 0 && shotLines.length > 0 ? "OK (voz descrita en el prompt: el modelo no admite voces de referencia)" : "OK";
}

function buildHtml(): string {
  const results: Row[] = readdirSync(OUT)
    .filter((f) => f.endsWith(".json") && !f.startsWith("_") && !f.includes(".dry."))
    .map((f) => JSON.parse(readFileSync(`${OUT}/${f}`, "utf8")))
    .sort((a, b) => (ORDER[a.provider] ?? 9) - (ORDER[b.provider] ?? 9) || a.model.localeCompare(b.model));
  // Referencias: las del envío con más imágenes (todos los modelos reciben las mismas fichas).
  const richest = results.filter((r) => r.body).sort((a, b) => countRefs(b.body).images - countRefs(a.body).images)[0];
  const refImgs = richest ? countRefs(richest.body).imageUrls.filter(isPublic) : [];
  const voiceBody = results.filter((r) => r.body).sort((a, b) => countRefs(b.body).audios - countRefs(a.body).audios)[0];
  const refAudios = voiceBody ? countRefs(voiceBody.body).audioUrls.filter(isPublic) : [];
  const composedInfo = existsSync(`${OUT}/_composed.json`) ? JSON.parse(readFileSync(`${OUT}/_composed.json`, "utf8")) : null;
  const composed = composedInfo?.url ?? null;
  // Coste de LO QUE SE ENSEÑA (los vídeos de la tabla + el fotograma compuesto), no el acumulado de la
  // tanda: si el clip se replanifica y se repite la prueba, el ledger suma también la versión anterior.
  const total = results.reduce((a, r) => a + (Number(r.cost) || 0), 0) + (Number(composedInfo?.cost) || 0);
  const rows = results.map((r) => {
    const ok = r.status === "done" && r.file;
    const refs = r.body ? countRefs(r.body) : null;
    const vid = ok ? `<video src="${esc(r.file)}" controls preload="metadata" width="200"></video><br><a href="${esc(r.file)}">abrir</a>` : "—";
    return `<tr${ok ? "" : ' class="bad"'}><td>${esc(r.provider)}</td><td>${esc(r.model)}</td><td>${esc(r.duration)} s</td><td>${esc(r.resolution)}</td>` +
      `<td>${r.cost != null ? Number(r.cost).toFixed(3) : "0"}</td><td>${refs ? `${refs.images} / ${refs.audios}` : "—"}</td><td>${esc(resultNote(r))}</td><td>${vid}</td></tr>`;
  });
  const dialogue = shotLines.map((l) => `<li><b>${esc(l.kind === "narration" ? "Narración" : charName(l.character_id) ?? l.speaker ?? "?")}:</b> ${esc(l.text)}</li>`).join("");
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dedalo · Omni Reference · ${esc(series.title)} · ${esc(node!.code)} clip ${clipN}</title>
<style>body{font-family:system-ui;margin:24px;background:#111;color:#eee;max-width:1400px}table{border-collapse:collapse;margin:16px 0 40px}td,th{border:1px solid #444;padding:6px 10px;vertical-align:middle;font-size:14px}th{background:#222}tr.bad td{background:#2a1515}a{color:#8cf}.refs img{height:160px;margin:0 10px 10px 0;border-radius:4px}.scene{background:#1a1a1a;padding:12px 16px;border-radius:6px}audio{margin-right:10px}</style>
<h1>${esc(series.title)} — ${esc(node!.title)} · clip ${clipN}</h1>
<p>Prueba de <b>Omni Reference</b> (imágenes de referencia + voces de referencia) con los modelos de vídeo de Dedalo. Coste real total: <b>${total.toFixed(2)} $</b>.</p>
<div class="scene"><p><b>Escena:</b> ${esc(baseShot.description)}</p>${dialogue ? `<ul>${dialogue}</ul>` : ""}</div>
${refImgs.length ? `<h2>Referencias enviadas</h2><div class="refs">${refImgs.map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>` : ""}
${refAudios.length ? `<div>${refAudios.map((u) => `<audio src="${esc(u)}" controls preload="none"></audio>`).join("")}</div>` : ""}
${isPublic(composed) ? `<p>Fotograma compuesto (solo para modelos sin referencias):</p><div class="refs"><img src="${esc(composed)}" alt=""></div>` : ""}
<h2>Resultados</h2><table><tr><th>Proveedor</th><th>Modelo</th><th>Dur.</th><th>Res.</th><th>Coste $</th><th>Refs (img / voces)</th><th>Resultado</th><th>Vídeo</th></tr>${rows.join("")}</table>
</html>`;
}

const page = buildHtml();
writeFileSync(`${DL}/index.html`, page);
console.log(`Página: ${DL}/index.html`);

if (has("publish")) {
  if ((process.env.DEDALO_ASSET_STORE || "").trim().toLowerCase() !== "s3" || !PUBLIC_BASE) die("Para publicar hace falta DEDALO_ASSET_STORE=s3 y DEDALO_S3_PUBLIC_BASE en .env.local.");
  const prefix = `share/pruebas-r2v/${TANDA}`;
  const files = readdirSync(DL).filter((f) => f.endsWith(".mp4"));
  for (const f of files) await putPublicObject(`${prefix}/${f}`, readFileSync(`${DL}/${f}`), "video/mp4");
  const url = await putPublicObject(`${prefix}/index.html`, page, "text/html; charset=utf-8");
  console.log(`Publicado (${files.length} vídeos): ${url}`);
}
