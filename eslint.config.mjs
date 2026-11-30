import js from "@eslint/js";
import tseslint from "typescript-eslint";
import martPosPlugin from "./tools/eslint-plugin-mart-pos/index.mjs";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/out/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      ".agents/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["**/*.{ts,tsx,js,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
    },
    plugins: {
      "mart-pos": martPosPlugin,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "mart-pos/no-direct-date": "error",
      "mart-pos/no-float-money": "error",
      "mart-pos/no-string-built-sql": "error",
    },
  },
  {
    files: ["tools/**/*.mjs", "apps/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        setInterval: "readonly",
      },
    },
  },
);
