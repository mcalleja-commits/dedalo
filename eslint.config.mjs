import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Formato plano nativo de eslint-config-next 16 (el FlatCompat anterior rompía con
// "Converting circular structure to JSON"). Ver node_modules/next/dist/docs/01-app/03-api-reference/05-config/03-eslint.md.
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    // Ignorados por defecto de eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Propios del proyecto:
    "node_modules/**",
    ".data/**",
  ]),
]);

export default eslintConfig;
