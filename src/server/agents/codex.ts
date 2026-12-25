export const codexProfile = {
  config: { id: "codex", label: "Codex", kind: "app-server", command: "codex", args: ["app-server"], readOnlyMode: "read-only" },
  color: "#6b6a66", localCatalog: true,
  check: ["codex", "login", "status"],
  connected: (out: string, err: string) => /\blogged in\b/i.test(out + err) && !/not logged in/i.test(out + err),
} as const;
