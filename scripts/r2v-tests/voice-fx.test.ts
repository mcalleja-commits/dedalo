// Efecto de voz por frase (src/lib/voice-fx.ts): por radio, teléfono… solo en esa frase. Ejecutar:
//   node --no-warnings scripts/r2v-tests/voice-fx.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);

const FX = await import("@/lib/voice-fx");

// Frase para el prompt del clip: vacía sin efecto; con efecto, deja claro que es solo esta frase.
assert.equal(FX.voiceFxPhrase(null), "");
assert.match(FX.voiceFxPhrase("radio"), /two-way radio/);
assert.match(FX.voiceFxPhrase("phone"), /only this line/);

// Etiquetas y validación.
assert.equal(FX.VOICE_FX_LABEL.phone, "Por teléfono");
assert.equal(FX.isVoiceFx("walkie"), true);
assert.equal(FX.isVoiceFx("robot"), false);
assert.equal(FX.voiceFxFilter(null), null);

// Todos los filtros FFmpeg funcionan de verdad (si hay ffmpeg en la máquina).
let hasFfmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  hasFfmpeg = false;
}
if (hasFfmpeg) {
  const dir = mkdtempSync(path.join(tmpdir(), "voicefx-"));
  try {
    const src = path.join(dir, "in.wav");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-ar", "48000", src]);
    for (const fx of FX.VOICE_FX) {
      const f = FX.voiceFxFilter(fx)!;
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", src, "-af", `aresample=48000,${f}`, path.join(dir, `${fx}.wav`)]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`voice-fx: OK${hasFfmpeg ? " (filtros FFmpeg probados)" : " (sin ffmpeg: filtros no probados)"}`);
