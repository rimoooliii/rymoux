// What sets the agents apart, a file for each. A new agent is a file here, a line below and, only when it speaks a
// protocol of its own, a Runtime. Everything else asks for a trait, never for a name. No Node imports: the page uses it too.
import type { ConfigOption } from "../types.js";
import type { Agent } from "./agent.js";
import { antigravity } from "./antigravity.js";
import { claude } from "./claude.js";
import { codex } from "./codex.js";
import { harness } from "./harness.js";

/** By the ids in the stored records, in the order they are offered. */
export const agents: Record<string, Agent> = { claude, codex, google: antigravity, dsh: harness };
/** Those that are no longer offered, for the replies they gave. */
const former: Record<string, { label: string; colour: string }> = { deepseek: { label: "DeepSeek", colour: "#6a5cf0" } };

export const agentLabel = (runtimes: { id: string; label: string }[], id = "") => runtimes.find((item) => item.id === id)?.label ?? former[id]?.label ?? id;
export const agentColour = (id = "") => (agents[id] ?? former[id])?.colour ?? "#a19e96";
/** The options a mode is worked out from: Rymoux's own for an agent without any. */
export const withModes = (id: string, options: ConfigOption[] = []) => agents[id]?.modes ? [...options, agents[id].modes.option] : options;
