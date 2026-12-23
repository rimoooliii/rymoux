// The server, rx (long-output compression) and the MCP bridge the agents start for Rymoux's tools, bundled for a desktop
// app. Usage: node scripts/bundle-server.mjs <folder>. The Mac's and the Windows build both use it.
import { build } from "vite";

await build({
  configFile: false,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: "node22",
    outDir: process.argv[2],
    emptyOutDir: true,
    rolldownOptions: {
      input: { index: "src/server/index.ts", rx: "src/server/rx.ts", mcpBridge: "src/server/mcpBridge.ts" },
      output: { entryFileNames: "[name].mjs", chunkFileNames: "chunks/[name]-[hash].mjs" },
    },
  },
});
