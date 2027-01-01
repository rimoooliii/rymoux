import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({ plugins: [react()], build: { rolldownOptions: { input: ["index.html", "float.html"] } }, test: { setupFiles: ["tests/path.ts"] } });
