/**
 * Export de una serie a HTML interactivos autocontenidos para COMPARTIR, uno por idioma (25-12-2026).
 *
 * Qué hace:
 * - Por cada idioma de la serie (el original y sus doblajes), una página con `localizeSeries`: ficha y portada
 *   del idioma, títulos y opciones traducidos, el vídeo de ese idioma (el doblaje montado o, si falta, el
 *   original) y sus subtítulos EN ESE IDIOMA, que el reproductor pinta encima (el vídeo maestro va limpio).
 *   Sin montaje final, los clips sueltos como hasta ahora, sin subtítulos. Va en `<token>/<locale>/index.html`.
 * - Una página raíz mínima (`<token>/index.html`) que elige el idioma por el navegador y redirige.
 * - Los vídeos NO van en base64: se referencian por su URL del CDN/S3 (ya permanentes vía persistAsset),
 *   así cada HTML pesa unos KB y los clips hacen streaming.
 * - Meta OpenGraph (título + portada + vídeo del idioma) para que el enlace se previsualice en redes/WhatsApp.
 *
 * Es un SNAPSHOT: refleja la serie en el momento de exportar. Para actualizar, se vuelve a exportar.
 *
 * El motor incrustado (`player-js.ts`) debe mantenerse en paralelo con el de
 * src/components/studio/PlayerView.tsx (initVars / applyEffect / evalCondition y el flujo de planos→
 * decisión→rama). Si cambias esa lógica en el player de React, refléjalo allí.
 */
import { episodePlayback } from "../playback";
import { localizeSeries } from "@/lib/i18n/localize";
import { localeSegment, seriesLanguages } from "@/lib/i18n/languages";
import type { SeriesGraph, SeriesLanguage } from "@/lib/types";
import { PLAYER_JS } from "./player-js";
import { nativeLanguageName, shareUi, textDir, type ShareUiStrings } from "./ui-strings";

/** Subtítulo compacto del payload: [desde (s), hasta (s), texto]. */
type ShareCue = [number, number, string];

/** Payload mínimo que consume el reproductor estático. */
interface SharePayload {
  lang: string;
  locale: string;
  title: string;
  synopsis: string | null;
  cover: string | null;
  startId: string | null;
  variables: { name: string; initial_value: number }[];
  /** Textos de la interfaz que pinta el JS (el resto va ya en el HTML). */
  ui: Pick<ShareUiStrings, "ending" | "end">;
  nodes: Record<
    string,
    {
      code: string;
      title: string | null;
      is_ending: boolean;
      ending_label: string | null;
      decision_cue: string; // 'end' | 'start' | número (segundos)
      decision_prompt: string | null;
      // v=vídeo, p=fotograma (poster/fallback), s=subtítulos sobre ESE vídeo (solo el montaje final y limpio)
      shots: { v: string | null; p: string | null; s?: ShareCue[] }[];
      choices: { to: string; effect: string | null; label: string }[];
    }
  >;
}

/** Un idioma del enlace. */
export interface ShareLanguageLink {
  lang: string;
  /** Segmento de la URL («fr», «pt-br»). */
  locale: string;
  /** Nombre en la propia lengua («Français»). */
  name: string;
  role: SeriesLanguage["role"];
}

/** Lo que se ve en el original en la página de un idioma (resumen de `missing` de `localizeSeries`). */
export interface ShareLanguageGaps {
  lang: string;
  locale: string;
  /** Episodios alcanzables con montaje pero sin doblaje: se ven en el original con subtítulos del idioma. */
  videos: string[];
  /** Episodios con frases sin traducir: esos subtítulos salen en el idioma del vídeo. */
  subtitles: string[];
  /** Textos de la página (título, sinopsis, episodios, opciones) que siguen en el original. */
  texts: number;
  /** Sin portada propia: se usa la original. */
  cover: boolean;
}

export interface ShareBuildResult {
  html: string;
  lang: string;
  locale: string;
  title: string;
  cover: string | null;
  /** Nodos alcanzables desde el inicio que NO tienen ni un solo clip de vídeo (aviso al usuario). */
  nodesWithoutClips: string[];
  /** Nº de nodos alcanzables desde el inicio. */
  reachableCount: number;
  /** null si no falta nada (siempre en el original). */
  gaps: ShareLanguageGaps | null;
}

export interface ShareSite {
  /** Una página por idioma, el original primero. */
  pages: ShareBuildResult[];
  /** Página raíz: elige el idioma y redirige a `./<locale>/index.html`. */
  rootHtml: string;
  languages: ShareLanguageLink[];
  /** Los del original. */
  title: string;
  cover: string | null;
  nodesWithoutClips: string[];
  reachableCount: number;
}

/** Recorre el grafo desde el inicio por los choices y devuelve el set de nodos alcanzables. */
function reachableNodeIds(graph: SeriesGraph, startId: string | null): Set<string> {
  const reach = new Set<string>();
  if (!startId) return reach;
  const stack = [startId];
  while (stack.length) {
    const id = stack.pop()!;
    if (reach.has(id)) continue;
    reach.add(id);
    for (const c of graph.choices.filter((c) => c.from_node_id === id)) {
      if (!reach.has(c.to_node_id)) stack.push(c.to_node_id);
    }
  }
  return reach;
}

/** Idiomas del enlace (el original primero) con su segmento de URL y su nombre. */
export function shareLanguages(graph: SeriesGraph): ShareLanguageLink[] {
  const rows = seriesLanguages(graph.series, graph.languages ?? []);
  const all = rows.map((r) => r.lang);
  return rows.map((r) => {
    const locale = localeSegment(r.lang, all);
    return { lang: r.lang, locale, name: nativeLanguageName(r.lang, locale.includes("-")), role: r.role };
  });
}

const isAbs = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);
const round2 = (t: number) => Math.round(t * 100) / 100;

/** Campos de texto que se ven en el enlace (los demás de `missing`, como el género o el resumen, no cuentan). */
const SHOWN_TEXT = /^(series:(title|logline|synopsis)|episode:[^:]+:(title|decision_prompt|ending_label)|choice:[^:]+:label)$/;

function summarizeGaps(lang: string, locale: string, missing: string[], reachCodes: Set<string>, burnedCodes: Set<string>): ShareLanguageGaps | null {
  const codes = (prefix: string, skip?: Set<string>) => [...new Set(missing.filter((m) => m.startsWith(prefix)).map((m) => m.slice(prefix.length)))].filter((c) => reachCodes.has(c) && !skip?.has(c));
  const texts = missing.filter((m) => SHOWN_TEXT.test(m) && (m.startsWith("series:") || reachCodes.has(m.split(":")[1]))).length;
  const gaps = { lang, locale, videos: codes("video:"), subtitles: codes("subtitles:", burnedCodes), texts, cover: missing.includes("cover") };
  return gaps.videos.length || gaps.subtitles.length || gaps.texts || gaps.cover ? gaps : null;
}

/**
 * Página del enlace en `lang` (por defecto, el original; un idioma que la serie no tiene también da el
 * original). Puro: no sube nada.
 */
export function buildShareHtml(graph: SeriesGraph, lang?: string): ShareBuildResult {
  const links = shareLanguages(graph);
  const link = links.find((l) => l.lang === lang) ?? links[0];
  const loc = localizeSeries(graph, link.lang)!;
  const startNode = graph.nodes.find((n) => n.is_start) ?? graph.nodes[0] ?? null;
  const startId = startNode?.id ?? null;
  const reach = reachableNodeIds(graph, startId);
  const episodes = new Map(loc.episodes.map((e) => [e.id, e]));

  const title = loc.title?.trim() || graph.series?.title?.trim() || "Dedalo";
  // El logline es la frase gancho corta; el synopsis, el párrafo largo. En la portada queremos la
  // corta (logline) y caemos al synopsis solo si no hay logline.
  const synopsis = loc.logline?.trim() || loc.synopsis?.trim() || null;
  // Solo aceptamos una portada con URL absoluta (`publishSeries` ya la subió a S3 si hacía falta). Si por
  // lo que sea sigue siendo relativa, caerá al fotograma del nodo inicial.
  let cover: string | null = isAbs(loc.cover_url) ? loc.cover_url : null;

  const nodes: SharePayload["nodes"] = {};
  const nodesWithoutClips: string[] = [];
  const reachCodes = new Set<string>();
  // Episodios con los subtítulos ya dibujados en el vídeo: no se pintan, así que sus frases sin traducir no cuentan.
  const burnedCodes = new Set<string>();
  for (const n of graph.nodes) {
    if (!reach.has(n.id)) continue; // solo lo alcanzable desde el inicio
    reachCodes.add(n.code);
    const ep = episodes.get(n.id);
    const play = episodePlayback(n, graph.shots);
    let shots: SharePayload["nodes"][string]["shots"];
    if (ep?.video_url) {
      // Montaje final en este idioma (o el original si falta el doblaje), con sus subtítulos en este idioma
      // salvo que el vídeo ya los lleve dibujados (montajes antiguos con burn_subtitles).
      if (ep.subtitles_burned) burnedCodes.add(n.code);
      const p = play.segments.find((s) => s.start_frame_url)?.start_frame_url ?? n.frame_image_url ?? null;
      const s: ShareCue[] = ep.subtitles_burned
        ? []
        : ep.subtitles.filter((c) => c.to > c.from && c.text.trim()).map((c) => [round2(c.from), round2(c.to), c.text.trim()]);
      shots = [s.length ? { v: ep.video_url, p, s } : { v: ep.video_url, p }];
    } else {
      // Sin montaje final: los clips sueltos, sin subtítulos.
      shots = play.segments.map((s) => ({ v: s.clip_video_url, p: s.start_frame_url }));
    }
    const labels = new Map((ep?.choices ?? []).map((c) => [c.id, c.label]));
    const choices = graph.choices
      .filter((c) => c.from_node_id === n.id)
      .sort((a, b) => a.order_index - b.order_index)
      .map((c) => ({ to: c.to_node_id, effect: c.effect ?? null, label: labels.get(c.id) ?? c.label ?? "" }));
    if (!shots.some((s) => s.v)) nodesWithoutClips.push(n.code);
    // Portada de reserva: primer fotograma ABSOLUTO del nodo inicial (una ruta local no se vería
    // en el HTML alojado en S3).
    if (!cover && n.id === startId) cover = shots.find((s) => isAbs(s.p))?.p ?? null;
    nodes[n.id] = {
      code: n.code,
      title: ep?.title ?? n.title ?? null,
      is_ending: !!n.is_ending,
      ending_label: ep?.ending_label ?? n.ending_label ?? null,
      decision_cue: n.decision_cue ?? "end",
      decision_prompt: ep?.decision_prompt ?? null,
      shots,
      choices,
    };
  }

  const ui = shareUi(link.lang);
  const payload: SharePayload = {
    lang: link.lang,
    locale: link.locale,
    title,
    synopsis,
    cover,
    startId,
    variables: graph.variables.map((v) => ({ name: v.name, initial_value: Number(v.initial_value ?? 0) || 0 })),
    ui: { ending: ui.ending, end: ui.end },
    nodes,
  };

  const html = renderPage(payload, { ui, links, linear: graph.series?.format === "linear" });
  const gaps = link.role === "original" ? null : summarizeGaps(link.lang, link.locale, loc.missing, reachCodes, burnedCodes);
  return { html, lang: link.lang, locale: link.locale, title, cover, nodesWithoutClips, reachableCount: reach.size, gaps };
}

/** Todas las páginas del enlace (una por idioma) y la raíz que elige idioma. Puro. */
export function buildShareSite(graph: SeriesGraph): ShareSite {
  const languages = shareLanguages(graph);
  const pages = languages.map((l) => buildShareHtml(graph, l.lang));
  const original = pages[0];
  const firstVideo = firstVideoOf(graph);
  const rootHtml = renderRootHtml({ title: original.title, cover: original.cover, video: firstVideo, linear: graph.series?.format === "linear", languages });
  return {
    pages,
    rootHtml,
    languages,
    title: original.title,
    cover: original.cover,
    nodesWithoutClips: original.nodesWithoutClips,
    reachableCount: original.reachableCount,
  };
}

/** Primer vídeo del episodio inicial en el original (og:video de la raíz). */
function firstVideoOf(graph: SeriesGraph): string | null {
  const start = graph.nodes.find((n) => n.is_start) ?? graph.nodes[0];
  return start ? (episodePlayback(start, graph.shots).segments.find((s) => s.clip_video_url)?.clip_video_url ?? null) : null;
}

/** Escapa texto para incrustarlo con seguridad en atributos/HTML. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** `fr-FR` → `fr_FR` (formato de og:locale). */
const ogLocale = (lang: string) => lang.replace("-", "_");

/** Metas OpenGraph comunes a la raíz y a las páginas. */
function ogMeta(o: { title: string; desc: string; cover: string | null; video: string | null; lang: string; others: string[] }): string {
  return [
    `<meta property="og:type" content="video.other">`,
    `<meta property="og:title" content="${esc(o.title)}">`,
    `<meta property="og:description" content="${esc(o.desc)}">`,
    `<meta property="og:locale" content="${esc(ogLocale(o.lang))}">`,
    ...o.others.map((l) => `<meta property="og:locale:alternate" content="${esc(ogLocale(l))}">`),
    o.cover ? `<meta property="og:image" content="${esc(o.cover)}">` : "",
    o.video ? `<meta property="og:video" content="${esc(o.video)}">` : "",
    `<meta name="twitter:card" content="${o.cover ? "summary_large_image" : "summary"}">`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Enlace a la página de otro idioma (`base` = "../" desde una página, "./" desde la raíz). */
function langLink(l: ShareLanguageLink, base: string, text: string, current: boolean, cls: string): string {
  return `<a class="${cls}" href="${base}${esc(l.locale)}/index.html" hreflang="${esc(l.lang)}" lang="${esc(l.lang)}" dir="${textDir(l.lang)}" data-loc="${esc(l.locale)}"${current ? ` aria-current="page"` : ""}>${esc(text)}</a>`;
}

function renderPage(payload: SharePayload, o: { ui: ShareUiStrings; links: ShareLanguageLink[]; linear: boolean }): string {
  const { ui, links } = o;
  // El payload se incrusta como JSON. Se escapa `<` para que ningún "</script>" dentro de un diálogo
  // cierre el <script> por accidente.
  const json = JSON.stringify(payload).replace(/</g, "\\u003c");
  const title = esc(payload.title);
  const synopsis = payload.synopsis ? esc(payload.synopsis) : "";
  const tagline = o.linear ? ui.taglineLinear : ui.tagline;
  const cover = payload.cover ? esc(payload.cover) : "";
  const start = payload.startId ? payload.nodes[payload.startId] : null;
  const firstVideo = start?.shots.find((s) => s.v)?.v ?? null;
  const hasSubs = Object.values(payload.nodes).some((n) => n.shots.some((s) => s.s?.length));
  const multi = links.length > 1;
  const others = links.filter((l) => l.locale !== payload.locale);
  const a = (s: string) => esc(s);

  return `<!DOCTYPE html>
<html lang="${esc(payload.lang)}" dir="${textDir(payload.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
${ogMeta({ title: payload.title, desc: payload.synopsis || tagline, cover: payload.cover, video: firstVideo, lang: payload.lang, others: others.map((l) => l.lang) })}
${others.map((l) => `<link rel="alternate" hreflang="${esc(l.lang)}" href="../${esc(l.locale)}/index.html">`).join("\n")}
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #000; font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif; color: #fff; overflow: hidden; }
  #stage { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: #000; }
  .frame { position: relative; height: 100%; aspect-ratio: 9 / 16; max-width: 100%; background: #000; overflow: hidden; }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; background: #000; transition: opacity .45s ease; }
  video.behind { opacity: 0; }
  .poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  /* Barra de progreso: un segmento por plano del capítulo, clicable para saltar. */
  .progress { position: absolute; top: 0; left: 0; right: 0; z-index: 7; display: none; gap: 4px; padding: 8px 8px 0; }
  .progress.show { display: flex; }
  .progress .seg { flex: 1; height: 16px; margin: -6px 0; padding: 6px 0; cursor: pointer; background: none; border: 0; }
  .progress .seg > i { display: block; height: 3px; border-radius: 999px; background: rgba(255,255,255,.28); overflow: hidden; }
  .progress .seg:hover > i { background: rgba(255,255,255,.5); }
  .progress .seg > i > b { display: block; height: 100%; width: 0; border-radius: 999px; background: #e11d48; transition: width .15s linear; }
  .overlay { position: absolute; inset: 0; display: none; flex-direction: column; align-items: center; justify-content: center;
             gap: 14px; padding: 24px; background: linear-gradient(0deg, rgba(0,0,0,.82), rgba(0,0,0,.35)); z-index: 5; text-align: center; }
  .overlay.show { display: flex; }
  .overlay h1 { font-size: clamp(20px, 5vw, 30px); font-weight: 800; line-height: 1.15; max-width: 92%; }
  .overlay p { font-size: 14px; opacity: .8; max-width: 90%; }
  .overlay p.synopsis { font-size: 15px; line-height: 1.45; opacity: .95; max-width: 92%; max-height: 42vh; overflow-y: auto; }
  .overlay p.tagline { font-size: 11px; letter-spacing: .04em; text-transform: uppercase; opacity: .55; }
  .overlay p.kicker { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: #fb7185; opacity: 1; }
  .overlay p.prompt { font-size: 16px; font-weight: 600; line-height: 1.35; opacity: 1; }
  .btns { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 420px; }
  button.choice, button.primary { font: inherit; font-weight: 700; border: 0; border-radius: 14px; padding: 15px 18px; cursor: pointer;
             background: rgba(255,255,255,.12); color: #fff; backdrop-filter: blur(6px); border: 1px solid rgba(255,255,255,.22); transition: transform .12s, background .12s; }
  button.choice:hover, button.primary:hover { background: rgba(255,255,255,.22); transform: translateY(-1px); }
  button.primary { background: #e11d48; border-color: #e11d48; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
  button.primary:hover { background: #f43f5e; }
  .langs { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
  .langs a { font-size: 12px; color: #fff; text-decoration: none; padding: 5px 11px; border-radius: 999px; border: 1px solid rgba(255,255,255,.25); background: rgba(0,0,0,.35); }
  .langs a[aria-current] { background: #fff; color: #000; border-color: #fff; font-weight: 700; }
  .badge { position: absolute; top: 14px; left: 14px; z-index: 4; font-size: 10px; letter-spacing: .12em; text-transform: uppercase;
           background: rgba(0,0,0,.45); padding: 4px 9px; border-radius: 999px; backdrop-filter: blur(6px); opacity: .85; }
  .ctl { position: absolute; bottom: 14px; right: 14px; z-index: 6; display: flex; gap: 8px; }
  .ctl button { width: 40px; height: 40px; border-radius: 999px; border: 1px solid rgba(255,255,255,.22); background: rgba(0,0,0,.45);
           color: #fff; cursor: pointer; font-size: 17px; backdrop-filter: blur(6px); }
  .ctl button.txt { font-size: 12px; font-weight: 800; letter-spacing: .04em; }
  .ctl button.off { opacity: .45; text-decoration: line-through; }
  .langmenu { position: absolute; bottom: 62px; right: 14px; z-index: 8; display: flex; flex-direction: column; min-width: 150px; padding: 6px;
           border-radius: 14px; background: rgba(0,0,0,.8); border: 1px solid rgba(255,255,255,.2); backdrop-filter: blur(8px); }
  .langmenu[hidden] { display: none; }
  .langmenu a { color: #fff; text-decoration: none; font-size: 14px; padding: 9px 12px; border-radius: 9px; }
  .langmenu a:hover { background: rgba(255,255,255,.14); }
  .langmenu a[aria-current] { font-weight: 700; color: #fb7185; }
  /* Subtítulos pintados sobre el vídeo (el maestro va limpio): abajo, encima de la tapzone y de la barra. */
  .subs { position: absolute; left: 6%; right: 6%; bottom: calc(66px + 3%); z-index: 4; display: none; justify-content: center;
          text-align: center; pointer-events: none; }
  .subs.show { display: flex; }
  .subs span { font-size: clamp(15px, calc(min(100vw, 100vh * 9 / 16) * .048), 24px); font-weight: 600; line-height: 1.4; color: #fff;
          background: rgba(0,0,0,.58); padding: .1em .45em; border-radius: 6px; -webkit-box-decoration-break: clone; box-decoration-break: clone;
          text-shadow: 0 1px 2px rgba(0,0,0,.95); white-space: pre-line; overflow-wrap: break-word; }
  .tapzone { position: absolute; inset: 0; z-index: 3; }
  .credit { position: absolute; bottom: 10px; left: 14px; z-index: 4; font-size: 10px; opacity: .45; }
</style>
</head>
<body>
<div id="stage">
  <div class="frame" id="frame">
    <video id="vA" playsinline webkit-playsinline preload="auto"></video>
    <video id="vB" class="behind" playsinline webkit-playsinline preload="auto"></video>
    ${cover ? `<img class="poster" id="poster" src="${cover}" alt="">` : `<div class="poster" id="poster" style="background:#111"></div>`}
    <div class="progress" id="progress"></div>
    <div class="badge" id="badge" style="display:none"></div>
    <div class="tapzone" id="tapzone" style="display:none" role="button" aria-label="${a(ui.playPause)}"></div>
    ${hasSubs ? `<div class="subs" id="subs" aria-hidden="true"><span id="subsText"></span></div>` : ""}
    <div class="ctl" id="ctl" style="display:none">
      <button id="btnPrev" title="${a(ui.prevEpisode)}" aria-label="${a(ui.prevEpisode)}">⏮</button>
      <button id="btnNext" title="${a(ui.nextEpisode)}" aria-label="${a(ui.nextEpisode)}">⏭</button>
      ${hasSubs ? `<button id="btnCc" class="txt" title="${a(ui.subtitles)}" aria-label="${a(ui.subtitles)}" aria-pressed="true">CC</button>` : ""}
      ${multi ? `<button id="btnLang" class="txt" title="${a(ui.language)}" aria-label="${a(ui.language)}" aria-haspopup="true" aria-expanded="false" aria-controls="langMenu">${esc(payload.locale.toUpperCase())}</button>` : ""}
      <button id="btnSound" title="${a(ui.sound)}" aria-label="${a(ui.sound)}">🔊</button>
      <button id="btnFs" title="${a(ui.fullscreen)}" aria-label="${a(ui.fullscreen)}">⛶</button>
    </div>
    ${multi ? `<nav class="langmenu" id="langMenu" aria-label="${a(ui.language)}" hidden>${links.map((l) => langLink(l, "../", l.name, l.locale === payload.locale, "")).join("")}</nav>` : ""}
    <div class="overlay show" id="ovStart">
      <h1>${title}</h1>
      ${synopsis ? `<p class="synopsis">${synopsis}</p>` : ""}
      <p class="tagline">${esc(tagline)}</p>
      <div class="btns"><button class="primary" id="btnStart">▶ ${esc(o.linear ? ui.watch : ui.start)}</button></div>
      ${multi ? `<nav class="langs" aria-label="${a(ui.language)}">${links.map((l) => langLink(l, "../", l.locale.toUpperCase(), l.locale === payload.locale, "")).join("")}</nav>` : ""}
    </div>
    <div class="overlay" id="ovDecision">
      <p class="kicker">${esc(ui.choose)}</p>
      <p class="prompt" id="decisionPrompt" style="display:none"></p>
      <div class="btns" id="choiceBtns"></div>
    </div>
    <div class="overlay" id="ovEnd">
      <h1 id="endTitle">${esc(ui.end)}</h1>
      <div class="btns"><button class="primary" id="btnRestart">↺ ${esc(ui.replay)}</button></div>
    </div>
    <div class="credit">${esc(ui.madeWith)}</div>
  </div>
</div>
<script>
const DATA = ${json};
${PLAYER_JS}
</script>
</body>
</html>`;
}

/**
 * Página raíz del enlace: elige el idioma (el primero de `navigator.languages` que la serie tenga, por
 * etiqueta completa o por la base; si no, el original) y
 * redirige a `./<locale>/index.html`. Sin JS, enlaces visibles. OpenGraph del original.
 */
function renderRootHtml(o: { title: string; cover: string | null; video: string | null; linear: boolean; languages: ShareLanguageLink[] }): string {
  const original = o.languages[0];
  const ui = shareUi(original.lang);
  const list = o.languages.map((l) => ({ l: l.lang.toLowerCase(), s: l.locale }));
  const json = JSON.stringify({ langs: list, fallback: original.locale }).replace(/</g, "\\u003c");
  const others = o.languages.slice(1);
  return `<!DOCTYPE html>
<html lang="${esc(original.lang)}" dir="${textDir(original.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(o.title)}</title>
${ogMeta({ title: o.title, desc: o.linear ? ui.taglineLinear : ui.tagline, cover: o.cover, video: o.video, lang: original.lang, others: others.map((l) => l.lang) })}
${o.languages.map((l) => `<link rel="alternate" hreflang="${esc(l.lang)}" href="./${esc(l.locale)}/index.html">`).join("\n")}
<script>
(function () {
  var C = ${json}, pick = C.fallback;
  var nav = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || ''];
  outer: for (var i = 0; i < nav.length; i++) {
    var n = String(nav[i] || '').toLowerCase(), base = n.split('-')[0];
    if (!n) continue;
    for (var j = 0; j < C.langs.length; j++) if (C.langs[j].l === n) { pick = C.langs[j].s; break outer; }
    for (var k = 0; k < C.langs.length; k++) if (C.langs[k].l.split('-')[0] === base) { pick = C.langs[k].s; break outer; }
  }
  location.replace('./' + pick + '/index.html' + location.hash);
})();
</script>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 24px;
         background: #000; color: #fff; font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif; text-align: center; }
  img { width: min(60vw, 240px); aspect-ratio: 9 / 16; object-fit: cover; border-radius: 14px; }
  h1 { font-size: 24px; }
  .langs { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 320px; }
  .langs a { color: #fff; text-decoration: none; padding: 12px 16px; border-radius: 12px; border: 1px solid rgba(255,255,255,.25); background: rgba(255,255,255,.08); }
  p { font-size: 11px; opacity: .45; }
</style>
</head>
<body>
${o.cover ? `<img src="${esc(o.cover)}" alt="">` : ""}
<h1>${esc(o.title)}</h1>
<nav class="langs" aria-label="${esc(ui.chooseLanguage)}">${o.languages.map((l) => langLink(l, "./", `${shareUi(l.lang).watch} · ${l.name}`, false, "")).join("")}</nav>
<p>${esc(ui.madeWith)}</p>
</body>
</html>`;
}
