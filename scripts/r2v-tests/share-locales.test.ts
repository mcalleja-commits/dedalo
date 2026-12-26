// Enlace para compartir por idioma (25-12-2026): una página por locale con su título, portada, vídeo y
// subtítulos en ese idioma (el original subtitulado si falta el doblaje), la raíz que redirige por el idioma
// del navegador, el selector de idioma, nada pintado sobre un vídeo con los subtítulos quemados, el escape de
// «</script>» y el resumen de lo que falta para el Director. Puro: sin red, sin S3, sin repo.
// Ejecutar: node --no-warnings scripts/r2v-tests/share-locales.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { buildShareHtml, buildShareSite, shareLanguages } = await import("@/lib/share/export-html");
const { shareUi, textDir } = await import("@/lib/share/ui-strings");
const { describeShareResult } = await import("@/lib/director/tool-groups/share");
const F = await import("./_fixtures");
import type { Choice, EpisodeMontage, MontageSubtitle, SeriesGraph, SeriesLanguage, StoryNode, Translation } from "@/lib/types";

const T0 = "2026-01-01T00:00:00Z";
const series = { ...F.series, title: "El arca", logline: "Una nave guarda la memoria del mundo.", cover_url: "https://cdn.x/cover-es.png" };
const sub = (id: string, from: number, to: number, line_id: string, text: string): MontageSubtitle => ({ id, from, to, line_id, text });
const montage = (url: string, subtitles: MontageSubtitle[], extra: Partial<EpisodeMontage> = {}): EpisodeMontage => ({
  version: 1,
  clips: [],
  titles: [],
  subtitles,
  narration: [],
  ambience: [],
  music: [],
  mix: { burn_subtitles: false },
  output: { url, duration_seconds: 10, mode: "final", built_at: T0 },
  updated_at: T0,
  ...extra,
});
const node = (id: string, code: string, extra: Partial<StoryNode> = {}): StoryNode => ({ ...F.node, id, code, is_start: false, ...extra });
const choice = (id: string, from: string, to: string, label: string, order_index: number): Choice => ({ id, series_id: series.id, from_node_id: from, to_node_id: to, label, order_index, created_at: T0 });
const lang = (l: string, role: "original" | "dub", extra: Partial<SeriesLanguage> = {}): SeriesLanguage => ({ id: `lang_${l}`, series_id: series.id, lang: l, role, published: true, created_at: role === "original" ? T0 : `2026-01-0${l === "fr-FR" ? 2 : 3}T00:00:00Z`, ...extra });
const tr = (entity: Translation["entity"], entity_id: string, field: Translation["field"], text: string, l = "fr-FR"): Translation => ({ id: `t_${entity_id}_${field}_${l}`, series_id: series.id, lang: l, entity, entity_id, field, text, updated_at: T0 });

// E1 (inicio, montado y doblado al francés) → decisión → E2 (montado solo en el original) o E3 (sin montaje: clips sueltos).
// E2 → E4: montaje antiguo con los subtítulos quemados. El diálogo de E1 lleva «</script>» a propósito.
const e1 = node("n1", "E1", {
  is_start: true,
  title: "La anomalía",
  decision_prompt: "¿Qué hace Bibo?",
  montage: montage("https://cdn.x/e1-es.mp4", [sub("s1", 0.5, 2.25, "l1", "¿Quién eres? </script><b>x</b>")], {
    outputs: { "fr-FR": { url: "https://cdn.x/e1-fr.mp4", duration_seconds: 10, mode: "final", built_at: T0, subtitles: [sub("s1f", 0.4, 2, "l1", "Qui es-tu ? </script>")] } },
  }),
});
const e2 = node("n2", "E2", { title: "El guante", montage: montage("https://cdn.x/e2-es.mp4", [sub("s2", 1, 3, "l2", "Te sigo.")]) });
const e3 = node("n3", "E3", { title: "La huida", is_ending: true, ending_label: "Final de la huida" });
const e4 = node("n4", "E4", { title: "El eco", is_ending: true, montage: montage("https://cdn.x/e4-es.mp4", [sub("s4", 0, 1, "l4", "Eco.")], { mix: { burn_subtitles: true } }) });
const graph: SeriesGraph = F.makeGraph({
  series,
  nodes: [e1, e2, e3, e4],
  choices: [choice("c1", "n1", "n2", "Seguir a Bibo", 0), choice("c2", "n1", "n3", "Huir", 1), choice("c3", "n2", "n4", "Seguir", 0)],
  shots: [
    F.makeShot({ id: "sh1", node_id: "n1", start_frame_url: "https://cdn.x/f1.png" }),
    F.makeShot({ id: "sh3a", node_id: "n3", order_index: 0, clip_video_url: "https://cdn.x/e3-a.mp4", start_frame_url: "https://cdn.x/f3.png" }),
    F.makeShot({ id: "sh3b", node_id: "n3", order_index: 1, clip_video_url: "https://cdn.x/e3-b.mp4" }),
  ],
  lines: [
    F.makeLine({ id: "l1", node_id: "n1", text: "¿Quién eres? </script><b>x</b>", translations: { "fr-FR": { text: "Qui es-tu ? </script>", status: "voiced" } } }),
    F.makeLine({ id: "l2", node_id: "n2", text: "Te sigo.", translations: { "fr-FR": { text: "Je te suis.", status: "text" } } }),
    F.makeLine({ id: "l4", node_id: "n4", text: "Eco." }),
  ],
  languages: [lang("es-ES", "original"), lang("fr-FR", "dub", { cover_url: "https://cdn.x/cover-fr.png", cover_source_url: series.cover_url }), lang("en-US", "dub")],
  translations: [
    tr("series", series.id, "title", "L'Arche"),
    tr("series", series.id, "logline", "Un vaisseau garde la mémoire du monde."),
    tr("episode", "n1", "decision_prompt", "Que fait Bibo ?"),
    tr("choice", "c1", "label", "Suivre Bibo"),
    tr("choice", "c2", "label", "Fuir"),
    tr("choice", "c3", "label", "Continuer"),
    tr("episode", "n3", "ending_label", "La fuite"),
  ],
});

/** El payload `DATA` incrustado en la página (el JSON con `<` escapado se parsea tal cual). */
function payloadOf(html: string) {
  const m = html.match(/const DATA = (\{.*\});\n/);
  assert.ok(m, "la página lleva el payload");
  return JSON.parse(m![1]);
}

const site = buildShareSite(graph);

// ── Un HTML por idioma, el original primero, con su locale ──
{
  assert.deepEqual(site.pages.map((p) => [p.lang, p.locale]), [["es-ES", "es"], ["fr-FR", "fr"], ["en-US", "en"]]);
  assert.deepEqual(shareLanguages(graph).map((l) => l.name), ["Español", "Français", "English"], "nombre de cada lengua en ella misma");
  console.log("✓ una página por idioma (es, fr, en), el original primero");
}

// ── Cada idioma: su título, portada, vídeo y cues; opciones y textos traducidos ──
{
  const [es, fr] = site.pages;
  const d = payloadOf(fr.html);
  assert.match(fr.html, /<html lang="fr-FR" dir="ltr">/);
  assert.match(fr.html, /<title>L'Arche<\/title>/);
  assert.match(fr.html, /<meta property="og:title" content="L'Arche">/);
  assert.match(fr.html, /<meta property="og:description" content="Un vaisseau garde la mémoire du monde.">/);
  assert.match(fr.html, /<meta property="og:image" content="https:\/\/cdn.x\/cover-fr.png">/);
  assert.match(fr.html, /<meta property="og:video" content="https:\/\/cdn.x\/e1-fr.mp4">/);
  assert.equal(fr.cover, "https://cdn.x/cover-fr.png");
  assert.equal(d.nodes.n1.shots[0].v, "https://cdn.x/e1-fr.mp4", "E1 en francés: el doblaje montado");
  assert.deepEqual(d.nodes.n1.shots[0].s, [[0.4, 2, "Qui es-tu ? </script>"]], "con los tiempos del doblaje");
  assert.equal(d.nodes.n1.decision_prompt, "Que fait Bibo ?");
  assert.deepEqual(d.nodes.n1.choices.map((c: { label: string }) => c.label), ["Suivre Bibo", "Fuir"], "opciones traducidas y en orden");
  assert.equal(d.nodes.n3.ending_label, "La fuite");
  // Textos de la interfaz en francés.
  assert.ok(fr.html.includes(`▶ ${shareUi("fr-FR").start}`) && fr.html.includes(shareUi("fr-FR").tagline) && fr.html.includes(shareUi("fr-FR").replay));
  assert.ok(fr.html.includes(`aria-label="${shareUi("fr-FR").subtitles}"`), "aria-labels traducidos");
  assert.equal(d.ui.end, "Fin");

  const de = payloadOf(es.html);
  assert.match(es.html, /<html lang="es-ES"/);
  assert.match(es.html, /<title>El arca<\/title>/);
  assert.equal(es.cover, "https://cdn.x/cover-es.png");
  assert.equal(de.nodes.n1.shots[0].v, "https://cdn.x/e1-es.mp4");
  assert.deepEqual(de.nodes.n1.shots[0].s, [[0.5, 2.25, "¿Quién eres? </script><b>x</b>"]], "el original con sus subtítulos");
  assert.ok(es.html.includes("▶ Empezar") && es.html.includes("Hecho con Dedalo"));
  assert.equal(es.gaps, null, "al original no le falta nada");
  console.log("✓ cada idioma lleva su título, portada, vídeo, cues, opciones y textos de la interfaz");
}

// ── Sin doblaje: el original con los subtítulos traducidos; sin montaje: clips sueltos sin subtítulos ──
{
  const d = payloadOf(site.pages[1].html);
  assert.equal(d.nodes.n2.shots[0].v, "https://cdn.x/e2-es.mp4", "E2 sin doblaje francés: el original");
  assert.deepEqual(d.nodes.n2.shots[0].s, [[1, 3, "Je te suis."]], "con los tiempos del original y el texto en francés");
  assert.deepEqual(d.nodes.n3.shots.map((s: { v: string; s?: unknown }) => [s.v, s.s]), [["https://cdn.x/e3-a.mp4", undefined], ["https://cdn.x/e3-b.mp4", undefined]]);
  assert.deepEqual(site.pages[1].gaps, { lang: "fr-FR", locale: "fr", videos: ["E2", "E4"], subtitles: [], texts: 4, cover: false }), "E4 va quemado: sus subtítulos no cuentan; faltan los 4 títulos de episodio";
  // Inglés: nada traducido; los subtítulos salen en el idioma del vídeo y se avisa.
  const en = site.pages[2];
  const de = payloadOf(en.html);
  assert.deepEqual(de.nodes.n1.shots[0].s, [[0.5, 2.25, "¿Quién eres? </script><b>x</b>"]]);
  assert.equal(en.cover, "https://cdn.x/cover-es.png", "sin portada propia: la original");
  assert.equal(en.gaps?.cover, true);
  assert.deepEqual(en.gaps?.subtitles, ["E1", "E2"]);
  assert.ok((en.gaps?.texts ?? 0) >= 5);
  console.log("✓ sin doblaje, el original con subtítulos en el idioma; sin montaje, clips sin subtítulos; huecos resumidos");
}

// ── Subtítulos quemados: no se pintan encima ──
{
  for (const p of site.pages) {
    const d = payloadOf(p.html);
    assert.equal(d.nodes.n4.shots[0].v, "https://cdn.x/e4-es.mp4");
    assert.equal(d.nodes.n4.shots[0].s, undefined, `${p.locale}: E4 lleva los subtítulos dibujados`);
  }
  // Una serie con todo quemado ni siquiera lleva el overlay ni el botón CC.
  const burned = F.makeGraph({ series, nodes: [e4].map((n) => ({ ...n, is_start: true })), choices: [], shots: [], lines: [] });
  const html = buildShareHtml(burned).html;
  assert.ok(!html.includes('id="subs"') && !html.includes('id="btnCc"'), "sin overlay ni CC");
  assert.ok(site.pages[0].html.includes('id="subs"') && site.pages[0].html.includes('id="btnCc"') && site.pages[0].html.includes('aria-pressed="true"'), "CC activado por defecto");
  console.log("✓ con burn_subtitles no se pintan (ni overlay ni CC si no hay ninguno); CC activado por defecto");
}

// ── Selector de idioma: apunta a los demás locales; con un solo idioma no hay ──
{
  const fr = site.pages[1].html;
  for (const loc of ["es", "en"]) assert.ok(fr.includes(`href="../${loc}/index.html"`), `selector → ${loc}`);
  assert.match(fr, /id="btnLang"[^>]*>FR<\/button>/);
  assert.match(fr, /href="\.\.\/fr\/index.html"[^>]*aria-current="page"/, "el actual marcado");
  assert.match(fr, /<link rel="alternate" hreflang="en-US" href="\.\.\/en\/index.html">/);
  const single = buildShareHtml({ ...graph, languages: [], translations: [] });
  assert.equal(single.locale, "es");
  assert.ok(!single.html.includes('id="btnLang"') && !single.html.includes("../"), "un solo idioma: sin selector");
  console.log("✓ selector de idioma hacia los demás locales (solo con más de uno)");
}

// ── Raíz: redirige por navigator.languages, enlaces sin JS, OpenGraph del original ──
{
  const root = site.rootHtml;
  assert.match(root, /<html lang="es-ES"/);
  assert.match(root, /location\.replace\('\.\/' \+ pick \+ '\/index\.html'/);
  assert.match(root, /navigator\.languages/);
  for (const loc of ["es", "fr", "en"]) assert.ok(root.includes(`href="./${loc}/index.html"`), `enlace visible a ${loc}`);
  assert.ok(root.includes("Regarder · Français") && root.includes("Watch · English") && root.includes("Ver · Español"));
  assert.match(root, /<meta property="og:title" content="El arca">/);
  assert.match(root, /<meta property="og:image" content="https:\/\/cdn.x\/cover-es.png">/);
  assert.ok(!root.includes("localStorage"), "sin preferencias guardadas");

  // El script de elección, ejecutado con un navegador de mentira.
  const script = root.match(/<script>\n([\s\S]*?)<\/script>/)![1];
  const pick = (languages: string[]) => {
    let went = "";
    new Function("navigator", "location", script)({ languages, language: languages[0] }, { hash: "", replace: (u: string) => (went = u) });
    return went;
  };
  assert.equal(pick(["fr-CA", "en"]), "./fr/index.html", "por la base");
  assert.equal(pick(["de-DE", "en-GB"]), "./en/index.html", "el primero que la serie tenga");
  assert.equal(pick(["ja-JP"]), "./es/index.html", "sin coincidencia, el original");
  console.log("✓ la raíz redirige por el idioma del navegador (o al original) y lleva enlaces y OG del original");
}

// ── Escape: ningún «</script>» de los textos cierra el script ──
{
  for (const p of site.pages) {
    const scripts = p.html.split("<script>")[1];
    assert.equal(scripts.split("</script>").length, 2, `${p.locale}: un solo cierre de script`);
    assert.ok(scripts.includes("\\u003c/script>"));
    assert.doesNotThrow(() => new Function(scripts.split("</script>")[0]), `${p.locale}: el reproductor incrustado es JS válido`);
  }
  const evil = buildShareHtml({ ...graph, series: { ...series, title: 'A </script><img src=x onerror="x">' }, languages: [] });
  assert.ok(evil.html.includes("<title>A &lt;/script&gt;&lt;img src=x onerror=&quot;x&quot;&gt;</title>"));
  console.log("✓ «</script>» y HTML de los textos escapados");
}

// ── Árabe: derecha a izquierda; idioma sin diccionario: inglés ──
{
  assert.equal(textDir("ar-SA"), "rtl");
  const ar = buildShareSite({ ...graph, languages: [lang("es-ES", "original"), lang("ar-SA", "dub")] }).pages[1];
  assert.match(ar.html, /<html lang="ar-SA" dir="rtl">/);
  assert.ok(ar.html.includes(shareUi("ar").start));
  assert.equal(shareUi("sw-KE").start, "Start");
  assert.equal(shareUi("pt-PT").fullscreen, "Ecrã inteiro");
  assert.equal(shareUi("pt-BR").fullscreen, "Tela cheia");
  console.log("✓ árabe en rtl; idioma sin diccionario en inglés; variantes del portugués");
}

// ── Lo que dice el Director ──
{
  const text = describeShareResult({
    ok: true,
    url: "https://s3.x/share/s/t/index.html",
    urls: site.pages.map((p) => ({ lang: p.lang, locale: p.locale, url: `https://s3.x/share/s/t/${p.locale}/index.html` })),
    missing: site.pages.flatMap((p) => (p.gaps ? [p.gaps] : [])),
    title: site.title,
    cover: site.cover,
    token: "t",
    reachableCount: site.reachableCount,
    nodesWithoutClips: site.nodesWithoutClips,
    public: true,
  });
  assert.match(text, /https:\/\/s3.x\/share\/s\/t\/index.html/);
  assert.match(text, /- fr-FR: https:\/\/s3.x\/share\/s\/t\/fr\/index.html/);
  assert.match(text, /Aviso fr-FR: sin doblaje montado en E2, E4/);
  assert.match(text, /Aviso en-US: .*sin portada propia/);
  console.log("✓ export_share da la raíz, el enlace de cada idioma y lo que falta en cada uno");
}

// ── Peso: el HTML sigue siendo de unos KB ──
{
  for (const p of site.pages) assert.ok(p.html.length < 40_000, `${p.locale}: ${p.html.length} bytes`);
  assert.ok(site.rootHtml.length < 6_000);
  console.log(`✓ peso: ${site.pages.map((p) => `${p.locale} ${(p.html.length / 1024).toFixed(1)} KB`).join(", ")}, raíz ${(site.rootHtml.length / 1024).toFixed(1)} KB`);
}

console.log("\nshare-locales: OK");
