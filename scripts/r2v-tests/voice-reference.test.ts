// Tests de src/lib/voice-reference.ts y de su uso en el compilador. Ejecutar:
//   node --no-warnings scripts/r2v-tests/voice-reference.test.ts
// Sin red ni S3: el recorte real se prueba con un tono generado por ffmpeg en /tmp.
import { register } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./_alias-loader.mjs", import.meta.url);

const { chooseCutPoint, trimVoiceForReference, hasFreshReference, MAX_REFERENCE_SECONDS } = await import("@/lib/voice-reference");
const { compileShot, referenceAudioUrl } = await import("@/lib/r2v/compiler");
const { maria, beekeeper, node, makeShot, makeLine, makeGraph } = await import("./_fixtures");

// 1) Punto de corte: último silencio entre 4 y 8 s; sin silencios, 8; si ya es corta, entera.
assert.equal(chooseCutPoint(6.5, []), 6.5);
assert.equal(chooseCutPoint(18, []), 8);
assert.equal(chooseCutPoint(18, [2.1, 5.3, 7.4, 9.9]), 7.4);
assert.equal(chooseCutPoint(18, [1.0, 3.5]), 8, "un silencio antes de 4 s no sirve: corta en 8");

// 2) Recorte real con ffmpeg: 12 s de tono → ≤ 8 s; un audio de 5 s se devuelve tal cual.
{
  const dir = mkdtempSync(path.join(tmpdir(), "voiceref-test-"));
  try {
    const long = path.join(dir, "long.mp3");
    const short = path.join(dir, "short.mp3");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=12", long]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=5", short]);
    const a = await trimVoiceForReference(readFileSync(long));
    assert.ok(a.duration <= MAX_REFERENCE_SECONDS + 0.1 && a.duration >= MAX_REFERENCE_SECONDS - 0.5, `recorte de ${a.duration} s`);
    const shortBuf = readFileSync(short);
    const b = await trimVoiceForReference(shortBuf);
    assert.equal(b.buf, shortBuf, "un audio corto no se re-codifica");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 3) El recorte solo vale si salió de la muestra ACTUAL.
const SAMPLE = maria.voice!.sample_url!;
const fresh = { ...maria.voice, reference_url: "https://cdn.example.com/maria-ref.mp3", reference_duration_secs: 7.9, reference_source_url: SAMPLE };
assert.equal(hasFreshReference(fresh), true);
assert.equal(hasFreshReference({ ...fresh, reference_source_url: "https://cdn.example.com/otra.mp3" }), false);
assert.equal(referenceAudioUrl({ ...maria, voice: fresh }), "https://cdn.example.com/maria-ref.mp3");
assert.equal(referenceAudioUrl({ ...maria, voice: { ...fresh, reference_source_url: "x" } }), SAMPLE, "recorte de otra muestra → muestra completa");

// 4) Compilador: Seedance (Wiro) manda el recorte; si la suma pasa de 30 s, bloquea antes de gastar.
{
  const shot = makeShot({ id: "shot_ref", description: "@maria and @beekeeper talk.", audio_mode: "references" });
  const l1 = makeLine({ id: "r1", character_id: maria.id, text: "Hola." });
  const l2 = makeLine({ id: "r2", character_id: beekeeper.id, text: "Buenas." });
  const withRefs = (mariaSecs: number, beeSecs: number) => {
    const g = makeGraph({ shots: [shot], lines: [l1, l2] });
    g.characters = g.characters.map((c) =>
      c.id === maria.id
        ? { ...c, voice: { ...fresh, reference_duration_secs: mariaSecs } }
        : c.id === beekeeper.id
          ? { ...c, voice: { sample_url: "https://cdn.example.com/bee.mp3", reference_url: "https://cdn.example.com/bee-ref.mp3", reference_duration_secs: beeSecs, reference_source_url: "https://cdn.example.com/bee.mp3" } }
          : c,
    );
    return compileShot({ graph: g, node, shot, lines: [l1, l2], modelId: "seedance_25_vulcano_wiro" });
  };
  const ok = withRefs(7.9, 8);
  assert.deepEqual(ok.blockers, []);
  assert.deepEqual(ok.payload.reference_audios, ["https://cdn.example.com/maria-ref.mp3", "https://cdn.example.com/bee-ref.mp3"]);
  const over = withRefs(18, 19);
  assert.ok(over.blockers.some((b) => b.includes("suman 37.0 s")), JSON.stringify(over.blockers));
}

console.log("voice-reference.test.ts OK");
