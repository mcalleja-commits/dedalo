/**
 * Export de una serie a un HTML interactivo autocontenido para COMPARTIR.
 *
 * Qué hace:
 * - Serializa el grafo a un payload mínimo (solo lo que el reproductor necesita) y lo incrusta en un
 *   único HTML junto con un reproductor en JS vanilla que replica el motor de `PlayerViewCore`.
 * - Los vídeos NO van en base64: se referencian por su URL del CDN/S3 (ya permanentes vía persistAsset),
 *   así el HTML pesa unos KB y los clips hacen streaming.
 * - Lleva meta OpenGraph (título + portada + vídeo) para que el enlace se previsualice en redes/WhatsApp.
 *
 * Es un SNAPSHOT: refleja la serie en el momento de exportar. Para actualizar, se vuelve a exportar.
 *
 * El motor incrustado (abajo, PLAYER_JS) debe mantenerse en paralelo con el de
 * src/components/studio/PlayerView.tsx (initVars / applyEffect / evalCondition y el flujo de planos→
 * decisión→rama). Si cambias esa lógica en el player de React, refléjalo aquí.
 */
import type { SeriesGraph } from "@/lib/types";

/** Payload mínimo que consume el reproductor estático. */
interface SharePayload {
  title: string;
  cover: string | null;
  startId: string | null;
  variables: { name: string; initial_value: number }[];
  nodes: Record<
    string,
    {
      code: string;
      title: string | null;
      is_ending: boolean;
      ending_label: string | null;
      decision_cue: string; // 'end' | 'start' | número (segundos)
      shots: { v: string | null; p: string | null }[]; // v=clip_video_url, p=frame (poster/fallback)
      choices: { to: string; effect: string | null; label: string }[];
    }
  >;
}

export interface ShareBuildResult {
  html: string;
  title: string;
  cover: string | null;
  /** Nodos alcanzables desde el inicio que NO tienen ni un solo clip de vídeo (aviso al usuario). */
  nodesWithoutClips: string[];
  /** Nº de nodos alcanzables desde el inicio. */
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

/** Construye el payload mínimo + el HTML completo del reproductor compartible. */
export function buildShareHtml(graph: SeriesGraph): ShareBuildResult {
  const startNode = graph.nodes.find((n) => n.is_start) ?? graph.nodes[0] ?? null;
  const startId = startNode?.id ?? null;
  const reach = reachableNodeIds(graph, startId);

  const title = graph.series?.title?.trim() || "Serie interactiva";

  const nodes: SharePayload["nodes"] = {};
  const nodesWithoutClips: string[] = [];
  let cover: string | null = graph.series?.cover_url ?? null;

  for (const n of graph.nodes) {
    if (!reach.has(n.id)) continue; // solo lo alcanzable desde el inicio
    const shots = graph.shots
      .filter((s) => s.node_id === n.id)
      .sort((a, b) => a.order_index - b.order_index)
      .map((s) => ({ v: s.clip_video_url ?? null, p: s.frame_image_url ?? null }));
    const choices = graph.choices
      .filter((c) => c.from_node_id === n.id)
      .sort((a, b) => a.order_index - b.order_index)
      .map((c) => ({ to: c.to_node_id, effect: c.effect ?? null, label: c.label ?? "" }));
    if (!shots.some((s) => s.v)) nodesWithoutClips.push(n.code);
    // Portada de reserva: primer fotograma del nodo inicial.
    if (!cover && n.id === startId) cover = shots.find((s) => s.p)?.p ?? null;
    nodes[n.id] = {
      code: n.code,
      title: n.title ?? null,
      is_ending: !!n.is_ending,
      ending_label: n.ending_label ?? null,
      decision_cue: n.decision_cue ?? "end",
      shots,
      choices,
    };
  }

  const payload: SharePayload = {
    title,
    cover,
    startId,
    variables: graph.variables.map((v) => ({ name: v.name, initial_value: Number(v.initial_value ?? 0) || 0 })),
    nodes,
  };

  const html = renderHtml(payload);
  return { html, title, cover, nodesWithoutClips, reachableCount: reach.size };
}

/** Escapa texto para incrustarlo con seguridad en atributos/HTML. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderHtml(payload: SharePayload): string {
  // El payload se incrusta como JSON. Se escapa `<` para que ningún "</script>" dentro de un diálogo
  // cierre el <script> por accidente.
  const json = JSON.stringify(payload).replace(/</g, "\\u003c");
  const title = esc(payload.title);
  const cover = payload.cover ? esc(payload.cover) : "";
  const firstVideo = (() => {
    const start = payload.startId ? payload.nodes[payload.startId] : null;
    const v = start?.shots.find((s) => s.v)?.v;
    return v ? esc(v) : "";
  })();

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta property="og:type" content="video.other">
<meta property="og:title" content="${title}">
<meta property="og:description" content="Microdrama interactivo — tú decides cómo sigue la historia.">
${cover ? `<meta property="og:image" content="${cover}">` : ""}
${firstVideo ? `<meta property="og:video" content="${firstVideo}">` : ""}
<meta name="twitter:card" content="${cover ? "summary_large_image" : "summary"}">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #000; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff; overflow: hidden; }
  #stage { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: #000; }
  .frame { position: relative; height: 100%; aspect-ratio: 9 / 16; max-width: 100%; background: #000; overflow: hidden; }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; background: #000; transition: opacity .45s ease; }
  video.behind { opacity: 0; }
  .poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .overlay { position: absolute; inset: 0; display: none; flex-direction: column; align-items: center; justify-content: center;
             gap: 14px; padding: 24px; background: linear-gradient(0deg, rgba(0,0,0,.82), rgba(0,0,0,.35)); z-index: 5; text-align: center; }
  .overlay.show { display: flex; }
  .overlay h1 { font-size: clamp(20px, 5vw, 30px); font-weight: 800; line-height: 1.15; max-width: 92%; }
  .overlay p { font-size: 14px; opacity: .8; max-width: 90%; }
  .btns { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 420px; }
  button.choice, button.primary { font: inherit; font-weight: 700; border: 0; border-radius: 14px; padding: 15px 18px; cursor: pointer;
             background: rgba(255,255,255,.12); color: #fff; backdrop-filter: blur(6px); border: 1px solid rgba(255,255,255,.22); transition: transform .12s, background .12s; }
  button.choice:hover, button.primary:hover { background: rgba(255,255,255,.22); transform: translateY(-1px); }
  button.primary { background: #e11d48; border-color: #e11d48; display: inline-flex; align-items: center; gap: 8px; }
  button.primary:hover { background: #f43f5e; }
  .badge { position: absolute; top: 14px; left: 14px; z-index: 4; font-size: 10px; letter-spacing: .12em; text-transform: uppercase;
           background: rgba(0,0,0,.45); padding: 4px 9px; border-radius: 999px; backdrop-filter: blur(6px); opacity: .85; }
  .ctl { position: absolute; bottom: 14px; right: 14px; z-index: 6; display: flex; gap: 8px; }
  .ctl button { width: 40px; height: 40px; border-radius: 999px; border: 1px solid rgba(255,255,255,.22); background: rgba(0,0,0,.45);
           color: #fff; cursor: pointer; font-size: 17px; backdrop-filter: blur(6px); }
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
    <div class="badge" id="badge" style="display:none"></div>
    <div class="tapzone" id="tapzone" style="display:none"></div>
    <div class="ctl" id="ctl" style="display:none">
      <button id="btnSound" title="Sonido">🔊</button>
      <button id="btnFs" title="Pantalla completa">⛶</button>
    </div>
    <div class="overlay show" id="ovStart">
      <h1>${title}</h1>
      <p>Microdrama interactivo. Tú decides cómo sigue la historia.</p>
      <div class="btns"><button class="primary" id="btnStart">▶ Empezar</button></div>
    </div>
    <div class="overlay" id="ovDecision">
      <div class="btns" id="choiceBtns"></div>
    </div>
    <div class="overlay" id="ovEnd">
      <h1 id="endTitle">Fin</h1>
      <div class="btns"><button class="primary" id="btnRestart">↺ Volver a empezar</button></div>
    </div>
    <div class="credit">Hecho con Dedalo</div>
  </div>
</div>
<script>
const DATA = ${json};
${PLAYER_JS}
</script>
</body>
</html>`;
}

/** Reproductor en JS vanilla. Mantener en paralelo con PlayerViewCore (ver cabecera del archivo). */
const PLAYER_JS = String.raw`
(function () {
  var D = DATA;
  var vA = document.getElementById('vA'), vB = document.getElementById('vB');
  var poster = document.getElementById('poster'), badge = document.getElementById('badge');
  var ovStart = document.getElementById('ovStart'), ovDecision = document.getElementById('ovDecision'), ovEnd = document.getElementById('ovEnd');
  var choiceBtns = document.getElementById('choiceBtns'), endTitle = document.getElementById('endTitle');
  var ctl = document.getElementById('ctl'), tapzone = document.getElementById('tapzone');
  var btnSound = document.getElementById('btnSound'), btnFs = document.getElementById('btnFs');
  var frame = document.getElementById('frame');

  var vars = {}, curId = null, shotIdx = 0, active = 0, soundOn = true, holdTimer = null, cueHandler = null, decisionShown = false;

  // ── Motor (paralelo a PlayerViewCore) ──
  function initVars() { vars = {}; (D.variables || []).forEach(function (x) { vars[x.name] = Number(x.initial_value) || 0; }); }
  function applyEffect(effect) {
    if (!effect) return;
    effect.split(/[;,\n]/).forEach(function (part) {
      var m = part.trim().match(/^([A-Za-z_]\w*)\s*(\+=|-=|=)\s*(-?\d+(?:\.\d+)?)$/);
      if (!m) return;
      var name = m[1], op = m[2], n = Number(m[3]);
      if (!(name in vars)) vars[name] = 0;
      vars[name] = op === '+=' ? vars[name] + n : op === '-=' ? vars[name] - n : n;
    });
  }
  function evalCondition(cond) {
    if (!cond) return true;
    var m = cond.trim().match(/^([A-Za-z_]\w*)\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return true;
    var cur = vars[m[1]] != null ? vars[m[1]] : 0, val = Number(m[3]);
    switch (m[2]) { case '>=': return cur>=val; case '<=': return cur<=val; case '>': return cur>val;
      case '<': return cur<val; case '==': return cur===val; case '!=': return cur!==val; } return true;
  }
  function visibleChoices(node) { return (node.choices || []).filter(function (c) { return evalCondition(c.effect); }); }

  function activeVideo() { return active === 0 ? vA : vB; }
  function clearHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } }
  function clearCue() { if (cueHandler) { var v = activeVideo(); v.removeEventListener('timeupdate', cueHandler); cueHandler = null; } }
  function hideOverlays() { ovStart.classList.remove('show'); ovDecision.classList.remove('show'); ovEnd.classList.remove('show'); }

  function enter(id) {
    curId = id; shotIdx = 0; decisionShown = false;
    var node = D.nodes[id];
    if (!node) { return; }
    badge.style.display = ''; badge.textContent = node.code + (node.is_ending ? ' · final' : '');
    hideOverlays();
    // decision_cue 'start': mostramos la decisión al entrar (si hay 2+ opciones)
    if (node.decision_cue === 'start' && !node.is_ending && visibleChoices(node).length >= 2) { showDecision(node); return; }
    playShot(0);
  }

  function playShot(i) {
    clearHold(); clearCue();
    var node = D.nodes[curId]; if (!node) return;
    shotIdx = i;
    var shot = node.shots[i];
    if (!shot) { endOfNode(); return; }
    if (!shot.v) {
      // Hueco sin clip: muestra el fotograma ~2,5s y avanza (como en el player de React).
      if (shot.p && poster.tagName === 'IMG') poster.src = shot.p;
      holdTimer = setTimeout(function () { onShotEnded(); }, 2500);
      return;
    }
    var incoming = active === 0 ? 1 : 0;
    var el = incoming === 0 ? vA : vB;
    // Normalmente este buffer YA tiene el clip precargado (preloadNext); si no, lo carga ahora.
    if (el.src.indexOf(shot.v) === -1) { el.src = shot.v; el.load(); }
    try { el.currentTime = 0; } catch (e) {}
    el.muted = !soundOn;
    el.onended = onShotEnded;
    var go = function () {
      el.play().catch(function () {});
      setActive(incoming);        // funde el nuevo encima; a los ~520ms precarga el siguiente
      setupCue(node, el);
    };
    if (el.readyState >= 3) go();
    else el.addEventListener('canplay', go, { once: true });
  }

  // Precarga el SIGUIENTE clip en el buffer trasero mientras se reproduce el actual, para que el
  // cambio de plano sea un fundido instantáneo y sin stalls (la causa real del "corte" percibido).
  function preloadNext() {
    var node = D.nodes[curId]; if (!node) return;
    var next = node.shots[shotIdx + 1];
    if (!next || !next.v) return;
    var behind = active === 0 ? vB : vA;
    if (behind.src.indexOf(next.v) === -1) { behind.src = next.v; behind.load(); }
  }

  function setActive(idx) {
    active = idx;
    vA.classList.toggle('behind', idx !== 0);
    vB.classList.toggle('behind', idx !== 1);
    var behind = idx === 0 ? vB : vA;
    // Tras el fundido: pausa el buffer trasero y lo reutiliza para precargar el clip siguiente.
    setTimeout(function () { try { behind.pause(); } catch (e) {} preloadNext(); }, 520);
  }

  // decision_cue numérico: dispara la decisión en ese segundo del clip
  function setupCue(node, el) {
    clearCue();
    var cue = node.decision_cue;
    if (cue === 'end' || cue === 'start') return;
    var t = Number(cue); if (isNaN(t)) return;
    cueHandler = function () { if (el.currentTime >= t && !decisionShown) showDecision(node); };
    el.addEventListener('timeupdate', cueHandler);
  }

  function onShotEnded() {
    var node = D.nodes[curId]; if (!node) return;
    if (shotIdx + 1 < node.shots.length) { playShot(shotIdx + 1); return; }
    endOfNode();
  }

  function endOfNode() {
    var node = D.nodes[curId]; if (!node) return;
    var vis = visibleChoices(node);
    if (node.is_ending || vis.length === 0) { showEnding(node); return; }
    if (vis.length === 1) { choose(vis[0]); return; }      // flujo lineal: encadena sin overlay
    if ((node.decision_cue || 'end') === 'end') showDecision(node); // decisión real
  }

  function showDecision(node) {
    decisionShown = true;
    try { activeVideo().pause(); } catch (e) {}
    choiceBtns.innerHTML = '';
    visibleChoices(node).forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'choice';
      b.textContent = c.label || '…';
      b.onclick = function () { choose(c); };
      choiceBtns.appendChild(b);
    });
    hideOverlays(); ovDecision.classList.add('show');
  }

  function choose(c) {
    hideOverlays();
    applyEffect(c.effect);
    enter(c.to);
  }

  function showEnding(node) {
    clearHold(); clearCue();
    endTitle.textContent = node.ending_label || node.title || 'Fin';
    hideOverlays(); ovEnd.classList.add('show');
    badge.style.display = 'none';
  }

  function startStory() {
    initVars();
    ctl.style.display = 'flex'; tapzone.style.display = '';
    if (poster.tagName === 'IMG' || poster.id === 'poster') poster.style.display = 'none';
    enter(D.startId);
  }

  // ── Controles ──
  document.getElementById('btnStart').onclick = startStory;
  document.getElementById('btnRestart').onclick = startStory;
  btnSound.onclick = function () {
    soundOn = !soundOn; btnSound.textContent = soundOn ? '🔊' : '🔇';
    var v = activeVideo(); v.muted = !soundOn; if (soundOn) v.play().catch(function () {});
  };
  btnFs.onclick = function () {
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    else frame.requestFullscreen().catch(function () {});
  };
  // Tap para pausar/reanudar el clip (no durante decisión/fin)
  tapzone.onclick = function () {
    if (ovDecision.classList.contains('show') || ovEnd.classList.contains('show')) return;
    var v = activeVideo();
    if (v.paused) v.play().catch(function () {}); else v.pause();
  };
})();
`;
