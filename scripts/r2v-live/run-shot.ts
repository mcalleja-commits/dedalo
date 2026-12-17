// Prueba R2V de un plano por el CÓDIGO REAL de Dedalo (sin reimplementar nada):
//   buildShotJobData (payload base) → resolveR2VPayload (compilador + adaptadores de jobs/submit.ts)
//   → VulcanoVideoProvider.submit (body HTTP real) → poll.
//
// Uso:
//   node scripts/r2v-live/run-shot.ts --shot <id> --target <t> [--duration N] [--resolution 480p] [--run --yes-paid]
//   targets: grok | wiro_ref | openrouter_seedance | imagerouter_seedance | imagerouter_minimax
//
// - Lee `.data/db.json` en SOLO LECTURA; el plano se modifica solo en memoria (proveedor, modelo,
//   audio_mode "references", duración).
// - Sin `--run` (por defecto) intercepta `fetch`: imprime la ruta y el body EXACTOS que se mandarían a
//   Vulcano y no hace ninguna llamada de red.
// - `--run --yes-paid` lo envía de verdad (cuesta dinero), sondea hasta terminar y guarda el resultado
//   en /tmp/dedalo-r2v-live/<target>.json.
// - Lee `.env.local` (DEDALO_VULCANO_URL) sin imprimir ningún valor.
import { register } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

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

const TARGETS: Record<string, { provider: string; model: string; duration: number; audio_mode?: string }> = {
  grok: { provider: "grok", model: "grok_imagine_video_15", duration: 6 },
  wiro_ref: { provider: "wiroai", model: "bytedance/seedance-2-5-reference", duration: 4 },
  openrouter_seedance: { provider: "openrouter", model: "bytedance/seedance-2.5", duration: 4 },
  imagerouter_seedance: { provider: "imagerouter", model: "bytedance/seedance-2.5", duration: 4, audio_mode: "model" },
  imagerouter_minimax: { provider: "imagerouter", model: "minimax/h3", duration: 5, audio_mode: "model" },
};

const seriesId = arg("series", "NN4Ci-epOu6hQF7d")!;
const shotId = arg("shot", "wv-X6A5sBsipcBEs")!;
const targetName = arg("target")!;
const target = TARGETS[targetName];
if (!target) {
  console.error(`--target debe ser uno de: ${Object.keys(TARGETS).join(", ")}`);
  process.exit(2);
}
const RUN = has("run");
if (RUN && !has("yes-paid")) {
  console.error("--run cuesta dinero: añade también --yes-paid.");
  process.exit(2);
}
const duration = Number(arg("duration", String(target.duration)));
const resolution = arg("resolution", "480p")!;

// ── Repo de solo lectura sobre db.json ─────────────────────────────────────
const db = JSON.parse(readFileSync(`${ROOT}.data/db.json`, "utf8"));

// Variantes de prueba: SOLO en memoria (nunca se escriben en db.json). Sirven para probar casos que la
// serie aún no tiene, p. ej. dos personajes que hablan en el mismo plano (2 imágenes + 2 voces).
type Variant = {
  description: string;
  lines: Array<{ character: string; kind: string; text: string }>;
  /** Alias en memoria para series antiguas sin `@alias`: nombre del personaje → alias. */
  characterAliases?: Record<string, string>;
  /** Igual para localizaciones: nombre → alias. */
  locationAliases?: Record<string, string>;
  /** Localización del plano (por nombre). */
  location?: string;
  /** Quita el fotograma guardado (p. ej. URL temporal de Vulcano ya caducada) → TextToVideo con referencias. */
  clearFrame?: boolean;
};
const VARIANTS: Record<string, Variant> = {
  dos_personajes: {
    description:
      "Plano medio en @consulta tras la última consulta, luz gris de ventana y fluorescente verdoso, lluvia en la persiana. " +
      "@lucia, con el uniforme de enfermera blanco y la rebeca azul marino, está sentada a la mesa. @martina, con el pelo mojado " +
      "por la lluvia, asoma por la puerta, se acerca a su madre y la mira preocupada. Lucía le acaricia la mejilla. " +
      "Sonido: lluvia, el zumbido del fluorescente.",
    lines: [
      { character: "Martina", kind: "dialogue", text: "Mamá, ¿tú también tienes sal en la boca?" },
      { character: "Lucía", kind: "dialogue", text: "No, cariño. Vámonos a casa." },
    ],
  },
  // «Guardianes del Santuario», Ep. 1 · clip 2 (UCepz391PSaMKbJ7): la descripción real del plano con @alias,
  // y una frase por personaje (las de Cástor y Ofión son las de los clips 3 y 4).
  tres_guardianes: {
    description:
      "@patio por la mañana, bajo la parra, luz dorada. Plano general. Tres chicos adolescentes desayunan en la mesa de madera: " +
      "@aristeo, con quitón blanco; @castor, con quitón rojo teja de un hombro; @ofion, alto, con quitón gris y clámide violeta. " +
      "Cástor alarga la mano con disimulo hacia el último higo del plato de Ofión. Anime shōnen, cel shading, ambiente cálido y cómico.",
    lines: [
      { character: "Cástor", kind: "dialogue", text: "¡El último higo es mío, Víbora!" },
      { character: "Ofión", kind: "dialogue", text: "Tócalo y te muerdo, Tigre." },
      { character: "Aristeo", kind: "dialogue", text: "Ya basta, los dos." },
    ],
    characterAliases: { "Aristeo": "aristeo", "Cástor": "castor", "Ofión": "ofion" },
    locationAliases: { "Patio de los guardianes": "patio" },
    location: "Patio de los guardianes",
    clearFrame: true,
  },
};
const variantName = arg("variant");
const variant = variantName ? VARIANTS[variantName] : undefined;
if (variantName && !variant) {
  console.error(`--variant debe ser uno de: ${Object.keys(VARIANTS).join(", ")}`);
  process.exit(2);
}
if (variant) {
  const base = db.shots.find((s: { id: string }) => s.id === shotId);
  const mine = (r: { series_id?: string }) => r.series_id === seriesId;
  for (const c of db.characters) if (mine(c) && variant.characterAliases?.[c.name]) c.alias = variant.characterAliases[c.name];
  for (const l of db.locations) if (mine(l) && variant.locationAliases?.[l.name]) l.alias = variant.locationAliases[l.name];
  const loc = variant.location ? db.locations.find((l: { name: string; series_id?: string }) => mine(l) && l.name === variant.location) : null;
  const speakerIds = variant.lines.map((l) => db.characters.find((c: { name: string; series_id?: string }) => mine(c) && c.name === l.character)?.id);
  db.shots = db.shots.map((s: Record<string, unknown>) => {
    if (s.id !== shotId) return s;
    const out: Record<string, unknown> = { ...s, description: variant.description };
    if (loc) out.location_id = loc.id;
    if (variant.characterAliases) out.character_ids = [...new Set(speakerIds.filter(Boolean))]; // datos antiguos: venía como string
    if (variant.clearFrame) { out.start_frame_url = null; out.last_frame_url = null; }
    return out;
  });
  db.lines = (db.lines ?? []).filter((l: { shot_id: string }) => l.shot_id !== shotId);
  variant.lines.forEach((l, i) => {
    const ch = db.characters.find((c: { series_id: string; name: string }) => c.series_id === seriesId && c.name === l.character);
    if (!ch) throw new Error(`Variante: no existe el personaje ${l.character}`);
    db.lines.push({
      id: `variant-${i}`, series_id: seriesId, node_id: base.node_id, shot_id: shotId, order_index: i,
      kind: l.kind, character_id: ch.id, speaker: ch.name, text: l.text, voice_id: null, direction: null,
      audio_url: null, status: "pending", cost_usd: 0, created_at: new Date().toISOString(),
    });
  });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const bySeries = (rows: Row[]): Row[] => (rows ?? []).filter((r: Row) => r.series_id === seriesId);
// --camera <id>: camera_motion del catálogo del skill (assets/camera-movements.json), solo en memoria.
// --description "<texto>": descripción del plano, solo en memoria.
const cameraId = arg("camera");
let cameraMotion: string | undefined;
if (cameraId) {
  const cat = JSON.parse(readFileSync(`${ROOT}skills/micro-series/assets/camera-movements.json`, "utf8"));
  cameraMotion = cat.moves.find((m: { id: string }) => m.id === cameraId)?.prompt;
  if (!cameraMotion) throw new Error(`--camera: no existe ${cameraId} en el catálogo`);
}
const descriptionOverride = arg("description");
const shots: Row[] = bySeries(db.shots).map((s: Row) =>
  s.id === shotId
    ? {
        ...s, provider: target.provider, model: target.model, audio_mode: target.audio_mode ?? "references", duration_seconds: duration, resolution,
        ...(cameraMotion ? { camera_motion: cameraMotion } : {}),
        ...(descriptionOverride ? { description: descriptionOverride } : {}),
      }
    : s,
);
const shotIds = new Set(shots.map((s: { id: string }) => s.id));
const characters = bySeries(db.characters);
const graph: Row = {
  series: db.series.find((s: { id: string }) => s.id === seriesId),
  characters,
  locations: bySeries(db.locations),
  props: bySeries(db.props),
  variables: bySeries(db.variables ?? []),
  nodes: bySeries(db.nodes),
  choices: bySeries(db.choices ?? []),
  shots,
  lines: (db.lines ?? []).filter((l: { shot_id: string }) => shotIds.has(l.shot_id)),
  character_refs: Object.fromEntries(
    characters.map((c: { id: string }) => [c.id, (db.character_refs ?? []).filter((r: { character_id: string }) => r.character_id === c.id)]),
  ),
};
const repo = {
  getGraph: async () => graph,
  listShots: async () => shots,
  updateCharacter: async () => {
    /* solo lectura: los recortes de voz se suben a S3 pero no se guardan en la ficha */
  },
  updateShot: async () => {
    /* solo lectura: no se guarda nada */
  },
};

// Personajes con muestra pero sin voz de Grok (el Director aún no se la ha elegido): se asigna EN MEMORIA
// la primera del mismo ranking que usa el Director, y se avisa.
if (target.provider === "grok") {
  const { rankXaiVoices } = await import("@/lib/voice-xai-match");
  const { resolveCharacterGender } = await import("@/lib/character-gender");
  const used = new Set(characters.map((c: Row) => c.voice?.voice_ids?.xai).filter(Boolean));
  for (const c of characters) {
    const v = (c.voice ??= {});
    if ((v.voice_ids ?? {}).xai) continue;
    // Igual que el Director: sexo del personaje, idioma de la serie y sin repetir voces ya usadas.
    const ranked = rankXaiVoices({ gender: resolveCharacterGender(c), description: v.description ?? c.description ?? null, language: graph.series.language });
    const top = ranked.find((r) => !used.has(r.voice.voice_id)) ?? ranked[0];
    if (top) used.add(top.voice.voice_id);
    if (top) {
      v.voice_ids = { ...(v.voice_ids ?? {}), xai: top.voice.voice_id };
      console.log(`(en memoria) voz de Grok para ${c.name}: ${top.voice.voice_id}`);
    }
  }
}

const { buildShotJobData } = await import("@/lib/production");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { VulcanoVideoProvider } = await import("@/lib/providers/vulcano");

const shot = shots.find((s: { id: string }) => s.id === shotId);
if (!shot) throw new Error(`No existe el plano ${shotId} en la serie ${seriesId}`);
const jobData = buildShotJobData("video", { shot, graph, caps: null });
const job = { id: "live-test", kind: "video", series_id: seriesId, shot_id: shotId, provider: jobData.provider, model: jobData.model, payload: jobData.payload };
const resolved = await resolveR2VPayload(repo as never, job as never, jobData.payload as never);

console.log(`\n=== ${targetName} · ${target.provider} / ${target.model} · ${duration}s · ${resolution} ===`);
console.log("transporte:", resolved.debug.transport, "· endpoint:", resolved.debug.endpoint);
if (resolved.blockedMessage) {
  console.log("BLOQUEADO:", resolved.blockedMessage);
  process.exit(1);
}
const warnings = (resolved.debug.warnings as Array<{ message?: string }> | undefined) ?? [];
if (warnings.length) console.log("avisos:", warnings.map((w) => w.message ?? JSON.stringify(w)).join(" | "));

// Captura del body HTTP que construye el proveedor real.
const realFetch = globalThis.fetch;
let sent: { route: string; body: Record<string, unknown> } | null = null;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  const route = u.replace(/^.*\/api\//, "");
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (!sent && /model\/(TextToVideo|ImageToVideo)$/.test(route)) {
    // --drop k1,k2: experimento — quita claves del body justo antes de enviarlo (p. ej. generate_audio,
    // que los adaptadores ponen siempre) para ver qué hace el proveedor sin ellas.
    for (const k of (arg("drop") ?? "").split(",").filter(Boolean)) delete body[k];
    if (init) init = { ...init, body: JSON.stringify(body) };
    sent = { route, body };
  }
  if (!RUN) {
    return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: "DRY-RUN" } } }), { status: 200 });
  }
  return realFetch(url, init);
}) as typeof fetch;

const provider = new VulcanoVideoProvider();
const submitted = await provider.submit(resolved.payload as never);
const capture = sent as { route: string; body: Record<string, unknown> } | null;
const { prompt, ...rest } = (capture?.body ?? {}) as Record<string, unknown>;
console.log("ruta:", capture?.route);
console.log("body (sin prompt):", JSON.stringify(rest, null, 2));
console.log("prompt:\n" + prompt);

if (!RUN) {
  console.log("\n(en seco: no se ha llamado a Vulcano)");
  process.exit(0);
}

console.log("\nenviado · id asíncrono:", submitted.extId, "· coste estimado:", submitted.cost);
const t0 = Date.now();
let final: Record<string, unknown> = {};
while (Date.now() - t0 < 15 * 60 * 1000) {
  await new Promise((r) => setTimeout(r, 15000));
  const st = (await provider.poll(submitted.extId)) as unknown as Record<string, unknown>;
  process.stdout.write(`  ${Math.round((Date.now() - t0) / 1000)}s · ${st.status}\n`);
  if (st.status === "done" || st.status === "failed") {
    final = st;
    break;
  }
}
const out = { target: targetName, route: capture?.route, body: capture?.body, async_id: submitted.extId, ...final, elapsed_s: Math.round((Date.now() - t0) / 1000) };
mkdirSync("/tmp/dedalo-r2v-live", { recursive: true });
writeFileSync(`/tmp/dedalo-r2v-live/${targetName}${variantName ? "-" + variantName : ""}${arg("tag") ? "-" + arg("tag") : ""}.json`, JSON.stringify(out, null, 2));
console.log("resultado:", final.status, final.url ?? final.error ?? "", "· coste real:", final.cost);
