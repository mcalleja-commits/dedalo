// Revisión automática de tomas (clip-qa.ts: voz cortada al final, parada de la escena) y fotograma del plano
// anterior como referencia de continuidad en los cortes (compiler.ts, continuity-check.ts). Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/take-review-auto.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TakeReview } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;
delete process.env.DEDALO_AUTO_TAKE_REVIEW;

const { detectSpeechCutAtEnd, detectVoiceMismatch, sceneStopFor, autoTakeReviewMode, strictGenerationOrder } = await import("@/lib/clip-qa");
const { cutContinuityFrame } = await import("@/lib/continuity-check");
const { compileShot } = await import("@/lib/r2v/compiler");
const { makeGraph, makeShot, makeLine, maria, beekeeper, node } = await import("./_fixtures");

// Voz cortada: un tono en la banda de voz hasta el último instante → bloqueo; si termina 1 s antes → nada.
{
  const dir = mkdtempSync(join(tmpdir(), "dedalo-speechcut-"));
  const cut = join(dir, "cut.wav");
  const ok = join(dir, "ok.wav");
  const hum = join(dir, "hum.wav");
  // La voz sube y baja (tremolo de 8 Hz); un zumbido continuo no.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=700:duration=4", "-af", "volume=0.5,tremolo=f=8:d=0.95", cut]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=700:duration=3", "-af", "volume=0.5,tremolo=f=8:d=0.95,apad=pad_dur=1", ok]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=700:duration=4", "-af", "volume=0.4", hum]);
  const g = makeGraph();
  const line = makeLine({ shot_id: "shot_1", character_id: maria.id, text: "Procedo a detener." });
  const f = await detectSpeechCutAtEnd(cut, [line], g, 4);
  assert.equal(f?.kind, "speech_cut");
  assert.equal(f?.severity, "blocker");
  assert.equal(await detectSpeechCutAtEnd(ok, [line], g, 4), null);
  assert.equal(await detectSpeechCutAtEnd(hum, [line], g, 4), null, "un zumbido continuo (≈ −29 dB, sin subidas ni bajadas) no es voz");
  assert.equal(await detectSpeechCutAtEnd(cut, [], g, 4), null, "sin frases no se comprueba");
}

// Voz cambiada: la frase del apicultor suena con el tono de Maria (110 Hz frente a sus 230 Hz) → bloqueo solo en ella.
{
  const dir = mkdtempSync(join(tmpdir(), "dedalo-voicemix-"));
  const tone = (hz: number, secs: number, file: string) =>
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=${secs}`, "-af", "volume=0.5", file]);
  const low = join(dir, "low.wav"), high = join(dir, "high.wav"), mixed = join(dir, "mixed.wav"), right = join(dir, "right.wav");
  tone(110, 8, low);
  tone(230, 8, high);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=110:duration=6", "-af", "volume=0.5", mixed]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=110:duration=3", "-f", "lavfi", "-i", "sine=frequency=230:duration=3", "-filter_complex", "[0][1]concat=n=2:v=0:a=1,volume=0.5", right]);
  const g = makeGraph({
    characters: [
      { ...maria, voice: { ...maria.voice, reference_url: low } },
      { ...beekeeper, voice: { ...beekeeper.voice, reference_url: high } },
    ] as never,
  });
  const shot = makeShot({
    id: "shot_vm", duration_seconds: 6,
    timeline: [
      { from: 0, to: 3, action: "@maria dice su frase." },
      { from: 3, to: 6, action: "@beekeeper dice su frase." },
    ],
  });
  const lines = [
    makeLine({ id: "l1", shot_id: "shot_vm", order_index: 0, character_id: maria.id, text: "Hola, buenas." }),
    makeLine({ id: "l2", shot_id: "shot_vm", order_index: 1, character_id: beekeeper.id, text: "Buenas tardes." }),
  ];
  const f = await detectVoiceMismatch(mixed, shot, lines, g);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].kind, "voice_mismatch");
  assert.match(f[0].message, /Beekeeper/);
  assert.deepEqual(await detectVoiceMismatch(right, shot, lines, g), [], "cada frase con su voz");
  assert.deepEqual(await detectVoiceMismatch(mixed, shot, [lines[0]], g), [], "con un solo personaje no se compara");
}

// Parada de la escena: el anterior con «retake» en su clip actual para al siguiente; aprobado, no.
{
  const review = (url: string, verdict: TakeReview["verdict"]): TakeReview => ({
    clip_url: url, attempt: 1, verdict, findings: verdict === "retake" ? [{ severity: "blocker", kind: "speech_cut", message: "Voz cortada." }] : [],
    diagnosis: null, frames: [], model: null, cost_usd: 0, checked_at: "2026-12-24T00:00:00Z",
  });
  const a = makeShot({ id: "a", order_index: 0, scene_id: "S1", clip_video_url: "https://x/a.mp4", take_reviews: [review("https://x/a.mp4", "retake")] });
  const b = makeShot({ id: "b", order_index: 1, scene_id: "S1", transition: "cut" });
  const g = makeGraph({ shots: [a, b] });
  assert.match(sceneStopFor(b, g) ?? "", /Escena parada/);
  assert.equal(sceneStopFor(b, makeGraph({ shots: [{ ...a, approved_at: "2026-12-24T00:00:00Z" }, b] })), null, "aprobado: sigue");
  assert.equal(sceneStopFor(b, makeGraph({ shots: [{ ...a, clip_video_url: "https://x/a2.mp4" }, b] })), null, "la revisión era de otro clip");
  const b2 = { ...b, scene_id: "S2" };
  assert.equal(sceneStopFor(b2, makeGraph({ shots: [a, b2] })), null, "otra escena (by_scene)");
  assert.match(sceneStopFor(b2, makeGraph({ shots: [a, b2] }), { strict: true }) ?? "", /Escena parada/, "otra escena, orden estricto: también para");
  // El anterior pendiente de rehacer: su revisión vieja no cuenta; se para hasta que se rehaga (o se apruebe).
  const staleOk = { ...a, clip_stale: true, take_reviews: [review("https://x/a.mp4", "ok")] };
  assert.match(sceneStopFor(b, makeGraph({ shots: [staleOk, b] })) ?? "", /pendiente de rehacer/);
  assert.equal(sceneStopFor(b, makeGraph({ shots: [{ ...staleOk, approved_at: "2026-12-24T00:00:00Z" }, b] })), null, "pendiente pero aprobado: sigue");
  // Orden estricto: sin clip en el anterior no se rueda el siguiente; por escenas, sí.
  const noClip = { ...a, clip_video_url: null, take_reviews: [] };
  assert.match(sceneStopFor(b, makeGraph({ shots: [noClip, b] }), { strict: true }) ?? "", /aún no tiene clip/);
  assert.equal(sceneStopFor(b, makeGraph({ shots: [noClip, b] })), null);
  assert.equal(strictGenerationOrder(null), true, "estricto por defecto");
  assert.equal(strictGenerationOrder({ generation_order: "by_scene" }), false);
  assert.equal(autoTakeReviewMode(g), "vision");
}

// Fotograma de continuidad en un corte de la misma escena: por defecto sí (salvo "off"); va la ÚLTIMA imagen.
{
  const FRAME = "https://x/a-last.jpg";
  const a = makeShot({ id: "a", order_index: 0, scene_id: "S1", last_frame_url: FRAME, clip_video_url: "https://x/a.mp4" });
  const b = makeShot({ id: "b", order_index: 1, scene_id: "S1", transition: "cut", description: "@maria se gira hacia la puerta." });
  const on = makeGraph({ shots: [a, b] });
  const ref = cutContinuityFrame(b, on);
  assert.equal(ref?.url, FRAME, "activado por defecto");
  const withPs = (ps: object) => makeGraph({ shots: [a, b], series: { ...on.series, production_settings: { ...(on.series.production_settings as object), ...ps } as never } });
  assert.equal(cutContinuityFrame(b, withPs({ continuity_frame: "off" })), null, "off lo apaga");
  assert.equal(cutContinuityFrame(b, withPs({ continuity_frame: "off", continuity_frame_shot_ids: ["b"] }))?.url, FRAME, "off, pero el plano está en la lista");
  assert.equal(cutContinuityFrame({ ...b, scene_id: "S2" }, makeGraph({ shots: [a, { ...b, scene_id: "S2" }] })), null, "escena nueva: sin fotograma");
  assert.equal(cutContinuityFrame({ ...b, transition: "continue" }, on), null, "en un continue ya va como primer fotograma");

  const compiled = compileShot({ graph: on, node, shot: b, lines: [], modelId: "seedance_25_vulcano_wiro", cutFrame: { url: FRAME, observed: "Left to right: Maria." } });
  const images = compiled.payload.reference_images as string[];
  assert.equal(images[images.length - 1], FRAME, "el fotograma va el último");
  assert.match(compiled.prompt, new RegExp(`\\[Image ${images.length}\\] is the LAST FRAME OF THE PREVIOUS SHOT`));
  assert.match(compiled.prompt, /Right before this camera cut/);
  const plain = compileShot({ graph: on, node, shot: b, lines: [], modelId: "seedance_25_vulcano_wiro" });
  assert.ok(!plain.prompt.includes("LAST FRAME OF THE PREVIOUS SHOT"));
}

console.log("take-review-auto.test.ts OK");
