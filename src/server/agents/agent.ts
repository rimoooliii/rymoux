// What an agent can be told apart by. Each has a file of its own beside this one.
import type { AgentHost, ConfigOption, RuntimeConfig } from "../types.js";

/** What the launch of an agent process can depend on. `worker`: it does a delegated task, `web`: with the web. `patch`:
 * the file with Rymoux's settings for the Harness; `hooks`: Claude Code's, for long output. */
export interface Launch { worker: boolean; web: boolean; patch: string; hooks: object }
export interface Agent {
  /** As it stands in new settings; the user may change the command there. `app`: used instead when this program is there. */
  config: RuntimeConfig; app?: string;
  colour: string;
  /** For the terminal, when something is missing or older than `version`: each program it needs with its install command, and
   * how to sign in. */
  setup?: { install: { command: string; run: string; version?: string }[]; login: string[]; note: string };
  /** A command that says whether it is signed in, and how to read the answer. */
  signedIn?: { command: string[]; yes: (stdout: string, stderr: string) => boolean };
  /** It has no permission modes: Rymoux offers these, tells it which one holds, and refuses what reading only forbids. */
  modes?: { option: ConfigOption; readOnly: string; ask: string };
  /** Its models are known only from a session: an empty one is opened when it is first chosen. `hint`: for the runtime check. */
  asksForModels?: { hint: string };
  /** Its models come with the program: read again when its version changes. */
  modelsByVersion?: true;
  /** It can write down what the user says (`listen` and `hear` in codex.ts): its conversations have a microphone. */
  dictates?: true;
  /** What its process gets besides what every agent gets. */
  launch?: (how: Launch) => { args?: string[]; env?: Record<string, string> } & Partial<Pick<AgentHost, "claudeSettings" | "webSearch">>;
  /** Rules of writing for some of its models. */
  manner?: (model: unknown) => string | undefined;
}

export const inTerminal = "在终端依次运行下面的命令，再点“重新检测”。";
