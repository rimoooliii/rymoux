import { readFileSync, readdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Starting a program (git, an agent, PowerShell) takes several times as long on Windows; the tests do the same there.
const slow = process.platform === "win32" ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};
let desktop = false;
export default defineConfig({ plugins: [react(), {
  name: "offline-desktop-assets",
  configResolved(config) {
    if (config.mode === "windows" || process.platform === "win32") desktop = true;
  },
  apply: "build",
  generateBundle() {
    if (desktop) {
      this.emitFile({ type: "asset", fileName: "assets/rymoux.ico", source: readFileSync("desktop/windows/icons/icon.ico") });
      for (const folder of ["sky", "fonts"]) {
        for (const name of readdirSync("desktop/windows/" + folder)) {
          if (name.endsWith(".txt")) continue;
          const fileName = "assets/" + (folder === "sky" ? "sky/" : "") + name;
          this.emitFile({ type: "asset", fileName, source: readFileSync("desktop/windows/" + folder + "/" + name) });
        }
      }
    }
    for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
      const root = "node_modules/pdfjs-dist/" + folder;
      for (const name of readdirSync(root)) {
        this.emitFile({ type: "asset", fileName: "assets/pdf/" + folder + "/" + name, source: readFileSync(root + "/" + name) });
      }
    }
  },
}], test: slow });
