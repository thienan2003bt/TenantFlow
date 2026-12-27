import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  { rules: { curly: ["error", "all"] } },
  globalIgnores([".next/**", "node_modules/**", "coverage/**", "test-results/**", "next-env.d.ts"]),
]);
