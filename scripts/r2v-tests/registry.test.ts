// Tests del registro de modelos R2V (src/lib/r2v/registry.ts). Ejecutar: node scripts/r2v-tests/registry.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { R2V_REGISTRY, getR2VModel, transportForModel, providerIdForTransport } = await import("@/lib/r2v/registry");

// Las 5 entradas pedidas existen.
const expectedIds = [
  "grok_imagine_video_15_xai_direct",
  "minimax_h3_imagerouter",
  "seedance_25_imagerouter",
  "seedance_25_wiro_direct",
  "seedance_25_vulcano_wiro",
];
for (const id of expectedIds) {
  assert.ok(R2V_REGISTRY[id], `falta la entrada ${id} en R2V_REGISTRY`);
  assert.equal(getR2VModel(id)?.id, id);
}

// Modelo sin soporte R2V: no existe, no lanza.
assert.equal(getR2VModel("grok_imagine_video_15"), null);

// xAI directo: ignora la variable de entorno, siempre "xai_direct".
const xai = getR2VModel("grok_imagine_video_15_xai_direct")!;
delete process.env.DEDALO_R2V_TRANSPORT;
assert.equal(transportForModel(xai), "xai_direct");
process.env.DEDALO_R2V_TRANSPORT = "direct";
assert.equal(transportForModel(xai), "xai_direct");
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
assert.equal(providerIdForTransport("imagerouter"), "imagerouter");
assert.equal(providerIdForTransport("wiro_direct"), "wiro");
assert.equal(providerIdForTransport("vulcano_wiro"), "wiro");

console.log("registry.test.ts OK");
