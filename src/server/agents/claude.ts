export const claudeProfile = {
  config: { id: "claude", label: "Claude Code", kind: "acp", command: "claude-agent-acp", readOnlyMode: "plan" },
  color: "#d97757", hooks: true, prerequisite: "claude",
  check: ["claude", "auth", "status", "--json"],
  connected: (out: string) => JSON.parse(out).loggedIn === true,
} as const;

// Claude Code rules for a worker: web tools as its task allows; a web worker may not read common secret files.
export const secretReads = ["Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/*.key)", "Read(**/id_*)", "Read(**/.npmrc)", "Read(**/.netrc)"];
