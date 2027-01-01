// Codex, through its own app server (codex.ts speaks the protocol).
import { inTerminal, type Agent } from "./agent.js";

export const codex: Agent = {
  config: { id: "codex", label: "Codex", kind: "app-server", command: "codex", args: ["app-server"], readOnlyMode: "read-only" }, colour: "#6b6a66",
  setup: { install: [{ command: "codex", run: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" }], login: ["codex", "login"], note: inTerminal },
  signedIn: { command: ["codex", "login", "status"], yes: (stdout, stderr) => /\blogged in\b/i.test(stdout + stderr) && !/not logged in/i.test(stdout + stderr) },
  dictates: true,
  launch: ({ worker, web }) => worker ? { webSearch: web } : {},
};
