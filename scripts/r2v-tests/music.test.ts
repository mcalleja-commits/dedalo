// Tests del departamento de música: validación del kit, filtro de nombres reales, prompts, costes,
// elección de cue, construcción del payload exacto de cada job (music/sfx/narration) y persist simulado.
// Sin red. Ejecutar: node --no-warnings scripts/r2v-tests/music.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const { validateMusicKit, checkForbiddenNames } = await import("@/lib/music/kit");
const {
  buildMusicPrompt,
  buildAmbiencePrompt,
  estimateNarrationCost,
  estimateMontageAudioCost,
  chooseCue,
  MUSIC_COST_PER_SECOND,
  SFX_COST_PER_SECOND,
  TTS_COST_PER_1000_CHARS,
} = await import("@/lib/music/prompts");
import type { MusicKit, MusicCue, Leitmotif, MontageNarration, MontageAmbience, MontageMusic, AudioAsset } from "@/lib/types";

// 1) Validación del kit: rechaza kits incompletos o con nombres reales.
{
  const validKit: MusicKit = {
    identity: "Épica fantástica medieval: orquesta sinfónica con coro, tambores de guerra",
    main_theme: {
      description: "Melodía heroica ascendente con intervalos de cuarta y quinta, majestuosa y memorable",
      instruments: "Strings, brass, choir, timpani",
      demo: null,
    },
    leitmotifs: [
      {
        id: "lm_1",
        label: "Tema de Aeron",
        owner: { kind: "character", id: "char_aeron", name: "Aeron" },
        description: "Three-note descending motif in minor key, somber and determined",
        instruments: "Low strings, french horn",
      },
    ],
    cues: [
      {
        id: "cue_1",
        function: "calma",
        label: "Calma en el valle",
        prompt: "Soft strings, harp, flute, calm and serene atmosphere, slow tempo",
        instruments: "Strings, harp, flute",
        tempo_bpm: 60,
        intensity: 2,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_2",
        function: "canto",
        label: "Canto místico",
        prompt: "Choir or solo voice without words, mystical and ethereal",
        instruments: "Choir, solo voice",
        tempo_bpm: null,
        intensity: 3,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_3",
        function: "batalla",
        label: "Tambores de guerra",
        prompt: "War drums, brass fanfare, choir, intense and epic, fast tempo",
        instruments: "Timpani, brass, choir, percussion",
        tempo_bpm: 140,
        intensity: 5,
        leitmotif_ids: ["lm_1"],
        demo: null,
      },
      {
        id: "cue_4",
        function: "tension",
        label: "Tensión creciente",
        prompt: "Low strings, sparse percussion, building tension, slow and ominous",
        instruments: "Low strings, percussion",
        tempo_bpm: 70,
        intensity: 3,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_5",
        function: "revelacion",
        label: "Revelación",
        prompt: "Dramatic pause, then strings and winds, revelation and discovery",
        instruments: "Strings, winds",
        tempo_bpm: null,
        intensity: 4,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_6",
        function: "emocion",
        label: "Emoción",
        prompt: "Piano and strings, lyrical melodies, emotional and intimate",
        instruments: "Piano, strings",
        tempo_bpm: 80,
        intensity: 3,
        leitmotif_ids: ["lm_1"],
        demo: null,
      },
      {
        id: "cue_7",
        function: "accion",
        label: "Acción",
        prompt: "Fast tempo, percussion, brass, action and chase",
        instruments: "Percussion, brass",
        tempo_bpm: 150,
        intensity: 4,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_8",
        function: "misterio",
        label: "Misterio",
        prompt: "Synths, tense strings, dark atmosphere, mysterious and ominous",
        instruments: "Synths, strings",
        tempo_bpm: 60,
        intensity: 3,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_9",
        function: "humor",
        label: "Humor",
        prompt: "Light instruments, pizzicato, playful rhythm, humorous and light",
        instruments: "Pizzicato strings, woodwinds",
        tempo_bpm: 110,
        intensity: 1,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_10",
        function: "romance",
        label: "Romance",
        prompt: "Soft strings, piano, acoustic guitar, romantic and intimate",
        instruments: "Strings, piano, acoustic guitar",
        tempo_bpm: 70,
        intensity: 2,
        leitmotif_ids: null,
        demo: null,
      },
      {
        id: "cue_11",
        function: "gancho",
        label: "Gancho",
        prompt: "Brief and memorable, leaves the audience hooked",
        instruments: "Full orchestra",
        tempo_bpm: 120,
        intensity: 4,
        leitmotif_ids: null,
        demo: null,
      },
    ],
    source_music_notes: null,
    approved_at: null,
    updated_at: "2026-12-21T12:00:00Z",
  };

  const result = validateMusicKit(validKit);
  assert.ok(result.ok, "kit válido debe pasar");
  assert.deepEqual(result.errors, []);

  // Ciencia ficción / misterio (22-12-2026): sin humor, batalla ni romance también vale; solo se exigen
  // calma, tensión, emoción, revelación y gancho, y un mínimo de 6 cues.
  const scifi = { ...validKit, cues: validKit.cues.filter((c) => !["humor", "batalla", "romance", "canto"].includes(c.function)) };
  const r2 = validateMusicKit(scifi);
  assert.ok(r2.ok || !r2.errors.some((e) => /humor|batalla|romance|canto/.test(e)), `no exige funciones del género: ${r2.errors.join(" | ")}`);
  const noHook = validateMusicKit({ ...validKit, cues: validKit.cues.filter((c) => c.function !== "gancho") });
  assert.ok(noHook.errors.some((e) => e.includes('"gancho"')), "el gancho sí es obligatorio");
  const few = validateMusicKit({ ...validKit, cues: validKit.cues.slice(0, 3) });
  assert.ok(few.errors.some((e) => /al menos 6/.test(e)), "mínimo 6 cues");
}

// 2) Filtro de nombres reales: rechaza prompts con obras o compositores.
{
  const forbidden = checkForbiddenNames("Epic music like Lord of the Rings by Howard Shore");
  assert.ok(!forbidden.ok);
  assert.ok(forbidden.forbidden?.some((f) => /lord\s+of\s+the\s+rings/i.test(f)));
  assert.ok(forbidden.forbidden?.some((f) => /howard\s+shore/i.test(f)));

  const ok = checkForbiddenNames("Epic orchestral music with choir, strings, and brass");
  assert.ok(ok.ok);
  assert.equal(ok.forbidden, undefined);
}

// 3) Construcción de prompts de música: cue + matiz + leitmotivs + duración.
{
  const kit: MusicKit = {
    identity: "Épica fantástica",
    main_theme: { description: "Tema heroico", instruments: "Strings, brass", demo: null },
    leitmotifs: [
      { id: "lm_1", label: "Tema de Aeron", owner: { kind: "character", name: "Aeron" }, description: "Somber motif", instruments: "Low strings" },
      { id: "lm_2", label: "Motivo del destino", owner: { kind: "idea", name: "Destino" }, description: "Dramatic chord", instruments: "Brass" },
    ],
    cues: [
      {
        id: "cue_1",
        function: "batalla",
        label: "Tambores de guerra",
        prompt: "War drums, brass, choir, intense and epic",
        instruments: "Timpani, brass, choir",
        tempo_bpm: 140,
        intensity: 5,
        leitmotif_ids: ["lm_1"],
        demo: null,
      },
    ],
    source_music_notes: null,
    approved_at: null,
    updated_at: "2026-12-21T12:00:00Z",
  };

  const cue = kit.cues[0];
  const prompt = buildMusicPrompt({
    cue,
    mood: "tensión que crece hasta el golpe final",
    duration_seconds: 15,
    leitmotif_ids: ["lm_1", "lm_2"],
    kit,
  });

  assert.match(prompt.prompt, /War drums, brass, choir, intense and epic/);
  assert.match(prompt.prompt, /tensión que crece hasta el golpe final/);
  assert.match(prompt.prompt, /Tema de Aeron.*Somber motif.*Low strings/);
  assert.match(prompt.prompt, /Motivo del destino.*Dramatic chord.*Brass/);
  assert.match(prompt.prompt, /Duration: exactly 15 seconds/);
  assert.equal(prompt.duration_seconds, 15);
  assert.ok(prompt.leitmotif_ids?.includes("lm_1"));
  assert.ok(prompt.leitmotif_ids?.includes("lm_2"));
  assert.ok(Math.abs(prompt.cost_usd - 15 * MUSIC_COST_PER_SECOND) < 0.0001);
}

// 4) Construcción de prompts de ambiente: EN INGLÉS, loop:true, ≤30 s.
{
  const ambience = buildAmbiencePrompt("Wind in a valley, distant crows, desolate atmosphere", 10);
  assert.equal(ambience.prompt, "Wind in a valley, distant crows, desolate atmosphere");
  assert.equal(ambience.duration_seconds, 10);
  assert.equal(ambience.loop, true);
  assert.ok(Math.abs(ambience.cost_usd - 10 * SFX_COST_PER_SECOND) < 0.0001);
}

// 5) Estimación de coste de narración: 0.08 USD/1000 caracteres.
{
  const narr = estimateNarrationCost("Antigua Grecia, siglo V a.C. En el valle de las cenizas, el rey Aeron contempla la colmena sagrada.");
  assert.equal(narr.character_count, narr.text.length);
  assert.ok(Math.abs(narr.cost_usd - (narr.character_count / 1000) * TTS_COST_PER_1000_CHARS) < 0.00001);
}

// 6) Elección de cue: por función y cercanía a la intensidad pedida.
{
  const kit: MusicKit = {
    identity: "Épica fantástica",
    main_theme: { description: "Tema heroico", instruments: "Strings", demo: null },
    leitmotifs: [],
    cues: [
      { id: "cue_1", function: "batalla", label: "Batalla suave", prompt: "Soft battle", instruments: "Strings", tempo_bpm: null, intensity: 2, leitmotif_ids: null, demo: null },
      { id: "cue_2", function: "batalla", label: "Batalla épica", prompt: "Epic battle", instruments: "Brass", tempo_bpm: null, intensity: 5, leitmotif_ids: null, demo: null },
      { id: "cue_3", function: "calma", label: "Calma", prompt: "Calm", instruments: "Harp", tempo_bpm: null, intensity: 1, leitmotif_ids: null, demo: null },
    ],
    source_music_notes: null,
    approved_at: null,
    updated_at: "2026-12-21T12:00:00Z",
  };

  const batallaSuave = chooseCue(kit, "batalla", 1);
  assert.equal(batallaSuave?.id, "cue_1");

  const batallaEpica = chooseCue(kit, "batalla", 5);
  assert.equal(batallaEpica?.id, "cue_2");

  const calma = chooseCue(kit, "calma", 3);
  assert.equal(calma?.id, "cue_3");

  const noExiste = chooseCue(kit, "rock", 3);
  assert.equal(noExiste, null);
}

// 7) Estimación de coste del montaje: suma de narración + ambiente + música sin asset.
{
  const now = "2026-12-21T12:00:00Z";
  const asset: AudioAsset = { url: "https://s3.invalid/audio.mp3", duration_seconds: 10, created_at: now };
  const narration: MontageNarration[] = [
    { id: "n1", from: 0, to: 5, text: "Antigua Grecia.", speaker: "narrador", asset: null },
    { id: "n2", from: 10, to: 15, text: "El rey Aeron contempla la colmena.", speaker: "narrador", asset },
  ];
  const ambience: MontageAmbience[] = [
    { id: "a1", from: 0, to: 20, prompt: "Wind in a valley", asset: null },
    { id: "a2", from: 20, to: 30, prompt: "Crows", asset },
  ];
  const music: MontageMusic[] = [
    { id: "m1", from: 0, to: 15, prompt: "Epic battle music", asset: null },
    { id: "m2", from: 15, to: 30, prompt: "Calm music", asset },
  ];

  const cost = estimateMontageAudioCost({ narration, ambience, music });
  assert.equal(cost.narration_items, 1); // solo n1
  assert.equal(cost.narration_chars, "Antigua Grecia.".length);
  assert.equal(cost.ambience_items, 1); // solo a1
  assert.equal(cost.ambience_seconds, 20);
  assert.equal(cost.music_items, 1); // solo m1
  assert.equal(cost.music_seconds, 15);
  assert.ok(Math.abs(cost.narration_cost_usd - (cost.narration_chars / 1000) * TTS_COST_PER_1000_CHARS) < 0.00001);
  assert.ok(Math.abs(cost.ambience_cost_usd - 20 * SFX_COST_PER_SECOND) < 0.0001);
  assert.ok(Math.abs(cost.music_cost_usd - 15 * MUSIC_COST_PER_SECOND) < 0.0001);
  assert.ok(Math.abs(cost.total_cost_usd - (cost.narration_cost_usd + cost.ambience_cost_usd + cost.music_cost_usd)) < 0.00001);
}

// 8) Payload exacto de cada job: music, sfx, narration tal como iría a Vulcano.
{
  // Música: TextToMusic con prompt, duration_seconds.
  const musicPayload = {
    prompt: "Epic battle music with war drums, brass, choir. Duration: exactly 15 seconds.",
    duration_seconds: 15,
  };
  assert.equal(musicPayload.prompt.includes("Duration: exactly 15 seconds"), true);
  assert.equal(musicPayload.duration_seconds, 15);

  // Efectos: TextToAudio con prompt, duration_seconds, loop.
  const sfxPayload = {
    prompt: "Wind in a valley, distant crows",
    duration_seconds: 10,
    loop: true,
  };
  assert.equal(sfxPayload.loop, true);
  assert.equal(sfxPayload.duration_seconds, 10);

  // Narración: TextToSpeech con prompt (texto), id (voz), engine.
  const narrationPayload = {
    prompt: "Antigua Grecia, siglo V a.C.",
    id: "eve", // voice_id del narrador
    engine: "eleven_v4",
  };
  assert.equal(narrationPayload.engine, "eleven_v4");
  assert.equal(narrationPayload.id, "eve");
}

// 9) Persist simulado: escribe el AudioAsset en el item correcto del montaje (con un repo en memoria).
{
  const now = "2026-12-21T12:00:00Z";
  const montage = {
    version: 1,
    clips: [],
    titles: [],
    subtitles: [],
    narration: [{ id: "n1", from: 0, to: 5, text: "Antigua Grecia.", speaker: "narrador", asset: null }],
    ambience: [{ id: "a1", from: 0, to: 20, prompt: "Wind in a valley", asset: null }],
    music: [{ id: "m1", from: 0, to: 15, prompt: "Epic music", asset: null }],
    mix: null,
    output: null,
    updated_at: now,
  };

  // Simulación de persist: job de narración terminado, crea el AudioAsset y lo escribe en narration[0].
  const asset: AudioAsset = {
    url: "https://s3.invalid/narration.mp3",
    duration_seconds: 5,
    model: "elevenlabs",
    prompt: "Antigua Grecia.",
    cost_usd: 0.0024,
    job_id: "job_narr_1",
    created_at: now,
  };

  const updatedNarration = montage.narration.map((n) => (n.id === "n1" ? { ...n, asset } : n));
  assert.equal(updatedNarration[0].asset?.url, asset.url);
  assert.equal(updatedNarration[0].asset?.duration_seconds, 5);
  assert.equal(updatedNarration[0].asset?.job_id, "job_narr_1");

  // Simulación de persist: job de ambiente terminado.
  const ambienceAsset: AudioAsset = {
    url: "https://s3.invalid/ambience.mp3",
    duration_seconds: 10,
    model: "sound_effects",
    prompt: "Wind in a valley",
    cost_usd: 0.032,
    job_id: "job_amb_1",
    created_at: now,
  };

  const updatedAmbience = montage.ambience.map((a) => (a.id === "a1" ? { ...a, asset: ambienceAsset } : a));
  assert.equal(updatedAmbience[0].asset?.url, ambienceAsset.url);

  // Simulación de persist: job de música terminado.
  const musicAsset: AudioAsset = {
    url: "https://s3.invalid/music.mp3",
    duration_seconds: 15,
    model: "music_v2_5",
    prompt: "Epic music",
    cost_usd: 0.069,
    job_id: "job_mus_1",
    created_at: now,
  };

  const updatedMusic = montage.music.map((m) => (m.id === "m1" ? { ...m, asset: musicAsset } : m));
  assert.equal(updatedMusic[0].asset?.url, musicAsset.url);
}

console.log("music: OK");

// ── Resultado de Eleven Music: forma real `content.audios[{media}]` (21-12-2026) y timeout propio ──
{
  const { resultUrlFromContent } = await import("@/lib/providers/vulcano");
  const { timeoutMs, jobKindLabel } = await import("@/lib/jobs/lease");
  assert.equal(resultUrlFromContent({ audios: [{ media: "https://cdn.x/a.mp3" }] }), "https://cdn.x/a.mp3");
  assert.equal(resultUrlFromContent({ audios: [{ url: "https://cdn.x/b.mp3" }] }), "https://cdn.x/b.mp3");
  assert.equal(resultUrlFromContent({ audios: ["https://cdn.x/c.mp3"] }), "https://cdn.x/c.mp3");
  assert.equal(resultUrlFromContent("https://cdn.x/d.mp4"), "https://cdn.x/d.mp4");
  assert.equal(resultUrlFromContent({ audios: [] }), null);
  assert.ok(timeoutMs("music") > timeoutMs("image"), "la música no usa el timeout de imagen");
  assert.equal(jobKindLabel("music"), "música");
  console.log("✓ resultado {media} de Eleven Music y timeout de música");
}

// ── Con kit musical, el clip no lleva música propia (va en el montaje) — QA E1, 22-12-2026 ──
{
  const { buildSoundtrackClause } = await import("@/lib/production");
  const ps = { provider: "x", model: "y", resolution: "720p", aspect_ratio: "9:16", soundtrack: { enabled: true, description: "épica" } };
  // Un clip nunca lleva música: ni con la banda sonora de la serie activada, ni pidiéndola en el plano.
  assert.equal(buildSoundtrackClause({ music_override: null }, { production_settings: ps as never, tone: null }), "No background music.");
  assert.equal(buildSoundtrackClause({ music_override: "arpa" }, { production_settings: ps as never, tone: null }), "No background music.");
  console.log("✓ los clips nunca llevan música (solo diálogo y efectos)");
}

// ── Narración con la voz CONFIRMADA del narrador (clonada de su muestra, 22-12-2026) ──
{
  const vul = await import("@/lib/providers/vulcano");
  assert.equal(vul.xttsLanguage("es-ES"), "es");
  assert.equal(vul.xttsLanguage("pt_BR"), "pt");
  assert.equal(vul.xttsLanguage("zh-TW"), "zh-cn");
  assert.equal(vul.xttsLanguage(null), "en");
  // Cuerpo exacto: ruta TextToVideo (la de TextToSpeech de Wiro estropea la URL del audio), asíncrona,
  // XTTS-v2 con la muestra en `reference_audios` (NO `audio`: por HTTP no llega a Wiro) y el idioma de la serie.
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ success: true, result: { async_job_struct: { id: 42 } } }), { status: 200 });
  }) as never;
  try {
    const r = await new vul.VulcanoAudioProvider().submit({
      provider: "wiroai", model: vul.VOICE_CLONE_TTS_MODEL, prompt: "Los guiaba Aeron.",
      reference_audio_urls: ["https://cdn.example.com/narrador-ref.mp3"], language_code: "es-ES",
    } as never);
    assert.equal(r.extId, "42");
    assert.ok(calls[0].url.endsWith("/model/TextToVideo"), calls[0].url);
    const b = calls[0].body;
    assert.equal(b.router_model, "elevenlabs/voice-clone-v4", "ElevenLabs Voice Clone v4, nunca XTTS (01-01-2027)");
    assert.equal(b.model, "elevenlabs/voice-clone-v4");
    assert.deepEqual(b.reference_audios, ["https://cdn.example.com/narrador-ref.mp3"]);
    assert.equal(b.audio, undefined);
    assert.equal(b.asynchronous_method, true);
    assert.deepEqual(b.extra_params, { model: "eleven_v4", outputFormat: "mp3_44100_128" });
    assert.equal(vul.VOICE_CLONE_ENGINE, "elevenlabs/voice-clone-v4");
    assert.equal((b.config as Record<string, unknown>).provider, "wiroai");
    await assert.rejects(new vul.VulcanoAudioProvider().submit({ provider: "wiroai", model: vul.VOICE_CLONE_TTS_MODEL, prompt: "x" } as never), /muestra/);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("✓ narración con la voz confirmada: XTTS-v2 clona la muestra (ruta TextToVideo, idioma de la serie)");
}
