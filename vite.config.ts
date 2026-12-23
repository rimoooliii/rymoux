import { readFileSync, readdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Starting a program (git, an agent, PowerShell) takes several times as long on Windows; the tests do the same there.
const slow = process.platform === "win32" ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};
export default defineConfig({ plugins: [react(), {
  name: "local-pdf-assets",
  apply: "build",
  generateBundle() {
    for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
      const root = "node_modules/pdfjs-dist/" + folder;
      for (const name of readdirSync(root)) {
        this.emitFile({ type: "asset", fileName: "assets/pdf/" + folder + "/" + name, source: readFileSync(root + "/" + name) });
      }
    }
  },
}], test: slow });
