// Tests de tools retiradas y de la tarjeta de muestras de voz. Ejecutar: node scripts/r2v-tests/retired-tools.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { forgetRetiredTools, RETIRED_TOOLS } = await import("@/lib/director/retired-tools");
const { parseVoiceDesignLinks, voicePickOptions } = await import("@/lib/voice-design");

assert.ok(RETIRED_TOOLS.generate_character_voice);

// Un tool_use retirado → nota de texto; su tool_result desaparece; los demás se conservan.
const msgs = [
  { role: "user", content: "Regenera la voz de Lucía" },
  { role: "assistant", content: [{ type: "text", text: "Lo lanzo" }, { type: "tool_use", id: "old", name: "generate_character_voice", input: {} }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "old", content: "Error: herramienta desconocida" }] },
  { role: "assistant", content: [{ type: "tool_use", id: "new", name: "design_character_voice", input: {} }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "new", content: "ok" }] },
];
const out = forgetRetiredTools(msgs);
const s = JSON.stringify(out);
assert.ok(!s.includes('"name":"generate_character_voice"'));
assert.ok(!s.includes('"tool_use_id":"old"'));
assert.ok(s.includes("herramienta antigua generate_character_voice"));
assert.ok(s.includes('"tool_use_id":"new"'));
assert.deepEqual(out.map((m) => m.role), ["user", "assistant", "user"]); // los dos de asistente se unen

// Enlaces del resultado → tarjeta con reproductor.
const text = "x\n\n[Muestra 1 de Ana](https://a.test/1.wav?s=1)\n[Muestra 2 de Ana](https://a.test/2.wav)\n[Muestra 3 de Ana](https://a.test/3.wav)\n\nYA están";
const parsed = parseVoiceDesignLinks(text)!;
assert.equal(parsed.name, "Ana");
assert.deepEqual(parsed.urls, ["https://a.test/1.wav?s=1", "https://a.test/2.wav", "https://a.test/3.wav"]);
const pick = voicePickOptions(parsed.name, parsed.urls);
assert.equal(pick.options.length, 5);
assert.equal(pick.options[0].label, "Muestra 1 de Ana");
assert.equal(pick.options[0].audio_url, "https://a.test/1.wav?s=1");
assert.equal(pick.options[3].audio_url, undefined);
assert.equal(parseVoiceDesignLinks("sin enlaces"), null);

console.log("retired-tools.test.ts OK");

// El chat no duplica reproductores: URL suelta que ya es destino de un enlace → se quita.
const { dedupeAudioUrls } = await import("@/lib/audio-links");
const u = "https://vulcanoai.s3.amazonaws.com/temp/a.wav?X=1&Sig=ab%2B";
const dup = `Aquí tienes:\n\n[Voz de Lucía, muestra 1](${u})\n${u}\n\n[Otra](https://x.test/b.mp3)`;
const fixed = dedupeAudioUrls(dup);
assert.equal(fixed.split(u).length - 1, 1);
assert.ok(fixed.includes("[Otra](https://x.test/b.mp3)"));
assert.equal(dedupeAudioUrls(`solo ${u}`), `solo ${u}`); // sin enlace: se deja
assert.equal(dedupeAudioUrls("[web](https://x.test/p) https://x.test/p"), "[web](https://x.test/p) https://x.test/p"); // no audio: se deja
console.log("dedupeAudioUrls OK");
