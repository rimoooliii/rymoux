// Pure data and functions shared with the picker. No filesystem or process access.
import { antigravityProfile } from "./antigravity.js";
import { claudeProfile } from "./claude.js";
import { codexProfile } from "./codex.js";
import { harnessProfile } from "./harness.js";
import type { RuntimeConfig } from "../types.js";

interface Profile {
  config: Omit<RuntimeConfig, "args"> & { args?: readonly string[] };
  color: string;
  localMode?: boolean;
  hooks?: boolean;
  localCatalog?: boolean;
  probeModels?: boolean;
  refreshModels?: boolean;
  prerequisite?: string;
  check?: readonly string[];
  connected?: (out: string, err: string) => boolean;
  instructions?: (model: string, readOnly: boolean, style: boolean) => string | undefined;
}

export const agents: Profile[] = [claudeProfile, codexProfile, antigravityProfile, harnessProfile];
export const agent = (id?: string) => agents.find(a => a.config.id === id);
export const defaultAgent = antigravityProfile.config.id;

export function runtimeDefaults(harnessCommand: string): RuntimeConfig[] {
  return agents.map(({ config: { args, ...config }, localMode }) => ({
    ...config, ...(args && { args: [...args] }), ...(localMode && { command: harnessCommand }),
  }));
}
