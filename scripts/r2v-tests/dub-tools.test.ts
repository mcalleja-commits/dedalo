// Doblaje · herramientas del Director y toma de voz contra un repo JSON temporal (sin red, sin LLM, sin
// ffmpeg ni S3: la toma usa dependencias falsas). Cubre: validación del idioma, create_dub (coste a
// confirmar; sin LLM, fallo claro), update_dub_line (editada, toma vieja), generate_dub_voices (coste por
// frase, voces que faltan, solo frases sin toma vigente), finalizeDubTake (acepta, UN reintento con comas,
// falla con lo oído; estado del idioma en series_languages), prepare_dub_sfx (sin notas o sin impacto: aviso),
// get_dub_status, assemble_episode {language} (lista de frases sin toma) y delete_dub.
// Ejecutar: node --no-warnings scripts/r2v-tests/dub-tools.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM; // sin LLM: nada de pago
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-dub-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const dub = await import("@/lib/director/tool-groups/dub");
const { runAssembleEpisode, MONTAGE_TOOLS } = await import("@/lib/director/tool-groups/montage");
const { finalizeDubTake } = await import("@/lib/dub/voice-take");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { Job } from "@/lib/types";

const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca", language: "es-ES" });
await repo.updateSeries(series.id, { music_spec: { approved_at: "2026-12-24", cues: [], leitmotifs: [], main_theme: {} } as never });
const sid = series.id;
const bibo = await repo.createCharacter({ series_id: sid, name: "Bibo", voice: { reference_url: "https://cdn.x/bibo-ref.mp3", sample_url: "https://cdn.x/bibo.mp3" } as never });
const elian = await repo.createCharacter({ series_id: sid, name: "Elian" });
const node = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1 });
const sh1 = await repo.createShot({ series_id: sid, node_id: node.id, order_index: 0, duration_seconds: 5, clip_video_url: "https://cdn.x/c1.mp4", sound: "" } as never);
const sh2 = await repo.createShot({ series_id: sid, node_id: node.id, order_index: 1, duration_seconds: 5, clip_video_url: "https://cdn.x/c2.mp4" } as never);
await repo.updateShot(sh1.id, { audio_stems: { clip_url: "https://cdn.x/c1.mp4", voice_url: "v", speech: [[0.5, 2]], under_voice_events: [{ at: 1.2, level_db: -10 }], built_at: "" } });
const l1 = await repo.createLine({ series_id: sid, node_id: node.id, shot_id: sh1.id, order_index: 0, character_id: bibo.id, speaker: "Bibo", text: "Ni una palabra del guante. A nadie." });
const l2 = await repo.createLine({ series_id: sid, node_id: node.id, shot_id: sh2.id, order_index: 0, character_id: elian.id, speaker: "Elian", text: "Te lo juro." });
await repo.updateNode(node.id, {
  montage: {
    version: 1,
    clips: [
      { shot_id: sh1.id, in: 0, out: 5, speed: 1, src_url: "https://cdn.x/c1.mp4" },
      { shot_id: sh2.id, in: 0, out: 5, speed: 1, src_url: "https://cdn.x/c2.mp4" },
    ],
    titles: [{ id: "t1", from: 0, to: 3, text: "BREVAL", kind: "place_time" }],
    subtitles: [], narration: [], ambience: [], music: [], mix: null, updated_at: "",
  },
});
const ctx = (actor: "user" | "director" = "user", lastUserText?: string): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor, lastUserText });

// Las tools (importar el catálogo entero arrastraría los SDK de los proveedores: el registro en tools.ts
// lo comprueba manifest-tools.test.ts).
const TOOLS_BY_NAME = Object.fromEntries([...dub.DUB_TOOLS, ...MONTAGE_TOOLS].map((t) => [t.name, t]));
for (const n of ["create_dub", "update_dub_line", "generate_dub_voices", "prepare_dub_sfx", "get_dub_status", "delete_dub"]) {
  assert.ok(TOOLS_BY_NAME[n]?.runStructured, `${n} registrada con runStructured`);
}
assert.ok(JSON.stringify(TOOLS_BY_NAME.assemble_episode.jsonSchema).includes('"language"'), "assemble_episode acepta language");
console.log("✓ tools registradas (y assemble_episode con language)");

// Idioma.
{
  assert.deepEqual(dub.validateDubLanguage("fr-fr", "es-ES"), { lang: "fr-FR" });
  assert.match((dub.validateDubLanguage("es-MX", "es-ES") as { error: string }).error, /idioma de la serie/);
  assert.match((dub.validateDubLanguage("sv-SE", "es-ES") as { error: string }).error, /La voz clonada no habla/);
  assert.match((dub.validateDubLanguage("xx yy", "es-ES") as { error: string }).error, /no es un código/);
  assert.match((dub.validateDubLanguage("fr-CA", "es-ES", [{ lang: "fr-FR" }]) as { error: string }).error, /Ya hay un doblaje/);
  console.log("✓ idioma: válido, de XTTS, distinto del de la serie y sin duplicar");
}

// create_dub: coste a confirmar; sin LLM, falla con un mensaje claro y deja el doblaje en «failed».
{
  const r = await dub.runCreateDub({ language: "fr-FR" }, ctx());
  assert.equal(r.status, "needs_confirmation");
  assert.ok((r.cost_usd ?? 0) > 0 && (r.cost_usd ?? 1) < 0.1, `céntimos: ${r.cost_usd}`);
  assert.match(r.message, /\| E1 \| 2 \| 1 \|/);
  const blocked = await dub.runCreateDub({ language: "fr-FR", user_confirmed_cost: true }, ctx("director", "¿y eso qué es?"));
  assert.equal(blocked.status, "blocked", "el Director necesita la confirmación en este turno");
  const ko = await dub.runCreateDub({ language: "fr-FR", user_confirmed_cost: true }, ctx());
  assert.equal(ko.status, "error");
  assert.match(ko.message, /no hay LLM/);
  assert.equal((await repo.listSeriesLanguages(sid)).find((l) => l.role === "dub")?.status, "failed");
  console.log("✓ create_dub: coste por episodio, confirmación del Director, sin LLM falla claro");
}

// update_dub_line: el texto revisado (aquí, a mano) queda «edited».
{
  const r = await dub.runUpdateDubLine({ line_id: l1.id, language: "fr", text: "Pas un mot sur le gant. À personne." }, ctx());
  assert.equal(r.status, "ok");
  const t = (await repo.listLines(sid)).find((l) => l.id === l1.id)!.translations!["fr-FR"];
  assert.equal(t.edited, true);
  assert.equal(t.source_text, l1.text);
  assert.equal(t.status, "text");
  assert.equal((await dub.runUpdateDubLine({ line_id: l1.id, language: "de-DE", text: "x" }, ctx())).code, "no_dub");
  console.log("✓ update_dub_line: editada, con la frase original, y error si no hay doblaje");
}

// generate_dub_voices: Elian no tiene voz → error con la lista.
{
  await dub.runUpdateDubLine({ line_id: l2.id, language: "fr-FR", text: "Je te le jure." }, ctx());
  const r = await dub.runGenerateDubVoices({ language: "fr-FR" }, ctx());
  assert.equal(r.status, "error");
  assert.equal(r.code, "missing_voices");
  assert.match(r.message, /E1 · plano 2 · Elian: «Je te le jure\.» → Elian no tiene voz confirmada/);
  assert.match(r.message, /NO se crean en ElevenLabs/);
  await repo.updateCharacter(elian.id, { voice: { sample_url: "https://cdn.x/elian.mp3" } as never });
  const d = await dub.runGenerateDubVoices({ language: "fr-FR", dry_run: true }, ctx());
  assert.equal(d.status, "needs_confirmation");
  assert.equal(d.cost_usd, 0.01, "2 frases × 0,005 $");
  assert.match(d.message, /\| E1 \| 2 \| ~\$0\.010 \|/);
  assert.equal((await repo.listJobs(sid)).length, 0, "dry run: ningún job");
  console.log("✓ generate_dub_voices: voces que faltan, coste por frase, dry run sin jobs");
}

// finalizeDubTake: primer intento que se queda a medias → UN reintento con comas; el reintento repite la
// frase → failed con lo oído. Otra frase: aceptada.
{
  const fake = (heard: string, kicks: string[]) => ({
    download: async () => {},
    clean: async () => {},
    duration: async () => 2.1,
    upload: async (_s: string, f: string) => `https://s3.x/${f}`,
    transcribe: async () => heard,
    kick: () => void kicks.push("kick"),
  });
  const mkJob = async (lineId: string, text: string, attempt = 1) =>
    repo.createJob({
      series_id: sid, node_id: node.id, kind: "narration", provider: "wiroai", model: "voice_clone_tts", status: "persisting", cost_usd: 0.003,
      label: "Doblaje fr-FR · E1 · Bibo",
      target: { entity: "line_dub", id: lineId, slot: "fr-FR" },
      payload: { prompt: text, reference_audio_urls: ["https://cdn.x/bibo-ref.mp3"], language_code: "fr-FR", dub_text: text, attempt, prev_cost_usd: 0 },
    });
  const kicks: string[] = [];
  const j1 = await mkJob(l1.id, "Pas un mot sur le gant. À personne.");
  const r1 = await finalizeDubTake(repo, j1, "https://cdn.x/raw.mp3", fake("Pas un mot.", kicks));
  assert.equal(r1.outcome, "retry");
  const retry = (await repo.getJob(r1.retry_job_id!)) as Job;
  assert.equal((retry.payload as { prompt: string }).prompt, "Pas un mot sur le gant, à personne.", "reintento con comas");
  assert.equal((retry.payload as { dub_text: string }).dub_text, "Pas un mot sur le gant. À personne.", "se compara con el texto revisado");
  assert.equal((retry.payload as { attempt: number }).attempt, 2);
  assert.deepEqual(retry.target, j1.target);
  assert.equal(kicks.length, 1);
  let t = (await repo.listLines(sid)).find((l) => l.id === l1.id)!.translations!["fr-FR"];
  assert.equal(t.status, "voicing");
  assert.deepEqual(t.qa, { heard: "Pas un mot.", ok: false, attempts: 1 });
  await repo.updateJob(j1.id, { status: "done" });

  const r2 = await finalizeDubTake(repo, retry, "https://cdn.x/raw2.mp3", fake("Pas un mot sur le gant, pas un mot sur le gant, à personne.", kicks));
  assert.equal(r2.outcome, "failed");
  t = (await repo.listLines(sid)).find((l) => l.id === l1.id)!.translations!["fr-FR"];
  assert.equal(t.status, "failed");
  assert.equal(t.qa?.attempts, 2);
  assert.equal(t.audio_url ?? null, null, "la toma fallida no se asigna");
  assert.ok((t.cost_usd ?? 0) >= 0.006, "coste de los dos intentos");
  await repo.updateJob(retry.id, { status: "done" });
  assert.equal((await repo.listSeriesLanguages(sid)).find((l) => l.role === "dub")!.status, "failed");

  const j3 = await mkJob(l2.id, "Je te le jure.");
  const r3 = await finalizeDubTake(repo, j3, "https://cdn.x/raw3.mp3", fake("Je te le jure.", kicks));
  assert.equal(r3.outcome, "voiced");
  const t2 = (await repo.listLines(sid)).find((l) => l.id === l2.id)!.translations!["fr-FR"];
  assert.equal(t2.audio_url, `https://s3.x/dub-fr-FR-${l2.id}-${j3.id}.mp3`);
  assert.equal(t2.voiced_text, "Je te le jure.");
  assert.equal(t2.duration, 2.1);
  assert.deepEqual(t2.qa, { heard: "Je te le jure.", ok: true, attempts: 1 });
  await repo.updateJob(j3.id, { status: "done" });

  // Sin transcripción disponible: se acepta sin comprobar (qa null).
  await dub.runUpdateDubLine({ line_id: l1.id, language: "fr-FR", text: "Pas un mot sur le gant, à personne." }, ctx());
  const j4 = await mkJob(l1.id, "Pas un mot sur le gant, à personne.");
  const noStt = { ...fake("", kicks), transcribe: async () => { throw new Error("Vulcano no configurado"); } };
  assert.equal((await finalizeDubTake(repo, j4, "https://cdn.x/raw4.mp3", noStt)).outcome, "voiced");
  assert.equal((await repo.listLines(sid)).find((l) => l.id === l1.id)!.translations!["fr-FR"].qa, null);
  await repo.updateJob(j4.id, { status: "done" });
  assert.equal((await repo.listSeriesLanguages(sid)).find((l) => l.role === "dub")!.status, "voiced", "todas con toma: voiced");
  console.log("✓ finalizeDubTake: reintento con comas, fallo con lo oído, aceptada, sin STT; idioma al día");
}

// Al cambiar el texto, la toma queda vieja; generate_dub_voices solo vuelve a encargar esa.
{
  const r = await dub.runUpdateDubLine({ line_id: l2.id, language: "fr-FR", text: "Je te le jure, Bibo." }, ctx());
  assert.equal((r.data as { stale_take: boolean }).stale_take, true);
  const d = await dub.runGenerateDubVoices({ language: "fr-FR", dry_run: true }, ctx());
  assert.equal(d.cost_usd, 0.005, "solo la frase con la toma vieja");
  assert.match(d.message, /1 a rehacer/);
  console.log("✓ toma vieja al cambiar el texto: solo se rehace esa");
}

// assemble_episode {language}: con una frase sin toma vigente, bloquea con la lista.
{
  const a = await runAssembleEpisode({ node_id: node.id, language: "fr-FR" }, ctx());
  assert.equal(a.status, "blocked");
  assert.equal(a.code, "dub_lines_missing");
  assert.match(a.message, /1 de 2 frase\(s\) de E1 no tienen su toma vigente en fr-FR/);
  assert.match(a.message, /plano #2 · Elian: «Je te le jure, Bibo\.» \(toma vieja\)/);
  const none = await runAssembleEpisode({ node_id: node.id, language: "it-IT" }, ctx());
  assert.equal(none.code, "no_dub");
  console.log("✓ assemble_episode {language}: lista de frases sin toma y error sin doblaje");
}

// prepare_dub_sfx: el plano 1 tiene un golpe bajo la voz pero no describe su sonido → aviso, nada creado.
{
  const r = await dub.runPrepareDubSfx({ node_id: node.id, language: "fr-FR" }, ctx());
  assert.equal(r.status, "ok");
  assert.equal((r.data as { created: number }).created, 0);
  assert.match(r.warnings!.join(" "), /Plano 1: 1 golpe\(s\) bajo la voz, pero el plano no describe su sonido/);
  await repo.updateShot(sh1.id, { sound: "Zumbido del guante al brillar" });
  const r2 = await dub.runPrepareDubSfx({ node_id: node.id, language: "fr-FR" }, ctx());
  assert.match(r2.warnings!.join(" "), /no describen un impacto/, "sin LLM no hay impacto: aviso");
  assert.equal((await repo.getNode(node.id))!.montage!.ambience.filter((a) => a.dub_only).length, 0);
  assert.deepEqual(
    dub.dubSfxCandidates({ clips: [{ shot_id: "a", in: 0, out: 4 }, { shot_id: "b", in: 1, out: 5, speed: 0.8 }] }, [
      { id: "b", order_index: 1, clip_video_url: "u", sound: "Martillazo", audio_stems: { clip_url: "u", voice_url: "", speech: [], under_voice_events: [{ at: 2.5, level_db: 0 }, { at: 1.004, level_db: 0 }], built_at: "" } },
      { id: "a", order_index: 0, clip_video_url: "new", sound: "x", audio_stems: { clip_url: "old", voice_url: "", speech: [], under_voice_events: [{ at: 1, level_db: 0 }], built_at: "" } },
    ]),
    [{ shot_id: "b", order_index: 1, hits: [1, 2.5], notes: "Martillazo", from: 4, to: 9 }],
    "solo stems del clip actual; tramo del plano con su velocidad",
  );
  console.log("✓ prepare_dub_sfx: avisos sin notas o sin impacto; candidatos solo del clip actual");
}

// get_dub_status y delete_dub.
{
  const s = await dub.runGetDubStatus({}, ctx());
  assert.equal(s.status, "ok");
  const d = (s.data as { dubs: { lang: string; episodes: { code: string; lines: number; voiced: number; stale: number; titles: number; titles_translated: number }[] }[] }).dubs[0];
  assert.equal(d.lang, "fr-FR");
  assert.deepEqual([d.episodes[0].code, d.episodes[0].lines, d.episodes[0].voiced, d.episodes[0].stale, d.episodes[0].titles_translated], ["E1", 2, 1, 1, 0]);
  assert.match(s.message, /\| E1 \| 2\/2 \(2 editadas\) \| 1\/2 · 1 viejas \| 0 \| 0\/1 \| no \|/);

  const ask = await dub.runDeleteDub({ language: "fr-FR" }, ctx());
  assert.equal(ask.status, "needs_confirmation");
  const del = await dub.runDeleteDub({ language: "fr-FR", user_confirmed: true }, ctx());
  assert.equal(del.status, "ok");
  assert.equal((await repo.listSeriesLanguages(sid)).filter((l) => l.role === "dub").length, 0);
  assert.ok((await repo.listSeriesLanguages(sid)).some((l) => l.role === "original" && l.lang === "es-ES"), "el original queda como idioma de la serie");
  assert.ok((await repo.listLines(sid)).every((l) => !l.translations?.["fr-FR"]));
  console.log("✓ get_dub_status por episodio y delete_dub con confirmación");
}

console.log("dub-tools: OK");
process.exit(0);
