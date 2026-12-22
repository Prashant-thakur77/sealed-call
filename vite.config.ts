import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react(), nodePolyfills({ include: ["buffer"], globals: { Buffer: true, process: false, global: true } })],
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 1200 },
  server: { port: 5199 },
});
