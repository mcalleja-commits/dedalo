/**
 * Reproductor en JS vanilla del enlace para compartir (lo incrusta `export-html.ts` tras `const DATA = …`).
 *
 * Mantener en paralelo con src/components/studio/PlayerView.tsx (initVars / applyEffect / evalCondition y el
 * flujo de planos → decisión → rama). Si cambias esa lógica en el player de React, refléjalo aquí.
 *
 * Subtítulos (25-12-2026): el vídeo maestro va limpio, así que el reproductor los PINTA encima. Cada plano
 * puede llevar `s` = [[desde, hasta, texto], …] con los tiempos de SU vídeo; el overlay sigue al vídeo que
 * los trae (vA o vB, el activo tras el fundido) y se apaga en decisiones, finales y huecos.
 */
export const PLAYER_JS = String.raw`
(function () {
  var D = DATA, T = D.ui || {};
  var vA = document.getElementById('vA'), vB = document.getElementById('vB');
  var poster = document.getElementById('poster'), badge = document.getElementById('badge');
  var ovStart = document.getElementById('ovStart'), ovDecision = document.getElementById('ovDecision'), ovEnd = document.getElementById('ovEnd');
  var choiceBtns = document.getElementById('choiceBtns'), endTitle = document.getElementById('endTitle');
  var decisionPrompt = document.getElementById('decisionPrompt');
  var ctl = document.getElementById('ctl'), tapzone = document.getElementById('tapzone');
  var btnSound = document.getElementById('btnSound'), btnFs = document.getElementById('btnFs');
  var btnPrev = document.getElementById('btnPrev'), btnNext = document.getElementById('btnNext');
  var btnCc = document.getElementById('btnCc'), btnLang = document.getElementById('btnLang'), langMenu = document.getElementById('langMenu');
  var subsEl = document.getElementById('subs'), subsText = document.getElementById('subsText');
  var progress = document.getElementById('progress');
  var frame = document.getElementById('frame');

  var vars = {}, curId = null, shotIdx = 0, active = 0, soundOn = true, holdTimer = null, cueHandler = null, progHandler = null, decisionShown = false;
  // Subtítulos: vídeo que los trae, sus cues y el que se está viendo (-1 = ninguno; -2 = repintar).
  var subsOn = true, subVideo = null, subCues = null, subShown = -2, subsLoop = false;
  // Historial de capítulos recorridos para navegar con ⏮/⏭. varsHist[i] = variables al ENTRAR a history[i].
  var history = [], varsHist = [], pos = -1;
  function snapVars() { var o = {}; for (var k in vars) o[k] = vars[k]; return o; }
  function restoreVars(s) { vars = {}; for (var k in s) vars[k] = s[k]; }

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

  // ── Subtítulos superpuestos ──
  function setSubs(el, cues) { subVideo = el; subCues = cues && cues.length ? cues : null; subShown = -2; paintSubs(); }
  function clearSubs() { subVideo = null; subCues = null; subShown = -2; paintSubs(); }
  function paintSubs() {
    if (!subsEl) return;
    var idx = -1;
    if (subsOn && subCues && subVideo && !decisionShown) {
      var t = subVideo.currentTime;
      for (var i = 0; i < subCues.length; i++) { if (t >= subCues[i][0] && t < subCues[i][1]) { idx = i; break; } }
    }
    if (idx === subShown) return;
    subShown = idx;
    if (idx < 0) { subsEl.classList.remove('show'); subsText.textContent = ''; }
    else { subsText.textContent = subCues[idx][2]; subsEl.classList.add('show'); }
  }
  // Cada fotograma (timeupdate va a ~4 Hz y el subtítulo llegaría tarde). El navegador lo para en segundo plano.
  function subsTick() { paintSubs(); requestAnimationFrame(subsTick); }

  function enter(id) {
    curId = id; shotIdx = 0; decisionShown = false;
    var node = D.nodes[id];
    if (!node) { return; }
    badge.style.display = ''; badge.textContent = node.code + (node.is_ending ? ' · ' + (T.ending || 'final') : '');
    hideOverlays();
    renderProgress(node);
    updateNav();
    // decision_cue 'start': mostramos la decisión al entrar (si hay 2+ opciones)
    if (node.decision_cue === 'start' && !node.is_ending && visibleChoices(node).length >= 2) { showDecision(node); return; }
    playShot(0);
  }

  // ── Barra de progreso (un segmento clicable por plano) ──
  function renderProgress(node) {
    progress.innerHTML = '';
    var shots = node.shots || [];
    for (var i = 0; i < shots.length; i++) {
      (function (idx) {
        var seg = document.createElement('button');
        seg.className = 'seg';
        var bar = document.createElement('i'); var fill = document.createElement('b');
        bar.appendChild(fill); seg.appendChild(bar);
        seg.onclick = function () { if (!decisionShown) playShot(idx); };
        progress.appendChild(seg);
      })(i);
    }
    paintProgress(0);
    progress.classList.toggle('show', shots.length > 0);
  }
  // Pinta los rellenos según el plano actual y su avance (frac 0..1).
  function paintProgress(frac) {
    var segs = progress.children;
    for (var k = 0; k < segs.length; k++) {
      var fill = segs[k].firstChild.firstChild;
      fill.style.width = (k < shotIdx ? 100 : k === shotIdx ? Math.max(0, Math.min(1, frac)) * 100 : 0) + '%';
    }
  }
  function clearProgressCue() { if (progHandler) { var v = activeVideo(); v.removeEventListener('timeupdate', progHandler); progHandler = null; } }
  function setupProgress(el) {
    clearProgressCue();
    progHandler = function () { paintProgress(el.duration ? el.currentTime / el.duration : 0); };
    el.addEventListener('timeupdate', progHandler);
  }

  // Habilita/inhabilita ⏮ ⏭ según el historial y si el capítulo tiene salida.
  function updateNav() {
    var node = D.nodes[curId];
    var canPrev = pos > 0;
    var canNext = !!node && !node.is_ending && (visibleChoices(node).length >= 1 || pos < history.length - 1);
    btnPrev.disabled = !canPrev; btnPrev.style.opacity = canPrev ? '' : '.3';
    btnNext.disabled = !canNext; btnNext.style.opacity = canNext ? '' : '.3';
  }

  function playShot(i) {
    clearHold(); clearCue(); clearProgressCue(); clearSubs();
    var node = D.nodes[curId]; if (!node) return;
    shotIdx = i;
    paintProgress(0);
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
      setupProgress(el);          // anima el segmento de la barra de progreso
      setSubs(el, shot.s);        // los subtítulos siguen a ESTE vídeo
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
    clearProgressCue(); progress.classList.remove('show'); clearSubs();
    updateNav();
    if (decisionPrompt) { decisionPrompt.textContent = node.decision_prompt || ''; decisionPrompt.style.display = node.decision_prompt ? '' : 'none'; }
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
    // Trunca el camino "hacia delante" (si habíamos retrocedido) y registra el nuevo capítulo.
    history = history.slice(0, pos + 1); history.push(c.to);
    varsHist = varsHist.slice(0, pos + 1); varsHist.push(snapVars());
    pos = history.length - 1;
    enter(c.to);
  }

  // ── Navegación entre capítulos ──
  function prevChapter() {
    if (pos <= 0) return;
    pos -= 1;
    restoreVars(varsHist[pos] || {});
    enter(history[pos]);
  }
  // Si el capítulo actual es una DECISIÓN real, abrimos el overlay para que el usuario elija.
  // Si es lineal, encadena; si habíamos retrocedido, reproduce el capítulo ya recorrido.
  function nextChapter() {
    var node = D.nodes[curId]; if (!node || node.is_ending) return;
    var vis = visibleChoices(node);
    if (vis.length >= 2) { try { activeVideo().pause(); } catch (e) {} showDecision(node); return; }
    if (pos < history.length - 1) { pos += 1; restoreVars(varsHist[pos] || {}); enter(history[pos]); return; }
    if (vis.length === 1) { choose(vis[0]); }
  }

  function showEnding(node) {
    clearHold(); clearCue(); clearProgressCue(); clearSubs();
    progress.classList.remove('show');
    endTitle.textContent = node.ending_label || node.title || T.end || 'Fin';
    hideOverlays(); ovEnd.classList.add('show');
    badge.style.display = 'none';
    updateNav(); // ⏮ sigue activo para volver atrás
  }

  function startStory() {
    initVars();
    history = [D.startId]; varsHist = [snapVars()]; pos = 0;
    ctl.style.display = 'flex'; tapzone.style.display = '';
    if (poster.tagName === 'IMG' || poster.id === 'poster') poster.style.display = 'none';
    if (!subsLoop && subsEl) { subsLoop = true; requestAnimationFrame(subsTick); }
    enter(D.startId);
  }

  // ── Controles ──
  document.getElementById('btnStart').onclick = startStory;
  document.getElementById('btnRestart').onclick = startStory;
  btnPrev.onclick = prevChapter;
  btnNext.onclick = nextChapter;
  btnSound.onclick = function () {
    soundOn = !soundOn; btnSound.textContent = soundOn ? '🔊' : '🔇';
    var v = activeVideo(); v.muted = !soundOn; if (soundOn) v.play().catch(function () {});
  };
  btnFs.onclick = function () {
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    else frame.requestFullscreen().catch(function () {});
  };
  if (btnCc) btnCc.onclick = function () {
    subsOn = !subsOn; subShown = -2;
    btnCc.setAttribute('aria-pressed', subsOn ? 'true' : 'false'); btnCc.classList.toggle('off', !subsOn);
    paintSubs();
  };
  // Selector de idioma: abre la lista de enlaces a las páginas de los otros idiomas.
  if (btnLang && langMenu) {
    btnLang.onclick = function (e) {
      e.stopPropagation();
      langMenu.hidden = !langMenu.hidden; btnLang.setAttribute('aria-expanded', langMenu.hidden ? 'false' : 'true');
    };
    document.addEventListener('click', function (e) {
      if (!langMenu.hidden && !langMenu.contains(e.target)) { langMenu.hidden = true; btnLang.setAttribute('aria-expanded', 'false'); }
    });
  }
  // Tap para pausar/reanudar el clip (no durante decisión/fin)
  tapzone.onclick = function () {
    if (ovDecision.classList.contains('show') || ovEnd.classList.contains('show')) return;
    var v = activeVideo();
    if (v.paused) v.play().catch(function () {}); else v.pause();
  };
})();
`;
