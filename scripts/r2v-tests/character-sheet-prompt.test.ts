// Test de characterSheetPrompt (el real, de elements.ts): con DEDALO_SHEET_NEUTRAL=1 (por defecto) pide
// pose neutra sin accesorios de estado PERO conserva la capa/manto del vestuario; con =0, el prompt anterior.
// Ejecutar: node --no-warnings scripts/r2v-tests/character-sheet-prompt.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const { characterSheetPrompt } = await import("@/lib/director/tool-groups/elements");

delete process.env.DEDALO_SHEET_NEUTRAL;
const neutral = characterSheetPrompt(false);
assert.ok(neutral.includes("Neutral standing pose"), "debe pedir pose neutra");
assert.ok(neutral.includes("hands empty"), "debe pedir manos vacías");
assert.ok(neutral.includes("no props, no weapons"), "debe prohibir objetos y armas");
assert.ok(neutral.includes("no headgear (crowns, helmets)"), "debe prohibir coronas y cascos");
assert.ok(!/no capes|no cloaks/i.test(neutral), "NO debe prohibir capas: son vestuario");
assert.ok(/including any cape, cloak or hood/.test(neutral), "debe conservar capa/manto/capucha del vestuario");
assert.ok(!neutral.includes("The exact same outfit and wardrobe"), "la neutra no usa la frase antigua");
console.log("character-sheet-prompt: neutral (default) OK");

process.env.DEDALO_SHEET_NEUTRAL = "0";
const legacy = characterSheetPrompt(false);
assert.ok(legacy.includes("The exact same outfit and wardrobe"), "con =0 debe pedir 'the exact same outfit'");
assert.ok(!legacy.includes("Neutral standing pose"), "con =0 no debe mencionar pose neutra");
console.log("character-sheet-prompt: legacy (DEDALO_SHEET_NEUTRAL=0) OK");

delete process.env.DEDALO_SHEET_NEUTRAL;
const drawn = characterSheetPrompt(true);
assert.ok(drawn.includes("Neutral standing pose") && drawn.includes("no props, no weapons"), "dibujado también neutro");
assert.ok(drawn.includes("Same art style as the reference image"), "dibujado mantiene el estilo");
console.log("character-sheet-prompt: drawn (neutral) OK");

// Vestuario alternativo: la descripción DEBE llegar al prompt y no pedir la ropa del retrato (bug de Jack
// Callahan, 22-12-2026: la sustitución buscaba una frase que la hoja neutra ya no tenía).
for (const flag of ["1", "0"]) {
  process.env.DEDALO_SHEET_NEUTRAL = flag;
  const v = characterSheetPrompt(false, { wardrobe: "a black quilted nylon puffer jacket over a grey hoodie, blue jeans.", trait: "a thin scar on the chin." });
  assert.ok(v.includes("black quilted nylon puffer jacket over a grey hoodie, blue jeans"), `(${flag}) el vestuario está en el prompt`);
  assert.ok(v.includes("NOT the clothes of the reference image"), `(${flag}) pide otra ropa`);
  assert.ok(!v.includes("Keep the complete base outfit") && !v.includes("The exact same outfit and wardrobe"), `(${flag}) no pide la ropa del retrato`);
  assert.ok(v.includes("distinctive trait (a thin scar on the chin)"), `(${flag}) conserva el rasgo distintivo`);
  assert.ok(v.indexOf("now wearing") < v.indexOf("Two rows"), `(${flag}) el vestuario va también al principio`);
}
process.env.DEDALO_SHEET_NEUTRAL = "1";
console.log("✓ hoja de vestuario: lleva la ropa del vestuario, no la del retrato");
