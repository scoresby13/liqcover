import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  resolve: { alias: { buffer: "buffer/" } },
  define: { "process.env": {}, global: "globalThis" },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
  test: { environment: "node" },
} as never);
