import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, missing } from "./store.js";
import { resolveWithin } from "./files.js";
import type { Role } from "./types.js";

export interface Project {
  katexMacros?: string; injectForNoFileAccess: string[]; attachmentsDir: string; roles: Role[];
  /** Set by the physics-book template. */
  academicWriting?: boolean;
}
// A folder with one of these at its top is a code project.
const codeManifests = ["package.json", "Cargo.toml", "go.mod", "pyproject.toml", "setup.py", "requirements.txt", "pom.xml", "build.gradle",
  "build.gradle.kts", "Gemfile", "composer.json", "CMakeLists.txt", "Package.swift", "mix.exs", "deno.json", "pubspec.yaml"];
/** The academic writing requirements' default: on without a folder, on for a project that says so (the physics-book
 * template), off for a code project, on otherwise. The user's own choice for the project wins. */
export async function academicWriting(cwd: string | undefined, chosen?: boolean) {
  if (chosen !== undefined) return chosen;
  if (!cwd) return true;
  const project = await loadProject(cwd).catch(() => undefined);
  if (typeof project?.academicWriting === "boolean") return project.academicWriting;
  return !codeManifests.some((name) => existsSync(join(cwd, name)));
}
/** Whether the project's own rules already carry Rymoux's figure guidance (projects made from the older template). */
export async function rulesCarryFigures(cwd: string | undefined) {
  if (!cwd) return false;
  return (await optional(async () => readFile(await resolveWithin(cwd, "AGENTS.md"), "utf8")) ?? "").includes("Rymoux 会在对话中直接显示图片");
}

async function optional<T>(run: () => Promise<T>) {
  try { return await run(); } catch (error) { if (!missing(error)) throw error; }
}

export async function loadProject(cwd?: string): Promise<Project> {
  const defaults: Project = { injectForNoFileAccess: ["AGENTS.md"], attachmentsDir: "attachments", roles: [] };
  if (!cwd) return defaults;
  const config = await optional(async () => readJson<Partial<Project>>(await resolveWithin(cwd, ".aiclient/project.json")));
  const roles = await optional(async () => readJson<Role[]>(await resolveWithin(cwd, ".aiclient/roles.json")));
  return { ...defaults, ...config, roles: roles ?? [] };
}

export async function projectMacros(cwd?: string) {
  const project = await loadProject(cwd);
  if (!cwd || !project.katexMacros) return "";
  return (await optional(async () => readFile(await resolveWithin(cwd, project.katexMacros!), "utf8"))) ?? "";
}

export async function rulesMtime(cwd: string) {
  return optional(async () => (await stat(await resolveWithin(cwd, "AGENTS.md"))).mtimeMs);
}

export const memorySection = (name: string, text: string) => "## " + name + "\n" + text + "\n";

export async function projectMemory(cwd: string, project: Project, limit: number) {
  const sections: string[] = [];
  let remaining = limit;
  for (const name of project.injectForNoFileAccess) {
    const text = await optional(async () => readFile(await resolveWithin(cwd, name), "utf8"));
    if (text === undefined) continue;
    const section = memorySection(name, text);
    if (section.length > remaining) {
      sections.push(section.slice(0, remaining) + "\n[项目记忆已截断]");
      return { text: sections.join("\n"), truncated: true };
    }
    sections.push(section);
    remaining -= section.length;
  }
  return { text: sections.join("\n"), truncated: false };
}
