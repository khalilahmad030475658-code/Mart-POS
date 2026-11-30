import { defineConfig } from "vitest/config";

process.env["TZ"] = "Asia/Karachi";

export default defineConfig({
  test: {
    environment: "node",
    testTimeout: 30_000,
    maxWorkers: 2,
    include: [
      "tools/**/*.test.ts",
      "packages/**/*.test.ts",
      "packages/**/*.test.tsx",
      "apps/**/*.test.ts",
      "apps/**/*.test.tsx",
      "services/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**"],
  },
});
