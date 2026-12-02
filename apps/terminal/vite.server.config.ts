import { defineConfig } from "vite";

export default defineConfig({
  ssr: {
    noExternal: true,
  },
  build: {
    ssr: "src/main/web-server.ts",
    target: "node24",
    outDir: "dist/server",
    emptyOutDir: true,
    rollupOptions: {
      external: [/^node:/],
      output: {
        entryFileNames: "web-server.mjs",
      },
    },
  },
});
