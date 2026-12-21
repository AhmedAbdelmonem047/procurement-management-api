import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "coverage/**",
      ".nest/**",
      "src/generated/**",
      "artifacts/**",
      ".ci-logs/**",
      "**/*.tsbuildinfo",
    ],
  },
  {
    files: ["**/*.mjs"],
    ...eslint.configs.recommended,
    languageOptions: {
      ...eslint.configs.recommended.languageOptions,
      globals: globals.node,
    },
  },
  {
    files: ["**/*.ts"],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      // Existing tests use broad mock shapes; keep explicit-any policy outside
      // this infrastructure-quality task rather than creating unrelated churn.
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
