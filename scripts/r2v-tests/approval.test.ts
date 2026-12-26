// Qué tools anulan la aprobación del storyboard: las que cambian planos/historia sí; revisar una toma, el
// kit musical y el montaje no. Ejecutar: node --no-warnings scripts/r2v-tests/approval.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { toolResetsApproval, isStoryboardApprovalMessage } = await import("@/lib/director/approval");

for (const t of ["plan_shots", "update_shot", "update_character", "update_script_scene"]) assert.equal(toolResetsApproval(t, {}), true, `${t} debe anular`);
for (const t of ["review_take", "approve_music_kit", "update_music_kit", "build_montage", "update_montage", "render_montage", "generate_montage_audio", "generate_episode"]) assert.equal(toolResetsApproval(t, {}), false, `${t} NO debe anular`);
// Arreglar la toma de un plano ya rodado no anula el storyboard; editar uno sin clip, sí.
assert.equal(toolResetsApproval("update_shot", { shot_id: "x" }, { shotHasClip: true }), false, "repetición en pleno rodaje");
assert.equal(toolResetsApproval("update_shot", { shot_id: "x" }, { shotHasClip: false }), true);
// Solo un mensaje que nombre y valide el storyboard lo aprueba desde el Director.
for (const t of ["Sí: valido el storyboard y genera E1", "Apruebo el storyboard", "ok, la planificación me vale", "Storyboard aprobado, adelante"])
  assert.equal(isStoryboardApprovalMessage(t), true, t);
for (const t of ["Repetirlo (~0,64 $) y seguir con el 2 y el 3", "sí", "adelante", "no apruebo el storyboard todavía", "cambia el plano 3 del storyboard", ""])
  assert.equal(isStoryboardApprovalMessage(t), false, t);
assert.equal(toolResetsApproval("set_production_settings", { visual_storyboard: "on" }), false, "activar el storyboard visual no anula");
assert.equal(toolResetsApproval("set_production_settings", { visual_storyboard: "on", model: "x" }), true, "cambiar el modelo sí");
assert.equal(toolResetsApproval("set_production_settings", { frame_review: "manual" }), false, "revisar fotogramas a mano no anula");
assert.equal(toolResetsApproval("update_shot", { shot_id: "x", state: {} }), false, "solo el estado del plano no anula");
console.log("approval OK");
