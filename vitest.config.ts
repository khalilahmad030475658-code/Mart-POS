import { defineConfig } from "vitest/config";

process.env["TZ"] = "Asia/Karachi";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "tools/**/*.test.ts",
      "packages/**/*.test.ts",
      "apps/**/*.test.ts",
      "services/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**"],
  },
});
