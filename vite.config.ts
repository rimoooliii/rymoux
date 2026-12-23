import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Starting a program (git, an agent, PowerShell) takes several times as long on Windows; the tests do the same there.
const slow = process.platform === "win32" ? { testTimeout: 30_000, hookTimeout: 30_000 } : {};
export default defineConfig({ plugins: [react()], test: slow });
