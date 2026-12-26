// Multidioma · idiomas de la serie y textos de cara al espectador (24-12-2026): repo JSON (series_languages,
// translations), recogida/estado/plan/parseo de la ficha, prompt de la portada, update_dub_text,
// set_language_published, generate_dub_cover (coste, reutilizar la original), el resultado del job de la
// portada del idioma y localizeSeries (lo que ve el portal, con lo que falta). Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/i18n-meta.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
process.env.DEDALO_VULCANO_URL = "https://vulcano.invalid/api";

const dir = mkdtempSync(path.join(tmpdir(), "dedalo-i18n-"));
mkdirSync(path.join(dir, ".data"));
writeFileSync(path.join(dir, ".data", "db.json"), "{}");
process.chdir(dir);

const { JsonRepo } = await import("@/lib/repo/json");
const M = await import("@/lib/dub/translate-meta");
const L = await import("@/lib/director/tool-groups/localization");
const { setSeriesDub } = await import("@/lib/dub/store");
const { localizeSeries } = await import("@/lib/i18n/localize");
const { seriesLanguages, coverIsStale } = await import("@/lib/i18n/languages");
const { applyJobResult } = await import("@/lib/jobs/targets");
import type { ToolContext } from "@/lib/director/tool-groups/shared";
import type { Job } from "@/lib/types";

const repo = new JsonRepo();
const series = await repo.createSeries({ title: "El arca de los creadores", language: "es-ES", logline: "Una nave guarda la memoria del mundo.", genre: "Ciencia ficción" });
const sid = series.id;
await repo.updateSeries(sid, { cover_url: "https://cdn.x/cover-es.png" });
const season = await repo.createSeason({ series_id: sid, number: 1, title: "El despertar" });
const e1 = await repo.createNode({ series_id: sid, code: "E1", episode_number: 1, title: "La anomalía", summary: "MATER despierta.", season_id: season.id });
const e2 = await repo.createNode({ series_id: sid, code: "E2", episode_number: 2, title: "El guante" });
const ch = await repo.createChoice({ series_id: sid, from_node_id: e1.id, to_node_id: e2.id, label: "Seguir a Bibo" });
const l1 = await repo.createLine({ series_id: sid, node_id: e1.id, order_index: 0, speaker: "Bibo", text: "¡Baila!" });
const l2 = await repo.createLine({ series_id: sid, node_id: e1.id, order_index: 1, speaker: "Elian", text: "Ni una palabra." });
await repo.updateLine(l1.id, { translations: { "fr-FR": { text: "Danse !", status: "text" } } });
// Montaje final del original (vídeo limpio) con sus subtítulos medidos en la voz.
await repo.updateNode(e1.id, {
  montage: {
    version: 1, clips: [], titles: [], narration: [], ambience: [], music: [], updated_at: "",
    mix: { ducking: true, loudness_lufs: -14, burn_subtitles: false },
    subtitles: [
      { id: "s1", line_id: l1.id, from: 0.1, to: 2.4, text: "¡Baila!", speaker: "Bibo" },
      { id: "s2", line_id: l2.id, from: 2.5, to: 5.0, text: "Ni una palabra.", speaker: "Elian" },
    ],
    output: { url: "https://cdn.x/e1-es.mp4", duration_seconds: 60, mode: "final", built_at: "" },
  } as never,
});
const ctx = (actor: "user" | "director" = "user", lastUserText?: string): ToolContext => ({ repo, state: { seriesId: sid }, emit: () => {}, actor, lastUserText });

// ── Idiomas: el original se completa aunque no tenga fila; crear un doblaje deja la fila del original ──
{
  assert.deepEqual(seriesLanguages((await repo.getSeries(sid))!, []).map((l) => [l.lang, l.role]), [["es-ES", "original"]]);
  await setSeriesDub(repo, sid, "fr-FR", { status: "text" });
  const rows = await repo.listSeriesLanguages(sid);
  assert.deepEqual(rows.map((r) => [r.lang, r.role]), [["es-ES", "original"], ["fr-FR", "dub"]], "original primero");
  assert.equal((await repo.listLanguageVersions("fr-FR")).length, 1, "el portal encuentra la serie en francés");
  console.log("✓ idiomas de la serie: original + doblajes, consultables por idioma");
}

// ── Ficha: recogida, plan (falta / vieja / editada) y parseo ──
{
  const sources = M.collectMetaSources((await repo.getSeries(sid))!, await repo.listSeasons(sid), await repo.listNodes(sid), await repo.listChoices(sid));
  const refs = sources.map((s) => `${s.entity}:${s.field}`);
  assert.deepEqual(refs, ["series:title", "series:logline", "series:genre", "season:title", "episode:title", "episode:summary", "choice:label", "episode:title"]);
  await repo.upsertTranslation({ series_id: sid, lang: "fr-FR", entity: "series", entity_id: sid, field: "title", text: "L'Arche des créateurs", source_text: "El arca de los creadores", edited: false });
  await repo.upsertTranslation({ series_id: sid, lang: "fr-FR", entity: "series", entity_id: sid, field: "logline", text: "Vieux", source_text: "Texto anterior", edited: false });
  await repo.upsertTranslation({ series_id: sid, lang: "fr-FR", entity: "series", entity_id: sid, field: "genre", text: "SF", source_text: "Otro", edited: true });
  const plan = M.planMeta(sources, await repo.listTranslations(sid, "fr-FR"));
  assert.deepEqual(plan.todo.map((s) => `${s.entity}:${s.field}`), ["series:logline", "season:title", "episode:title", "episode:summary", "choice:label", "episode:title"], "falta o vieja; la vigente y la editada no");
  assert.equal(M.planMeta(sources, await repo.listTranslations(sid, "fr-FR"), true).todo.some((s) => s.field === "genre"), false, "retranslate nunca toca la editada");
  const prompt = M.buildMetaPrompt({ series_title: "El arca", source_lang: "es-ES", target_lang: "fr-FR", names: ["Bibo"], todo: plan.todo, context: plan.context });
  assert.match(prompt.user, /\[CONTEXT\].*\n.*L'Arche des créateurs/);
  const parsed = M.parseMetaResponse(`Aquí va: {"items": {"${plan.todo[0].key}": "« Un vaisseau garde la mémoire du monde. »"}}`, plan.todo);
  assert.equal(parsed.items.get(plan.todo[0].key), "Un vaisseau garde la mémoire du monde.");
  assert.equal(parsed.missing.length, plan.todo.length - 1);
  assert.equal((await M.translateSeriesMeta(repo, sid, "fr-FR")).error?.includes("modo demo"), true, "sin LLM: error claro, sin gastar");
  console.log("✓ ficha: falta/vieja/editada, contexto en el prompt, parseo tolerante");
}

// ── update_dub_text: editada; vaciar quita SOLO ese campo ──
{
  const r = await L.runUpdateDubText({ language: "fr", entity: "episode", entity_id: e1.id, field: "title", text: "L'Anomalie" }, ctx());
  assert.equal(r.status, "ok");
  await L.runUpdateDubText({ language: "fr", entity: "episode", entity_id: e1.id, field: "summary", text: "MATER se réveille." }, ctx());
  await L.runUpdateDubText({ language: "fr", entity: "choice", entity_id: ch.id, field: "label", text: "Suivre Bibo" }, ctx());
  const t = (await repo.listTranslations(sid, "fr-FR")).find((x) => x.entity === "episode" && x.field === "title");
  assert.equal(t?.edited, true);
  assert.equal(t?.source_text, "La anomalía");
  await L.runUpdateDubText({ language: "fr", entity: "episode", entity_id: e1.id, field: "title", text: "" }, ctx());
  const left = (await repo.listTranslations(sid, "fr-FR")).filter((x) => x.entity === "episode" && x.entity_id === e1.id).map((x) => x.field);
  assert.deepEqual(left, ["summary"], "vaciar el título no borra el resumen");
  assert.equal((await L.runUpdateDubText({ language: "fr", entity: "season", entity_id: season.id, field: "summary", text: "x" }, ctx())).code, "invalid_field");
  assert.equal((await L.runUpdateDubText({ language: "de", entity: "series", field: "title", text: "x" }, ctx())).code, "no_dub");
  console.log("✓ update_dub_text: editada, vaciar quita solo ese campo, campos y doblaje validados");
}

// ── Portada del idioma: coste a confirmar, job con target del idioma, resultado en su fila ──
{
  const p = L.buildCoverLocalizePrompt("El arca de los creadores", "L'Arche des créateurs", "French");
  assert.match(p, /Replace ONLY its title lettering "El arca de los creadores" with the exact French title "L'Arche des créateurs"/);
  const ask = await L.runGenerateDubCover({ language: "fr-FR" }, ctx());
  assert.equal(ask.status, "needs_confirmation");
  assert.ok((ask.cost_usd ?? 0) > 0.1);
  const dir2 = await L.runGenerateDubCover({ language: "fr-FR", user_confirmed_cost: true }, ctx("director", "hola"));
  assert.equal(dir2.status, "blocked", "el Director sin confirmación del usuario no gasta");
  const ok = await L.runGenerateDubCover({ language: "fr-FR", user_confirmed_cost: true }, ctx());
  assert.equal(ok.status, "ok");
  const job = (await repo.listJobs(sid)).find((j) => j.target?.entity === "cover")!;
  assert.deepEqual([job.target?.slot, (job.payload as { reference_image_urls: string[] }).reference_image_urls], ["fr-FR", ["https://cdn.x/cover-es.png"]]);
  assert.equal((await L.runGenerateDubCover({ language: "fr-FR", user_confirmed_cost: true }, ctx())).code, "cover_in_progress");
  await applyJobResult(repo, { ...job, cost_real_usd: 0.17 } as Job, "https://cdn.x/cover-fr.png");
  const fr = (await repo.listSeriesLanguages(sid)).find((l) => l.lang === "fr-FR")!;
  assert.deepEqual([fr.cover_url, fr.cover_source_url, fr.cover_title_text], ["https://cdn.x/cover-fr.png", "https://cdn.x/cover-es.png", "L'Arche des créateurs"]);
  assert.equal((await repo.getSeries(sid))!.cover_url, "https://cdn.x/cover-es.png", "la portada original no se toca");
  assert.equal(coverIsStale(fr, "https://cdn.x/cover-es-v2.png"), true, "si cambia la original, la del idioma está vieja");
  // Mismo título en ese idioma (nombre propio): la original tal cual, sin coste.
  await setSeriesDub(repo, sid, "en-US", { status: "text" });
  await repo.upsertTranslation({ series_id: sid, lang: "en-US", entity: "series", entity_id: sid, field: "title", text: "El arca de los creadores", source_text: "El arca de los creadores", edited: false });
  const same = await L.runGenerateDubCover({ language: "en-US" }, ctx());
  assert.equal((same.data as { reused?: boolean }).reused, true);
  assert.equal((await repo.listSeriesLanguages(sid)).find((l) => l.lang === "en-US")!.cover_url, "https://cdn.x/cover-es.png");
  console.log("✓ portada del idioma: confirmación, job con su idioma, resultado en su fila, reutiliza si el título es igual");
}

// ── Publicar y lo que ve el portal ──
{
  const pub = await L.runSetLanguagePublished({ language: "fr-FR", published: true }, ctx());
  assert.equal(pub.status, "ok");
  await L.runSetLanguagePublished({ language: "es", published: true }, ctx());
  const graph = (await repo.getGraph(sid))!;
  const loc = localizeSeries(graph, "fr-FR")!;
  assert.equal(loc.title, "L'Arche des créateurs");
  assert.equal(loc.cover_url, "https://cdn.x/cover-fr.png");
  assert.equal(loc.published, true);
  const ep1 = loc.episodes.find((e) => e.code === "E1")!;
  assert.equal(ep1.title, "La anomalía", "sin traducción: el original…");
  assert.ok(loc.missing.includes("episode:E1:title"), "…y apuntado en missing");
  assert.equal(ep1.summary, "MATER se réveille.");
  assert.equal(ep1.choices[0].label, "Suivre Bibo");
  assert.deepEqual([ep1.video_url, ep1.video_lang], ["https://cdn.x/e1-es.mp4", "es-ES"], "sin vídeo doblado: el original, marcado como tal");
  assert.ok(loc.missing.includes("video:E1"));
  assert.ok(loc.warnings.some((w) => /series:logline/.test(w)), "traducción vieja avisada");
  assert.equal(localizeSeries(graph, "fr-FR", { fallbackVideo: false })!.episodes[0].video_url, null);
  // Original con subtítulos en francés: tiempos del original, texto francés por frase; lo no traducido, en el original.
  assert.deepEqual(ep1.subtitles.map((c) => [c.from, c.text]), [[0.1, "Danse !"], [2.5, "Ni una palabra."]]);
  assert.ok(loc.missing.includes("subtitles:E1"), "falta una frase en francés");
  assert.deepEqual(ep1.subtitle_tracks.map((t) => t.lang), ["es-ES"], "la pista francesa no se ofrece hasta que estén todas");
  assert.match(ep1.subtitle_tracks[0].url, /episodes\/.+\/subtitles\?video=es-ES&lang=es-ES/);
  assert.equal(ep1.subtitles_burned, false);
  assert.equal(localizeSeries(graph, "de-DE"), null, "idioma que la serie no tiene");
  const es = localizeSeries(graph, "es-ES")!;
  assert.deepEqual([es.role, es.title, es.missing.length, es.published], ["original", "El arca de los creadores", 0, true]);
  assert.deepEqual(es.languages.map((l) => l.lang), ["es-ES", "fr-FR", "en-US"]);
  console.log("✓ portal: ficha y portada del idioma, lo que falta sale en el original y se apunta");
}

console.log("i18n-meta: OK");
