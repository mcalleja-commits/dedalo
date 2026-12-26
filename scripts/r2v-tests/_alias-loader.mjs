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
    // Import de una carpeta ("@/lib/script-room"): como en el bundler, su index.ts.
    if (err && err.code === "ERR_UNSUPPORTED_DIR_IMPORT") return nextResolve(`${specifier}/index.ts`, context);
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
  // Subrutas de paquetes sin extensión ("@modelcontextprotocol/sdk/dist/esm/client/streamableHttp"), que el
  // bundler resuelve y Node no: se prueba con ".js".
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err && err.code === "ERR_MODULE_NOT_FOUND" && specifier.includes("/") && !/\.[cm]?js$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
    throw err;
  }
}

// Los .json del proyecto (p. ej. src/config/video-models.json) se importan sin atributo `with {type:"json"}`
// (Next lo permite); aquí se sirven como módulo ESM con `export default`.
export async function load(url, context, nextLoad) {
  if (url.endsWith(".json")) {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(new URL(url), "utf8");
    return { format: "module", source: `export default ${text};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
