// Exporta una serie a un HTML autónomo (un solo fichero) con la historia, las
// decisiones y la media (vídeo/voz) embebida en base64, para compartir y jugar
// sin servidor. Uso: node scripts/export-share.mjs <seriesId> <salida.html>
import fs from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const WANT_AVATARS = args.includes("--avatars");
const [SID, OUT] = args.filter((a) => !a.startsWith("--"));
if (!SID || !OUT) { console.error("uso: node scripts/export-share.mjs <seriesId> <salida.html> [--avatars]"); process.exit(1); }

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const db = JSON.parse(await fs.readFile(path.join(ROOT, ".data/db.json"), "utf8"));
const GEN = path.join(ROOT, "public/generated");

const mime = (p) => p.endsWith(".mp4") ? "video/mp4" : p.endsWith(".mp3") ? "audio/mpeg" : p.endsWith(".png") ? "image/png" : "application/octet-stream";
let embedded = 0, bytes = 0;
async function dataUri(url) {
  if (!url) return null;
  const rel = url.replace(/^\/generated\//, "");
  const file = path.join(GEN, rel);
  try {
    const buf = await fs.readFile(file);
    embedded++; bytes += buf.length;
    return `data:${mime(file)};base64,${buf.toString("base64")}`;
  } catch { return null; }
}

const series = db.series.find((s) => s.id === SID);
if (!series) { console.error("serie no encontrada:", SID); process.exit(1); }
const pick = (t) => db[t].filter((r) => r.series_id === SID);

const nodes = [];
for (const n of pick("nodes").sort((a, b) => a.code.localeCompare(b.code))) {
  nodes.push({
    id: n.id, code: n.code, title: n.title || "", summary: n.summary || "", script: n.script || "",
    is_start: !!n.is_start, is_ending: !!n.is_ending, ending_label: n.ending_label || "",
    clip: await dataUri(n.clip_video_url),
  });
}
const lines = [];
for (const l of pick("lines").sort((a, b) => a.order_index - b.order_index)) {
  lines.push({
    node_id: l.node_id, order_index: l.order_index, kind: l.kind, speaker: l.speaker || "",
    character_id: l.character_id || null, text: l.text || "", audio: await dataUri(l.audio_url),
  });
}
const characters = [];
for (const c of pick("characters")) {
  characters.push({ id: c.id, name: c.name, avatar: WANT_AVATARS ? await dataUri(c.avatar_clip_url) : null });
}
const DATA = {
  series: { title: series.title, logline: series.logline || "", genre: series.genre || "", tone: series.tone || "" },
  variables: pick("variables").map((v) => ({ name: v.name, initial_value: Number(v.initial_value ?? 0) || 0, description: v.description || "" })),
  characters,
  nodes, choices: pick("choices").sort((a, b) => a.order_index - b.order_index).map((c) => ({ from: c.from_node_id, to: c.to_node_id, label: c.label, effect: c.effect || "" })),
  lines,
};

const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${DATA.series.title} — Dédalo</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: #0a0a0c; color: #ededed; min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; padding: 16px; gap: 10px; overflow-x: hidden; }
  .vars { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; font-size: 11px; }
  .chip { border: 1px solid #2a2a30; background: #15151a; border-radius: 999px; padding: 2px 8px; }
  .chip b { color: #e3b23c; }
  .frame { position: relative; width: 100%; max-width: 420px; aspect-ratio: 9/16; max-height: calc(100dvh - 90px);
    background: #000; border: 1px solid #2a2a30; border-radius: 20px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.6);
    display: flex; flex-direction: column; }
  video.bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  video.inset { position: absolute; right: 12px; top: 48px; width: 78px; height: 112px; object-fit: cover; border-radius: 10px;
    border: 1px solid rgba(255,255,255,.22); box-shadow: 0 8px 24px rgba(0,0,0,.6); z-index: 5; display: none; }
  .scrim { position: absolute; inset: 0; background: linear-gradient(to top, rgba(0,0,0,.92) 0%, rgba(0,0,0,.15) 45%, rgba(0,0,0,.45) 100%); }
  .ui { position: relative; flex: 1; display: flex; flex-direction: column; padding: 18px; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .badge { background: rgba(0,0,0,.45); backdrop-filter: blur(4px); color: #e3b23c; font-size: 10px; letter-spacing: .12em;
    text-transform: uppercase; padding: 3px 8px; border-radius: 999px; }
  .cc { background: rgba(0,0,0,.45); border: 0; color: #cfcfcf; cursor: pointer; border-radius: 999px; padding: 4px 8px; font-size: 11px; }
  .spacer { flex: 1; }
  .title { text-align: center; font-size: 19px; font-weight: 700; margin-bottom: 12px; text-shadow: 0 2px 10px #000; }
  .sub { margin-bottom: 12px; min-height: 56px; }
  .subbox { background: rgba(0,0,0,.6); backdrop-filter: blur(6px); border-radius: 14px; padding: 10px 12px; text-align: center; }
  .sub .who { font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: #e3b23c; margin-bottom: 3px; }
  .sub .tx { font-size: 15px; line-height: 1.35; }
  .sub .tx.nar { font-style: italic; color: #e8e8e8; }
  .script { white-space: pre-wrap; font-size: 14px; line-height: 1.55; color: #e0e0e0; overflow-y: auto; flex: 1; padding-right: 4px;
    background: rgba(0,0,0,.35); border-radius: 12px; padding: 12px; }
  .choices { display: flex; flex-direction: column; gap: 8px; }
  button.choice { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; text-align: left;
    background: rgba(0,0,0,.6); border: 1px solid rgba(255,255,255,.14); color: #fff; border-radius: 14px; padding: 11px 14px;
    font-size: 14px; cursor: pointer; backdrop-filter: blur(6px); transition: .15s; }
  button.choice:hover { border-color: #e3b23c; background: rgba(0,0,0,.78); }
  button.choice .arrow { color: #8a8a8a; }
  .end { border: 1px solid rgba(190,140,255,.4); background: rgba(70,40,110,.5); border-radius: 14px; padding: 14px; text-align: center; backdrop-filter: blur(6px); }
  .end .lbl { color: #cbb0ff; font-weight: 700; font-size: 14px; }
  .start { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 8px; }
  .kicker { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: #e3b23c; }
  .big { font-size: 26px; font-weight: 800; line-height: 1.1; background: linear-gradient(90deg,#f0c27a,#e3b23c); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .logline { font-size: 13px; color: #b8b8b8; max-width: 300px; }
  .cta { margin-top: 14px; background: #e3b23c; color: #1a1500; border: 0; border-radius: 999px; padding: 11px 22px; font-weight: 700; font-size: 15px; cursor: pointer; }
  .cta:hover { filter: brightness(1.08); }
  .btn-ghost { background: transparent; border: 1px solid rgba(255,255,255,.3); color: #fff; border-radius: 999px; padding: 7px 16px; font-size: 12px; cursor: pointer; margin-top: 12px; }
  .crumbs { display: flex; flex-wrap: wrap; gap: 3px; justify-content: center; font-size: 10px; color: #777; max-width: 420px; }
  .foot { font-size: 10px; color: #555; }
</style>
</head>
<body>
  <div class="vars" id="vars"></div>
  <div class="frame">
    <video class="bg" id="bg" muted loop playsinline></video>
    <video class="inset" id="inset" muted loop playsinline></video>
    <div class="scrim"></div>
    <div class="ui" id="ui"></div>
  </div>
  <div class="crumbs" id="crumbs"></div>
  <div class="foot">Dédalo · microdrama interactivo</div>
  <audio id="audio"></audio>

<script>
const DATA = ${JSON.stringify(DATA)};
const byId = (id) => DATA.nodes.find(n => n.id === id);
const linesOf = (id) => DATA.lines.filter(l => l.node_id === id).sort((a,b)=>a.order_index-b.order_index);
const outOf = (id) => DATA.choices.filter(c => c.from === id).sort((a,b)=>a.order_index-b.order_index);
const charName = (cid, fallback) => (DATA.characters.find(c=>c.id===cid)||{}).name || fallback;

const audio = document.getElementById('audio');
const bg = document.getElementById('bg');
const ui = document.getElementById('ui');
const varsEl = document.getElementById('vars');
const crumbsEl = document.getElementById('crumbs');

let vars = {}, curId = null, path = [], playIdx = -1, showSubs = true;

function initVars(){ vars = {}; DATA.variables.forEach(v => vars[v.name] = v.initial_value); }
function applyEffect(eff){
  if(!eff) return;
  eff.split(/[;,\\n]/).forEach(part => {
    const m = part.trim().match(/^([A-Za-z_]\\w*)\\s*(\\+=|-=|=)\\s*(-?\\d+(?:\\.\\d+)?)$/);
    if(!m) return; const [,name,op,num]=m; const n=Number(num);
    if(!(name in vars)) vars[name]=0;
    vars[name] = op==='+=' ? vars[name]+n : op==='-=' ? vars[name]-n : n;
  });
}
function renderVars(){
  varsEl.innerHTML = curId ? Object.entries(vars).map(([k,v])=>'<span class="chip"><b>'+k+'</b> = '+v+'</span>').join('') : '';
}
function renderCrumbs(){
  crumbsEl.innerHTML = curId ? path.map((id,i)=>(i>0?' → ':'')+ (byId(id)||{}).code).join('') : '';
}

function stopAudio(){ try{audio.pause();}catch(e){} playIdx=-1; }
function playFrom(i){
  const list = linesOf(curId).filter(l=>l.audio);
  if(i>=list.length){ playIdx=-1; renderNode(); return; }
  const line = list[i];
  playIdx = linesOf(curId).indexOf(line);
  audio.src = line.audio;
  audio.play().catch(()=>{ playIdx=-1; renderNode(); });
  renderNode();
}
audio.onended = () => {
  const list = linesOf(curId).filter(l=>l.audio);
  const pos = list.indexOf(linesOf(curId)[playIdx]);
  playFrom(pos+1);
};

function start(){ initVars(); const s = DATA.nodes.find(n=>n.is_start)||DATA.nodes[0]; path=[s.id]; go(s.id); }
function go(id){ stopAudio(); curId=id; const n=byId(id);
  bg.src = n.clip || ''; bg.style.display = n.clip ? 'block':'none';
  if(n.clip){ bg.play().catch(()=>{}); }
  const auds = linesOf(id).filter(l=>l.audio);
  renderVars(); renderCrumbs(); renderNode();
  if(auds.length){ setTimeout(()=>playFrom(0), 400); }
}
function choose(to, eff){ applyEffect(eff); path.push(to); go(to); }

function renderNode(){
  const n = byId(curId);
  const ls = linesOf(curId);
  const outs = outOf(curId);
  const atEnd = n.is_ending || outs.length===0;
  const active = playIdx>=0 ? ls[playIdx] : null;
  // Inset de avatar hablante (lip-sync) para la línea de diálogo activa
  const inset = document.getElementById('inset');
  const av = (active && active.kind==='dialogue') ? ((DATA.characters.find(c=>c.id===active.character_id)||{}).avatar) : null;
  if(av){ if(inset.getAttribute('src')!==av){ inset.src=av; } inset.style.display='block'; inset.play().catch(()=>{}); }
  else { inset.style.display='none'; inset.removeAttribute('src'); }
  let h = '';
  h += '<div class="top"><span class="badge">'+n.code+(n.is_ending?' · final':'')+'</span>';
  if(ls.some(l=>l.audio)) h += '<button class="cc" onclick="toggleSubs()">'+(showSubs?'CC ✓':'CC')+'</button>';
  h += '</div><div class="spacer"></div>';

  if(ls.length){
    if(showSubs && active){
      h += '<div class="sub"><div class="subbox"><div class="who">'+(active.kind==='narration'?'narrador':(active.speaker||charName(active.character_id,'personaje')))+'</div>'+
           '<div class="tx '+(active.kind==='narration'?'nar':'')+'">'+esc(active.text)+'</div></div></div>';
    } else {
      h += '<div class="title">'+esc(n.title||n.ending_label||'')+'</div>';
    }
  } else {
    // Series de texto (sin media): guion o resumen
    const body = (n.script&&n.script.trim()) ? n.script : (n.summary||'');
    h += '<div class="title">'+esc(n.title||n.ending_label||'')+'</div><div class="script">'+esc(body)+'</div>';
  }

  h += '<div class="choices">';
  if(atEnd){
    h += '<div class="end"><div class="lbl">◆ '+esc(n.ending_label||'Fin del camino')+'</div>'+
         '<button class="btn-ghost" onclick="start()">↺ Volver a empezar</button></div>';
  } else {
    outs.forEach(c => { h += '<button class="choice" onclick="choose(\\''+c.to+'\\',\\''+jsEsc(c.effect)+'\\')"><span>'+esc(c.label)+'</span><span class="arrow">›</span></button>'; });
  }
  h += '</div>';
  ui.innerHTML = h;
  renderVars();
}
function toggleSubs(){ showSubs=!showSubs; renderNode(); }
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function jsEsc(s){ return String(s).replace(/\\\\/g,'\\\\\\\\').replace(/'/g,"\\\\'").replace(/\\n/g,' '); }

function renderStart(){
  curId=null; renderVars(); renderCrumbs();
  bg.src=''; bg.style.display='none';
  const inset0=document.getElementById('inset'); inset0.style.display='none'; inset0.removeAttribute('src');
  ui.innerHTML = '<div class="start"><div class="kicker">microdrama interactivo</div>'+
    '<div class="big">'+esc(DATA.series.title)+'</div>'+
    (DATA.series.logline?'<div class="logline">'+esc(DATA.series.logline)+'</div>':'')+
    '<button class="cta" onclick="start()">▶ Empezar</button></div>';
}
renderStart();
</script>
</body>
</html>`;

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, html, "utf8");
const mb = (n) => (n / 1048576).toFixed(1);
console.log(`OK → ${OUT}`);
console.log(`   serie: ${series.title} · nodos=${nodes.length} decisiones=${DATA.choices.length} lineas=${lines.length}`);
console.log(`   media embebida: ${embedded} ficheros (${mb(bytes)} MB) · HTML ${mb((await fs.stat(OUT)).size)} MB`);
