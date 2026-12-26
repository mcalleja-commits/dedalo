// Toda tool del Director debe estar en el manifest de la skill: si no, el runner no se la ofrece al
// modelo (`filterTools` en src/lib/director/runner.ts) y el Director "no la ve" aunque exista.
// Lectura estática de los `def({ name: "…" })` de src/lib/director/tool-groups/*.ts (importar el
// catálogo entero arrastraría los proveedores y sus SDK).
// Ejecutar: node --no-warnings scripts/r2v-tests/manifest-tools.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const root = new URL("../../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("skills/micro-series/manifest.json", root), "utf8")) as { tools: string[] };
const listed = new Set(manifest.tools);
const dir = new URL("src/lib/director/tool-groups/", root);
const names = new Set<string>();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
  const src = readFileSync(new URL(f, dir), "utf8");
  for (const m of src.matchAll(/def\(\{\s*\n?\s*name:\s*"([a-z0-9_]+)"/g)) names.add(m[1]);
}
assert.ok(names.size > 40, `se esperaban muchas tools, encontradas ${names.size}`);
// Retiradas del Director a propósito (ninguna ahora: las del storyboard volvieron el 26-12-2026 con «fotograma primero»).
const RETIRED = new Set<string>(["approve_storyboard"]); // sin validación del storyboard (26-12-2026)
for (const n of RETIRED) assert.ok(!listed.has(n), `${n} está retirada: no debe estar en el manifest`);
const missing = [...names].filter((n) => !listed.has(n) && !RETIRED.has(n)).sort();
assert.deepEqual(missing, [], `Tools que el Director no verá (añádelas a skills/micro-series/manifest.json): ${missing.join(", ")}`);
console.log(`manifest-tools: las ${names.size} tools están en el manifest OK`);
