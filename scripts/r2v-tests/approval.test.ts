// Qué tools anulan la aprobación del storyboard: las que cambian planos/historia sí; revisar una toma, el
// kit musical y el montaje no. Ejecutar: node --no-warnings scripts/r2v-tests/approval.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);
const { toolResetsApproval } = await import("@/lib/director/approval");

for (const t of ["plan_shots", "update_shot", "update_character", "update_script_scene"]) assert.equal(toolResetsApproval(t, {}), true, `${t} debe anular`);
for (const t of ["review_take", "approve_music_kit", "update_music_kit", "build_montage", "update_montage", "render_montage", "generate_montage_audio", "generate_episode"]) assert.equal(toolResetsApproval(t, {}), false, `${t} NO debe anular`);
console.log("approval OK");
