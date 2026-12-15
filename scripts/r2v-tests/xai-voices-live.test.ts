// Tests del catálogo vivo de voces de Grok (src/lib/voices-xai-live.ts) y del ranking sobre él.
// Ejecutar: node scripts/r2v-tests/xai-voices-live.test.ts — sin red: el fetcher es falso.
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { mergeXaiCatalog, getXaiVoicesLive, toApiCatalog } = await import("@/lib/voices-xai-live");
const { XAI_VOICES } = await import("@/lib/voices-xai");
const { rankXaiVoices } = await import("@/lib/voice-xai-match");

// 1. Cruce: conocidas → voices; nueva → unclassified; la que falta → retirada.
const remote = XAI_VOICES.filter((v) => v.voice_id !== "zenith").map((v) => ({ id: v.voice_id, name: v.name }));
remote.push({ id: "nova2027", name: "Nova" });
const merged = mergeXaiCatalog(remote);
assert.equal(merged.voices.length, 27);
assert.ok(!merged.voices.some((v) => v.voice_id === "zenith"));
assert.deepEqual(merged.retired, ["zenith"]);
assert.deepEqual(merged.unclassified, [{ voice_id: "nova2027", name: "Nova" }]);
assert.equal(typeof merged.voices[0].previewUrl, "function");

// 2. Con fetcher que funciona → source vulcano; la API serializa ids (sin funciones).
const ok = await getXaiVoicesLive({ fetcher: async () => remote, noCache: true });
assert.equal(ok.source, "vulcano");
const api = JSON.parse(JSON.stringify(toApiCatalog(ok)));
assert.equal(api.voice_ids.length, 27);
assert.equal(api.unclassified[0].voice_id, "nova2027");

// 3. Fallback: error, lista vacía o timeout → estático completo.
const failed = await getXaiVoicesLive({ fetcher: async () => { throw new Error("caído"); }, noCache: true });
assert.equal(failed.source, "static");
assert.equal(failed.voices.length, XAI_VOICES.length);
const empty = await getXaiVoicesLive({ fetcher: async () => [], noCache: true });
assert.equal(empty.source, "static");
const t0 = Date.now();
const slow = await getXaiVoicesLive({ fetcher: () => new Promise(() => {}), noCache: true });
assert.equal(slow.source, "static");
assert.ok(Date.now() - t0 < 7000, "el timeout debe cortar en ~5 s");

// 4. Ranking sobre el catálogo vivo: filtra por sexo y ordena la lista COMPLETA.
const women = rankXaiVoices({ gender: "female", description: "niña de 9 años, voz aguda", voices: ok.voices });
assert.equal(women.length, ok.voices.filter((v) => v.gender === "female").length);
assert.ok(women.every((r) => r.voice.gender === "female"));
const men = rankXaiVoices({ gender: "male", description: "anciano, voz grave y pausada", voices: ok.voices });
assert.ok(men.every((r) => r.voice.gender === "male"));
assert.ok(!men.some((r) => r.voice.voice_id === "zenith"), "las retiradas no se proponen");
assert.equal(men[0].voice.pitch, "grave");

console.log("xai-voices-live.test.ts OK");
