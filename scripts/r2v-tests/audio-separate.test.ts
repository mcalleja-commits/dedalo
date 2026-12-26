/**
 * Fondo sin voz y golpes bajo la voz (src/lib/audio/separate.ts), con señales sintéticas:
 * - «voz»: armónicos de 180 Hz con trémolo de sílabas entre 0,5 y 3,0 s;
 * - «fondo»: ruido rosa suave continuo y, en la prueba con golpes, martillazos (ráfagas agudas) a 1,06 s (voz en su pico), 2,4 s (voz media) y 1,2 s (voz casi muda).
 * La «voz aislada» es la voz exacta (en la realidad no está en fase: por eso la resta es espectral).
 */
import { register } from "node:module";
register("./_alias-loader.mjs", import.meta.url);
import assert from "node:assert/strict";
const S = await import("@/lib/audio/separate");

const SR = S.SEPARATE_SR;
const DUR = 4;
const n = SR * DUR;
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

function voiceSignal(): Float32Array {
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (t < 0.5 || t > 3.0) continue;
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t); // sílabas
    let x = 0;
    for (let h = 1; h <= 12; h++) x += Math.sin(2 * Math.PI * 180 * h * t) / h;
    v[i] = 0.12 * env * x;
  }
  return v;
}

function background(withHits: boolean): Float32Array {
  const b = new Float32Array(n);
  let p = 0;
  for (let i = 0; i < n; i++) {
    p = 0.97 * p + 0.03 * rnd();
    b[i] = 0.01 * p;
  }
  if (withHits) {
    for (const at of [1.06, 1.2, 2.4]) {
      const s0 = Math.round(at * SR);
      for (let i = 0; i < Math.round(0.12 * SR); i++) {
        const t = i / SR;
        b[s0 + i] += 0.6 * Math.exp(-t * 40) * (Math.sin(2 * Math.PI * 3100 * t) + 0.6 * Math.sin(2 * Math.PI * 5300 * t) + 0.4 * rnd());
      }
    }
  }
  return b;
}

const voice = voiceSignal();
for (const withHits of [false, true]) {
  const bg = background(withHits);
  const mix = [0, 1].map(() => Float32Array.from(voice, (v, i) => v + bg[i]));
  const r = S.separateBackground(mix, voice);

  // Habla medida en la voz aislada: 0,5-3,0 s (con la tolerancia de una trama y el trémolo).
  const w = r.speechWindows;
  assert.ok(w.length >= 1, "hay habla");
  assert.ok(Math.abs(w[0][0] - 0.5) < 0.12, `empieza en ~0,5 s (${w[0][0]})`);
  assert.ok(Math.abs(w[w.length - 1][1] - 3.0) < 0.15, `acaba en ~3,0 s (${w[w.length - 1][1]})`);

  // La voz desaparece del fondo: en un tramo de habla sin golpes, el fondo queda muy por debajo de la voz.
  const vLevel = S.bandLevelDb(voice, 0.55, 1.0);
  const bLevel = S.bandLevelDb(r.background[0], 0.55, 1.0);
  assert.ok(vLevel - bLevel > 25, `voz ${vLevel.toFixed(1)} dB vs fondo ${bLevel.toFixed(1)} dB`);

  if (!withHits) {
    assert.deepEqual(r.events, [], "sin golpes: ninguno detectado");
  } else {
    const ats = r.events.map((e) => e.at);
    // Golpes bajo la voz: se detectan (el doblaje los repone).
    assert.ok(ats.some((a) => Math.abs(a - 1.06) < 0.08), `golpe a 1,06 s (${JSON.stringify(ats)})`);
    assert.ok(ats.some((a) => Math.abs(a - 2.4) < 0.08), `golpe a 2,4 s (${JSON.stringify(ats)})`);
    assert.ok(r.events.length <= 4, `sin golpes de más (${JSON.stringify(ats)})`);
    // En un silencio de la voz la puerta selectiva no actúa: el golpe de 1,2 s SIGUE en el fondo.
    const hit = S.bandLevelDb(r.background[0], 1.2, 1.26);
    assert.ok(hit > bLevel + 10, `el golpe de 1,2 s sigue en el fondo (${hit.toFixed(1)} dB)`);
  }
}

// Tramos desde tramas: une huecos < 0,25 s.
assert.deepEqual(S.framesToWindows([false, true, true, false, true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, true]).length, 2);

console.log("audio-separate.test.ts OK");
