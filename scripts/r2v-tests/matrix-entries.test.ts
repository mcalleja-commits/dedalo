// Dry-run (sin red) del payload que Dedalo manda a Vulcano para CADA modelo de la lista blanca
// (`src/config/video-models.json`), por el camino real: buildShotJobData → resolveR2VPayload →
// VulcanoVideoProvider.submit, con `fetch` interceptado. Comprueba etiquetas del prompt, dónde viajan
// las referencias (clave común o `extra_params` de Wiro), mayúsculas de la resolución y el modo
// Start & end frame. Ejecutar: node --no-warnings scripts/r2v-tests/matrix-entries.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

process.env.DEDALO_VULCANO_URL = "https://vulcano.test/api";
delete process.env.DEDALO_R2V_TRANSPORT;

const { makeGraph, makeShot, makeLine, maria } = await import("./_fixtures");
const { listJsonVideoProviders, getJsonVideoCapabilities } = await import("@/lib/models/video-source");
const { buildShotJobData } = await import("@/lib/production");
const { resolveR2VPayload } = await import("@/lib/jobs/submit");
const { findR2VEntryByNativeModel, getR2VModel } = await import("@/lib/r2v/registry");
const { VulcanoVideoProvider } = await import("@/lib/providers/vulcano");
const { perVoiceReferenceSeconds } = await import("@/lib/voice-reference");

// Fetch interceptado: nada sale a la red; se guarda el último body enviado a Vulcano.
let sent: { route: string; body: Record<string, unknown> } | null = null;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!u.startsWith("https://vulcano.test/api/")) throw new Error(`red no permitida en el test: ${u}`);
  sent = { route: u.slice("https://vulcano.test/api/".length), body: JSON.parse(String(init?.body ?? "{}")) };
  return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: "T" } } }), { status: 200 });
}) as typeof fetch;

// María habla con su muestra ya recortada (para no descargar nada).
const mariaVoz = {
  ...maria,
  voice: { ...maria.voice!, reference_url: "https://cdn.example.com/maria-ref.mp3", reference_source_url: maria.voice!.sample_url, reference_duration_secs: 5 },
};
const caps = { video: getJsonVideoCapabilities(), image: [], audio: [] };

async function bodyFor(provider: string, model: string, mode: "r2v" | "first_last") {
  const entry = findR2VEntryByNativeModel({ provider, model });
  const shot = makeShot({
    provider, model, transition: "cut", resolution: null, aspect_ratio: "9:16", duration_seconds: 4,
    audio_mode: entry && !entry.audio ? "model" : "references",
    generation_mode: mode,
    start_frame_url: mode === "first_last" || !entry ? "https://cdn.example.com/start.png" : null,
    end_frame_url: mode === "first_last" ? "https://cdn.example.com/end.png" : null,
    description: "@beekeeper gently lifts the honeycomb frame while @maria watches him in @apiary.",
  });
  const line = makeLine({ shot_id: shot.id, character_id: maria.id, speaker: "Maria" });
  const graph = makeGraph({ shots: [shot], lines: [line], characters: [mariaVoz, ...makeGraph().characters.slice(1)] });
  // En Start & end frame se fuerza el modo aunque el JSON diga first_last_frame:false (igual que la matriz real).
  const forced = {
    ...caps,
    video: caps.video.map((p) => ({ ...p, models: p.models.map((m) => (m.model === model && !m.generation_modes.includes("first_last") ? { ...m, generation_modes: [...m.generation_modes, "first_last" as const] } : m)) })),
  };
  const jd = buildShotJobData("video", { shot, graph, caps: forced });
  const repo = { getGraph: async () => graph, listShots: async () => graph.shots, updateCharacter: async () => {}, updateShot: async () => {} };
  const job = { id: "j", kind: "video", series_id: graph.series.id, shot_id: shot.id, provider: jd.provider, model: jd.model, payload: jd.payload };
  const resolved = await resolveR2VPayload(repo as never, job as never, jd.payload as never);
  assert.equal(resolved.blockedMessage, undefined, `${provider}/${model} ${mode}: bloqueado: ${resolved.blockedMessage}`);
  sent = null;
  await new VulcanoVideoProvider().submit(resolved.payload as never);
  assert.ok(sent, `${provider}/${model}: no se envió nada`);
  return { entry, ...(sent as unknown as { route: string; body: Record<string, unknown> }) };
}

const tag = (template: string, n: number) => template.replace("{n}", String(n));
let checked = 0;

/** Referencias (imágenes + voz) y sus etiquetas en Omni Reference. */
function checkRefs(where: string, entry: NonNullable<ReturnType<typeof findR2VEntryByNativeModel>>, b: Record<string, unknown>, prompt: string) {
  const img = entry.image!;
  // Las 3 menciones con imagen: beekeeper, maria, apiary → etiquetas desde `start`.
  for (let i = 0; i < 3; i++) assert.ok(prompt.includes(`${tag(img.template, img.start + i)} is`), `${where}: falta ${tag(img.template, img.start + i)} en ${prompt}`);
  const extra = (b.extra_params ?? {}) as Record<string, unknown>;
  const imgs = img.via === "extra_params" ? extra[img.field] : b.reference_images;
  assert.ok(Array.isArray(imgs) && imgs.length === 3, `${where}: 3 imágenes de referencia en ${img.via ?? "reference_images"}`);
  assert.ok(!JSON.stringify(imgs).includes("start.png") && !JSON.stringify(imgs).includes("end.png"), `${where}: los fotogramas no van entre las referencias`);
  if (img.via === "extra_params") assert.equal(b.reference_images, undefined, `${where}: no debe ir también como reference_images (sería inputImage = primer fotograma)`);
  if (entry.audio) {
    const a = entry.audio;
    assert.ok(prompt.includes(`Maria speaks using ${tag(a.template, a.start)}`), `${where}: voz ${tag(a.template, a.start)}`);
    const auds = a.via === "extra_params" ? extra[a.field] : b.reference_audios;
    assert.ok(Array.isArray(auds) && auds.length === 1, `${where}: 1 audio de referencia`);
    // Muse (fullSample): la muestra entera; el resto, el recorte de ≤ 8 s.
    if (a.format !== "voice_id") assert.equal((auds as string[])[0], a.fullSample ? maria.voice!.sample_url : "https://cdn.example.com/maria-ref.mp3");
  } else {
    assert.equal(b.reference_audios, undefined, `${where}: sin regla de audio no se manda voz`);
    assert.ok(prompt.includes("Maria's voice:"), `${where}: la voz se describe en texto`);
  }
}

/** Start & end frame: ninguna imagen de referencia (ni etiquetas de ficha); las voces, igual que en Omni Reference. */
function checkVoicesOnly(where: string, entry: NonNullable<ReturnType<typeof findR2VEntryByNativeModel>>, b: Record<string, unknown>, prompt: string) {
  const img = entry.image!;
  const extra = (b.extra_params ?? {}) as Record<string, unknown>;
  for (let i = 0; i < 3; i++) assert.ok(!new RegExp(`${tag(img.template, img.start + i).replace(/[[\]]/g, "\\$&")} is (Beekeeper|Maria|Apiary)`).test(prompt), `${where}: etiqueta de ficha en Start & end: ${prompt}`);
  if (img.via === "extra_params") assert.equal(extra[img.field], undefined, `${where}: sin ${img.field}`);
  const refs = (b.reference_images ?? []) as string[];
  assert.ok(refs.every((u) => /start\.png|end\.png/.test(u)), `${where}: solo fotogramas entre las imágenes: ${JSON.stringify(refs)}`);
  assert.ok(/Beekeeper/.test(prompt) && /Maria/.test(prompt), `${where}: los nombres siguen en el prompt`);
  if (entry.audio) {
    const a = entry.audio;
    assert.ok(prompt.includes(`Maria speaks using ${tag(a.template, a.start)}`), `${where}: voz ${tag(a.template, a.start)}`);
    const auds = a.via === "extra_params" ? extra[a.field] : b.reference_audios;
    assert.ok(Array.isArray(auds) && auds.length === 1, `${where}: 1 audio de referencia`);
  } else {
    assert.equal(b.reference_audios, undefined, `${where}: sin regla de audio no se manda voz`);
    assert.ok(prompt.includes("Maria's voice:"), `${where}: la voz se describe en texto`);
  }
}

for (const p of listJsonVideoProviders()) {
  for (const m of p.models) {
    const where = `${p.provider}/${m.model}`;
    // r2v_entry del JSON y mapa del registro coinciden.
    const entry = findR2VEntryByNativeModel({ provider: p.provider, model: m.model });
    assert.equal(entry?.id ?? null, m.r2v_entry, `${where}: r2v_entry del JSON ≠ registro`);
    if (m.r2v_entry) assert.ok(getR2VModel(m.r2v_entry), `${where}: r2v_entry inexistente`);

    // ── Omni Reference ──
    const r = await bodyFor(p.provider, m.model, "r2v");
    const b = r.body;
    const prompt = String(b.prompt);
    assert.equal(b.aspect_ratio, "9:16", `${where}: ratio`);
    assert.equal((b.config as { provider: string }).provider, p.provider, `${where}: config.provider`);
    if (p.provider !== "grok") assert.equal(b.model, m.model, `${where}: modelo real en body.model`);
    assert.ok(!/@(maria|beekeeper|apiary)\b/.test(prompt), `${where}: @alias crudo en el prompt: ${prompt}`);
    if (entry) {
      assert.equal(r.route, "model/TextToVideo", `${where}: Omni Reference en corte va sin fotograma`);
      checkRefs(where, entry, b, prompt);
    } else {
      // Ruta sin referencias (Kling 4.5 Preview): fotograma compuesto + diálogo en el texto.
      assert.equal(r.route, "model/ImageToVideo", `${where}: sin referencias lleva el fotograma compuesto`);
      assert.equal(b.image, "https://cdn.example.com/start.png");
      assert.equal(b.reference_images, undefined);
      assert.ok(prompt.includes('Maria says: "Mira cuánta miel han producido."'), `${where}: falta el diálogo: ${prompt}`);
    }
    // Resolución: la más baja, en la caja que pide cada proveedor.
    if (p.provider === "wiroai") {
      const res = String(b.resolution);
      if (/^(bytedance|klingai|meta)\//.test(m.model)) assert.equal(res, res.toLowerCase(), `${where}: minúscula`);
      else assert.equal(res, res.toUpperCase(), `${where}: MAYÚSCULA`);
    }
    if (/^alibaba\/.*-r2v$/.test(m.model)) assert.equal((b.extra_params as Record<string, unknown>)?.audioEnabled, "true", `${where}: audioEnabled`);

    // ── Start & end frame ──
    const f = await bodyFor(p.provider, m.model, "first_last");
    const fb = f.body;
    const fextra = (fb.extra_params ?? {}) as Record<string, unknown>;
    const fprompt = String(fb.prompt);
    // Start & end frame = SOLO image (inicio) + last_frame (final) + voces de referencia: ninguna ficha.
    if (entry) checkVoicesOnly(where, entry, fb, fprompt);
    else assert.equal(fb.reference_images, undefined, `${where}: modelo sin referencias`);
    const wiroPacked = p.provider === "wiroai" && !!entry?.audio;
    if (wiroPacked) {
      // Wiro: su ImageToVideo no lleva voces → TextToVideo con los fotogramas aparte (packWiroFirstLastWithRefs).
      assert.equal(f.route, "model/TextToVideo", `${where}: Start & end frame con voces va por TextToVideo en Wiro`);
      assert.equal(fb.image, undefined, `${where}: sin image (sería inputImage)`);
      assert.equal(fb.last_frame, undefined, `${where}: sin last_frame suelto`);
      const img = entry!.image!;
      if (img.via === "extra_params") {
        assert.deepEqual(fextra.inputImage, ["https://cdn.example.com/start.png"], `${where}: inputImage = [inicio]`);
        assert.deepEqual(fextra.inputImageLast, ["https://cdn.example.com/end.png"], `${where}: inputImageLast = [final]`);
      } else {
        // Sin campo de fotogramas: inicio y final son las únicas imágenes (Image 1 y 2) y el prompt lo dice.
        assert.deepEqual(fb.reference_images, ["https://cdn.example.com/start.png", "https://cdn.example.com/end.png"], `${where}: solo inicio + final`);
        assert.ok(fprompt.startsWith(`${tag(img.template, img.start)} is the first frame of the video and ${tag(img.template, img.start + 1)} is its last frame.`), `${where}: ${fprompt}`);
      }
    } else {
      assert.equal(f.route, "model/ImageToVideo", `${where}: Start & end frame va por ImageToVideo`);
      assert.equal(fb.image, "https://cdn.example.com/start.png", `${where}: image = inicio`);
      assert.equal(fb.last_frame, "https://cdn.example.com/end.png", `${where}: last_frame = final`);
      if (p.provider === "wiroai") assert.equal(fextra.inputImageLast, "https://cdn.example.com/end.png", `${where}: inputImageLast en extra_params`);
    }
    assert.ok(!/holding the exact pose/i.test(fprompt), `${where}: sin pose mantenida en Start & end frame`);
    checked++;
  }
}
assert.equal(checked, 19, "deben revisarse los 19 modelos de la lista blanca");

// Recorte de voz según el total del modelo.
assert.equal(perVoiceReferenceSeconds(undefined, 3), 8);
assert.equal(perVoiceReferenceSeconds(30, 3), 8); // 3 × 8 = 24 ≤ 30
assert.equal(perVoiceReferenceSeconds(15, 3), 4.9); // MiniMax/Wan 3.0: 3 × 4,9 = 14,7
assert.equal(perVoiceReferenceSeconds(15, 2), 7.4);
assert.equal(perVoiceReferenceSeconds(15, 1), 8);

// Sondeo: si Vulcano responde con error (p. ej. Wiro «Task failed with pexit=1»), el job falla ya con
// ese mensaje; un fallo de red sigue lanzando (lo reintenta jobs/poll.ts).
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ success: false, errors: { "model-execution-failed": "Task failed with pexit=1" } }), { status: 200 })) as typeof fetch;
const rejected = await new VulcanoVideoProvider().poll("123");
assert.equal(rejected.status, "failed");
assert.match(String(rejected.error), /pexit=1/);
globalThis.fetch = (async () => {
  throw new Error("ECONNRESET");
}) as typeof fetch;
await assert.rejects(() => new VulcanoVideoProvider().poll("123"), /ECONNRESET/);

console.log("matrix-entries.test.ts OK (19 modelos × 2 modos)");
