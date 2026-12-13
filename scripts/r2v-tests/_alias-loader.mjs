// Loader ESM mínimo para que los tests de scripts/r2v-tests/*.test.ts puedan importar los módulos
// reales de src/lib/r2v/* con sus imports habituales del proyecto ("@/lib/..."), sin bundler ni
// ts-node/tsx (Node 25 ya quita los tipos de forma nativa; solo faltan dos cosas: resolver el alias
// "@/" y, como TypeScript prohíbe escribir la extensión ".ts" en el propio import (TS5097) cuando
// no se activa `allowImportingTsExtensions`, completar la extensión que Node exige en tiempo de
// ejecución para los imports relativos sin ella).
// Uso: cada test llama `register("./_alias-loader.mjs", import.meta.url)` ANTES de importar
// dinámicamente (`await import(...)`) los módulos bajo prueba.
const ROOT = new URL("../../", import.meta.url).href; // raíz del repo (dos niveles por encima).

async function resolveWithTsFallback(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err && err.code === "ERR_MODULE_NOT_FOUND") return nextResolve(`${specifier}.ts`, context);
    throw err;
  }
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    return resolveWithTsFallback(ROOT + "src/" + specifier.slice(2), context, nextResolve);
  }
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return resolveWithTsFallback(specifier, context, nextResolve);
  }
  return nextResolve(specifier, context);
}
