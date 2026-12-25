import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  build: { outDir: "../assets", emptyOutDir: false, copyPublicDir: false, lib: { entry: "nebula.ts", formats: ["iife"], name: "nebula", fileName: () => "nebula.js" } },
});
