// Los input_schema de TODAS las tools del Director deben ser JSON Schema 2020-12 válido para la API de
// Claude: un solo esquema inválido tumba cualquier conversación («tools.N.custom.input_schema: JSON
// schema is invalid»). Pasó con `z.number().positive()` → `exclusiveMinimum: true` (23-12-2026). Ejecutar:
//   node --no-warnings scripts/r2v-tests/tool-schemas.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

register("./_alias-loader.mjs", import.meta.url);

const { toDraft2020 } = await import("@/lib/director/tool-groups/shared");
const { zodToJsonSchema } = await import("zod-to-json-schema");
const { z } = await import("zod");

// 1) El conversor pasa los límites exclusivos booleanos al formato numérico, en cualquier nivel.
const conv = toDraft2020(
  zodToJsonSchema(z.object({ a: z.number().int().positive(), b: z.array(z.number().lt(5)), c: z.number().min(1) }), { target: "openApi3", $refStrategy: "none" }),
) as { properties: Record<string, Record<string, unknown>> };
assert.equal(conv.properties.a.exclusiveMinimum, 0);
assert.equal("minimum" in conv.properties.a, false);
assert.equal((conv.properties.b.items as Record<string, unknown>).exclusiveMaximum, 5);
assert.equal(conv.properties.c.minimum, 1);

// 2) Ningún grupo de tools usa límites que el target openApi3 escriba al estilo antiguo sin pasar por
// el conversor: basta con comprobar que el conversor está en `def` (una sola fuente de jsonSchema).
const shared = readFileSync(new URL("../../src/lib/director/tool-groups/shared.ts", import.meta.url), "utf8");
assert.match(shared, /jsonSchema: toDraft2020\(zodToJsonSchema\(/, "def() debe pasar el esquema por toDraft2020");
const dir = new URL("../../src/lib/director/tool-groups/", import.meta.url);
for (const f of readdirSync(dir)) {
  const src = readFileSync(new URL(f, dir), "utf8");
  assert.equal(/zodToJsonSchema\(/.test(src) && f !== "shared.ts", false, `${f} genera JSON Schema por su cuenta: usa def()`);
}

// 3) Sin booleanos en exclusive* en ningún esquema convertido de ejemplo.
const bad = JSON.stringify(conv).match(/"exclusive(Minimum|Maximum)":(true|false)/);
assert.equal(bad, null);

console.log("tool-schemas: OK");
