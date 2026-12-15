// Tests del registro de modelos R2V (src/lib/r2v/registry.ts). Ejecutar: node scripts/r2v-tests/registry.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { R2V_REGISTRY, getR2VModel, transportForModel, providerIdForTransport, findR2VEntryByNativeModel } = await import("@/lib/r2v/registry");

// Las 6 entradas pedidas existen.
const expectedIds = [
  "grok_imagine_video_15_xai_direct",
  "grok_imagine_video_15_vulcano",
  "minimax_h3_imagerouter",
  "seedance_25_imagerouter",
  "seedance_25_wiro_direct",
  "seedance_25_vulcano_wiro",
];
for (const id of expectedIds) {
  assert.ok(R2V_REGISTRY[id], `falta la entrada ${id} en R2V_REGISTRY`);
  assert.equal(getR2VModel(id)?.id, id);
}

// Modelo sin soporte R2V (el NON-lite base de Vulcano): no existe, no lanza.
assert.equal(getR2VModel("grok_imagine_video_15"), null);
// Lite tampoco (contradicción entre tool y guía, ver registry.ts).
assert.equal(getR2VModel("grok_imagine_video_15_lite"), null);

// findR2VEntryByNativeModel: encuentra la entrada Vulcano para el modelo nativo "grok_imagine_video_15".
const foundGrok = findR2VEntryByNativeModel({ provider: "grok", model: "grok_imagine_video_15" });
assert.ok(foundGrok, "debe encontrar una entrada para grok_imagine_video_15");
assert.equal(foundGrok.id, "grok_imagine_video_15_vulcano", "por defecto debe ser la entrada vulcano");

// Grok: xai_direct <-> vulcano_grok según DEDALO_R2V_TRANSPORT.
const xaiDirect = getR2VModel("grok_imagine_video_15_xai_direct")!;
const vulcanoGrok = getR2VModel("grok_imagine_video_15_vulcano")!;
delete process.env.DEDALO_R2V_TRANSPORT; // por defecto: "vulcano"
assert.equal(transportForModel(xaiDirect), "vulcano_grok", "sin env, xai_direct debe preferir vulcano_grok");
assert.equal(transportForModel(vulcanoGrok), "vulcano_grok");
process.env.DEDALO_R2V_TRANSPORT = "direct";
assert.equal(transportForModel(xaiDirect), "xai_direct");
assert.equal(transportForModel(vulcanoGrok), "xai_direct", "con env=direct, vulcano_grok debe caer a xai_direct");
delete process.env.DEDALO_R2V_TRANSPORT;

// ImageRouter: única entrada registrada, también ignora la variable de entorno.
const minimax = getR2VModel("minimax_h3_imagerouter")!;
process.env.DEDALO_R2V_TRANSPORT = "direct";
assert.equal(transportForModel(minimax), "imagerouter");
delete process.env.DEDALO_R2V_TRANSPORT;

// Seedance 2.5 reference: wiro_direct <-> vulcano_wiro según DEDALO_R2V_TRANSPORT.
const wiroDirect = getR2VModel("seedance_25_wiro_direct")!;
const vulcanoWiro = getR2VModel("seedance_25_vulcano_wiro")!;
delete process.env.DEDALO_R2V_TRANSPORT; // por defecto: "vulcano"
assert.equal(transportForModel(wiroDirect), "vulcano_wiro", "sin env, el modelo wiro_direct debe preferir vulcano_wiro");
assert.equal(transportForModel(vulcanoWiro), "vulcano_wiro");
process.env.DEDALO_R2V_TRANSPORT = "direct";
assert.equal(transportForModel(wiroDirect), "wiro_direct");
assert.equal(transportForModel(vulcanoWiro), "wiro_direct", "con env=direct, el modelo vulcano_wiro debe caer a wiro_direct");
delete process.env.DEDALO_R2V_TRANSPORT;

// providerIdForTransport: mapeo a los ids de proveedor que usa CharacterVoice.voice_ids.
assert.equal(providerIdForTransport("xai_direct"), "xai");
assert.equal(providerIdForTransport("vulcano_grok"), "xai");
assert.equal(providerIdForTransport("imagerouter"), "imagerouter");
assert.equal(providerIdForTransport("wiro_direct"), "wiro");
assert.equal(providerIdForTransport("vulcano_wiro"), "wiro");

console.log("registry.test.ts OK");
