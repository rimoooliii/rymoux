// Claude Code, through its ACP adapter.
import { type Agent } from "./agent.js";

/** The adapter brings its own Claude Code, and with it the models it knows: an older one offers none of the later models. */
const adapter = "0.120.1";
/** What a worker with the web must not read. */
const secretReads = ["Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/*.key)", "Read(**/id_*)", "Read(**/.npmrc)", "Read(**/.netrc)"];

export const claude: Agent = {
  config: { id: "claude", label: "Claude Code", kind: "acp", command: "claude-agent-acp", readOnlyMode: "plan" }, colour: "#d97757",
  // The adapter goes into ~/.local, which needs no administrator password and is always on Rymoux's PATH.
  setup: { install: [{ command: "claude", run: "curl -fsSL https://claude.ai/install.sh | bash" },
    { command: "claude-agent-acp", run: "npm install -g --prefix ~/.local @agentclientprotocol/claude-agent-acp@" + adapter, version: adapter }],
    login: ["claude", "auth", "login"], note: "在终端依次运行下面的命令，再点“重新检测”。npm 随 Node.js 安装（nodejs.org）。" },
  signedIn: { command: ["claude", "auth", "status", "--json"], yes: (stdout) => JSON.parse(stdout).loggedIn === true },
  modelsByVersion: true,
  // Rymoux's own tools are allowed outright; a worker's web tools follow its task.
  launch: ({ worker, web, hooks }) => ({ claudeSettings: { hooks, permissions: !worker ? { allow: ["mcp__rymoux"] }
    : { allow: ["mcp__rymoux", ...web ? ["WebSearch", "WebFetch"] : []], deny: web ? secretReads : ["WebSearch", "WebFetch"] } } }),
};
