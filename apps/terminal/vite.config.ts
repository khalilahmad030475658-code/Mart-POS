import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const bridgeUrl = process.env["MART_POS_BRIDGE_URL"] ?? "http://127.0.0.1:4179";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: false,
    proxy: {
      "/api": {
        target: bridgeUrl,
        changeOrigin: false,
      },
      "/health": {
        target: bridgeUrl,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist/renderer",
    emptyOutDir: true,
  },
});
