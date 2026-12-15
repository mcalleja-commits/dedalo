// Tests de src/lib/r2v/validator.ts. Ejecutar: node scripts/r2v-tests/validator.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { checkVoiceReferences, planShotReferences } = await import("@/lib/r2v/validator");
const { maria, beekeeper, sinVoz, node, makeShot, makeGraph } = await import("./_fixtures");

// ── checkVoiceReferences ────────────────────────────────────────────────────

// Modelo sin regla de audio (ImageRouter, en esta primera versión): nunca falla, pero avisa que no
// se puede adjuntar referencia (cae a describir la voz en texto, nunca en silencio).
{
  const r = checkVoiceReferences({ modelId: "seedance_25_imagerouter", speakers: [maria] });
  assert.equal(r.modelAcceptsAudioRefs, false);
  assert.equal(r.ok, false);
  assert.equal(r.issues[0]?.reason, "model_no_audio_refs");
}

// Sin hablantes: ok=true aunque el modelo no tenga reglas de audio (nada que comprobar).
{
  const r = checkVoiceReferences({ modelId: "seedance_25_imagerouter", speakers: [] });
  assert.equal(r.ok, true);
}

// xAI (voice_id): Maria tiene voice_ids.xai → ok. El "extra" sin ficha de voz → falla, no lanza.
{
  const ok = checkVoiceReferences({ modelId: "grok_imagine_video_15_xai_direct", speakers: [maria] });
  assert.equal(ok.ok, true);
  assert.equal(ok.modelAcceptsAudioRefs, true);

  const fail = checkVoiceReferences({ modelId: "grok_imagine_video_15_xai_direct", speakers: [sinVoz] });
  assert.equal(fail.ok, false);
  assert.equal(fail.issues[0]?.reason, "no_voice_for_provider");
  assert.equal(fail.issues[0]?.character_id, sinVoz.id);
}

// Wiro (url): Maria tiene sample_url → ok; Beekeeper solo tiene voice_ids (sin sample_url) → falla.
{
  const ok = checkVoiceReferences({ modelId: "seedance_25_vulcano_wiro", speakers: [maria] });
  assert.equal(ok.ok, true);
  const fail = checkVoiceReferences({ modelId: "seedance_25_vulcano_wiro", speakers: [beekeeper] });
  assert.equal(fail.ok, false);
}

// Modelo inexistente: igual que sin reglas de audio, no lanza.
{
  const r = checkVoiceReferences({ modelId: "no_existe", speakers: [maria] });
  assert.equal(r.modelAcceptsAudioRefs, false);
  assert.equal(r.ok, false);
}

// ── planShotReferences ───────────────────────────────────────────────────────

// Alias repetido: una sola referencia, una sola etiqueta.
{
  const shot = makeShot({ description: "@maria smiles. @maria waves again." });
  const graph = makeGraph({ shots: [shot] });
  const plan = planShotReferences({ graph, node, shot, modelId: "grok_imagine_video_15_xai_direct" });
  const mariaItems = plan.items.filter((i) => i.alias === "maria");
  assert.equal(mariaItems.length, 1, "la mención repetida no debe duplicar la referencia");
  assert.equal(mariaItems[0].tag, "<IMAGE_0>");
}

// Orden invertido: quien se menciona primero recibe el índice más bajo.
{
  const shot = makeShot({ description: "@maria looks at @beekeeper." });
  const graph = makeGraph({ shots: [shot] });
  const plan = planShotReferences({ graph, node, shot, modelId: "grok_imagine_video_15_xai_direct" });
  assert.deepEqual(plan.items.map((i) => i.alias), ["maria", "beekeeper"]);
  assert.equal(plan.items[0].tag, "<IMAGE_0>");
  assert.equal(plan.items[1].tag, "<IMAGE_1>");
}

// Alias desconocido: aviso (bloqueo duro, no excepción: planShotReferences no lanza).
{
  const shot = makeShot({ description: "@maria talks to @ghost." });
  const graph = makeGraph({ shots: [shot] });
  const plan = planShotReferences({ graph, node, shot, modelId: "grok_imagine_video_15_xai_direct" });
  assert.ok(plan.blockers.some((w) => w.code === "unknown_alias"));
  assert.equal(plan.warnings.some((w) => w.code === "unknown_alias"), false, "un bloqueo duro no debe duplicarse también como warning suave");
  assert.equal(plan.items.some((i) => i.alias === "ghost"), false);
}

// Exceso de referencias: ImageRouter vía Vulcano usa como máximo 1 imagen por petición.
{
  const shot = makeShot({ description: "@maria looks at @beekeeper." });
  const graph = makeGraph({ shots: [shot] });
  const plan = planShotReferences({ graph, node, shot, modelId: "seedance_25_vulcano_imagerouter" });
  assert.ok(plan.warnings.some((w) => w.code === "max_refs_exceeded"));
  const tagged = plan.items.filter((i) => i.tag);
  assert.equal(tagged.length, 1, "solo la primera referencia debe recibir etiqueta");
}

// Modelo sin soporte R2V: items vacío, aviso, sin excepción.
{
  const shot = makeShot();
  const graph = makeGraph({ shots: [shot] });
  const plan = planShotReferences({ graph, node, shot, modelId: "grok_imagine_video_15" });
  assert.deepEqual(plan.items, []);
  assert.ok(plan.warnings.some((w) => w.code === "model_no_r2v_support"));
}

console.log("validator.test.ts OK");
