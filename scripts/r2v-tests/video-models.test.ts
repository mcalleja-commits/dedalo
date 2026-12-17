// Tests de la lista blanca de modelos de vídeo (src/config/video-models.json + src/lib/models/video-source.ts).
// Ejecutar: node --no-warnings scripts/r2v-tests/video-models.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { listJsonVideoProviders, getJsonVideoCapabilities, getVideoModelSource } = await import("@/lib/models/video-source");
const { getR2VModel, findR2VEntryByNativeModel } = await import("@/lib/r2v/registry");

// 1) Fuente: json por defecto; vulcano solo si se pide.
delete process.env.DEDALO_VIDEO_MODEL_SOURCE;
assert.equal(getVideoModelSource(), "json");
process.env.DEDALO_VIDEO_MODEL_SOURCE = "vulcano";
assert.equal(getVideoModelSource(), "vulcano");
process.env.DEDALO_VIDEO_MODEL_SOURCE = "otra-cosa";
assert.equal(getVideoModelSource(), "json", "un valor desconocido cae a json");
delete process.env.DEDALO_VIDEO_MODEL_SOURCE;

// 2) Proveedores de la lista blanca, en orden, y el modelo por defecto de cada uno (el primero).
const providers = listJsonVideoProviders();
assert.deepEqual(providers.map((p) => p.provider), ["grok", "wiroai", "openrouter"]);
assert.equal(providers[0].models[0].model, "grok_imagine_video_15");
assert.equal(providers[1].models[0].model, "bytedance/seedance-2-5-reference");
assert.equal(providers[2].models[0].model, "bytedance/seedance-2.5");

// 3) Coherencia de cada modelo.
const SENDABLE_RATIOS = new Set(["1:1", "9:16", "16:9", "3:4", "4:3", "2:3", "3:2"]); // normalizeRatio (providers/vulcano)
for (const p of providers) {
  const ids = new Set<string>();
  for (const m of p.models) {
    const where = `${p.provider}/${m.model}`;
    assert.ok(!ids.has(m.model), `${where} repetido`);
    ids.add(m.model);
    assert.ok(m.durations.min >= 1 && m.durations.min <= m.durations.max, `${where}: duraciones ${JSON.stringify(m.durations)}`);
    assert.ok(m.ratios.length > 0 && m.ratios.every((r) => SENDABLE_RATIOS.has(r)), `${where}: ratio que Dedalo no sabe enviar en ${m.ratios}`);
    assert.ok(m.ratios.includes("9:16"), `${where}: Dedalo es vertical, debe admitir 9:16`);
    assert.ok(m.resolutions.length > 0, `${where}: sin resoluciones`);
    assert.ok(m.sources.length > 0, `${where}: sin fuente documentada`);
    // r2v_entry debe existir en el registro y apuntar al MISMO proveedor/modelo.
    if (m.r2v_entry) {
      const entry = getR2VModel(m.r2v_entry);
      assert.ok(entry, `${where}: r2v_entry ${m.r2v_entry} no existe`);
      const resolved = findR2VEntryByNativeModel({ provider: p.provider, model: m.model });
      assert.ok(resolved, `${where}: el registro no resuelve este modelo`);
    }
    // Lo verificado en Dedalo compila referencias (es lo que probamos), salvo un modelo SIN referencias
    // (Kling 4.5 Preview), que va por la ruta de fotograma compuesto.
    if (m.verified) assert.ok(m.r2v_entry || !m.references, `${where}: verified sin r2v_entry`);
    // Un modelo con referencias en la lista blanca debe tener su entrada R2V (si no, se mandaría sin ellas).
    if (m.references?.images) assert.ok(m.r2v_entry, `${where}: anuncia referencias pero no tiene r2v_entry`);
  }
}

// 4) Conversión a ModelCapabilities: los routers llevan su alias de Vulcano y el modelo real en router_model.
const caps = getJsonVideoCapabilities();
const grok = caps[0].models[0];
assert.equal(grok.vulcano_model, "grok_imagine_video_15");
assert.equal(grok.router_model, undefined);
assert.equal(grok.cost_per_second, 0.08);
const wiro = caps[1].models[0];
assert.equal(wiro.vulcano_provider, "wiroai");
assert.equal(wiro.vulcano_model, "wiroai_dynamic");
assert.equal(wiro.router_model, "bytedance/seedance-2-5-reference");
assert.ok(wiro.generation_modes.includes("r2v"));
assert.equal(wiro.r2v, true);
const or = caps[2].models[0];
assert.equal(or.vulcano_model, "openrouter_dynamic");
assert.equal(or.router_model, "bytedance/seedance-2.5");

console.log("video-models.test.ts OK");
