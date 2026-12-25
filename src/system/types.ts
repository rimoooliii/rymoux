// The system layer: everything that differs between the systems Rymoux runs on. Shared code asks here and never looks at
// which system it is; scripts/check-system.ts (part of npm run check) keeps it so. Each system implements the whole
// interface, so a function that one of them lacks does not compile.
import type { ChildProcess, SpawnOptions } from "node:child_process";
import type * as Pty from "node-pty";
import type { Tier } from "../server/types.js";

export interface Launch { file: string; args: string[] }
/** What a runtime needs, in the order to run it in the terminal; `login`: the sign-in command. */
export interface InstallGuide { install: { command: string; run: string }[]; login: string[]; note: string }

export interface System {
  // ---------- this computer
  /** For the diagnostics: "macOS", "15.1". */
  describe(): Promise<{ name: string; version?: string }>;
  /** Where Rymoux keeps its data unless told otherwise. */
  dataFolder(): string;
  /** Paths of people's home folders in a text, to be left out of what is exported. */
  homeFolders: RegExp;
  /** Whether a proxy on this computer may answer names with addresses of its own (see references.ts). */
  proxiesNames(): boolean;

  // ---------- programs
  /** The environment for a program Rymoux starts, each variable once. */
  environment(): Record<string, string | undefined>;
  /** The program a command stands for, as a terminal would find it. */
  find(command: string): string | undefined;
  /** What to start for a command. Never a shell. */
  launch(command: string, args: string[]): Launch;
  /** Ends an agent's process now, with everything it started. */
  end(child: ChildProcess): void;
  /** DeepSeek Harness, where its own installer puts it, or by name. */
  dsh(): string;
  perModelEffort: boolean;
  googleCheckMs: number;
  installGuide: Record<string, InstallGuide>;
  /** A sign-in command as to type it, for a program that may not be on the terminal's PATH. */
  signIn(command: string, args: string[]): string;
  /** The folder that makes `rx` a command, as an entry of PATH. */
  onPath(folder: string): string;
  /** Claude Code's hook that sends long command output through rx. */
  rxHook(folder: string): { matcher: string; hooks: Record<string, unknown>[] };
  /** Claude Code's names for its command tool. */
  shellTools: string[];
  /** Why a worker may not run `line`, or undefined when it may. */
  projectCommand: ((cwd: string, line: string) => "read" | "project" | "day" | "ask") | null;
  review(line: string): string | undefined;
  /** What a worker is told about commands, beyond what every worker is told; empty when there is nothing. */
  workerNote: string;
  /** Characters that give a command line more meaning than its words. */
  shellMeaning: RegExp;
  /** Runtimes whose agents work here without a sandbox of their own. */
  unsandboxed: string[];
  /** The tiers a new installation starts with. */
  startingTiers(tiers: Tier[]): Tier[];

  // ---------- the user's own commands
  /** Runs a command line as the user's terminal would. */
  run(line: string): Launch & { options: SpawnOptions; env: Record<string, string> };
  /** Stops such a run with everything it started. `again`: it was asked before and goes on. */
  stopRun(child: ChildProcess, again: boolean): void;
  /** An agent's command without the shell around it. */
  unwrap(line: string): string;
  /** A path as an argument of a command line. */
  quote(path: string): string;
  /** The program that runs a kind of file, by extension. */
  runners: Record<string, string>;
  /** The Python of a folder's environment, or the usual one. */
  python(root: string): string;
  /** The terminal's native part. `packaged`: where the desktop app carries it; `data`: Rymoux's data folder. */
  loadPty(packaged: string, data: string): typeof Pty;
  terminal(): Launch & { env: Record<string, string> };

  // ---------- files
  /** Two spellings of a path that name the same file have the same key. */
  key(path: string): string;
  /** Whether a relative path (with "/") names the file it seems to, and not a device, a stream or another spelling. */
  plain(inside: string): boolean;
  /** `inside` (relative, with "/") as the file in `root` is really spelled. */
  trueName(root: string, inside: string): string;
  /** An absolute path as Git writes it, as the system writes it. */
  fromGit(path: string): string;
  /** Options for every Git command. */
  git: string[];
  /** Options for Git commands that must keep files byte for byte. */
  gitExact: string[];
  /** Those of `paths` (relative to `root`) that Git would put back with other line ends than they have now. */
  convertedByGit(root: string, paths: string[]): Promise<string[]>;
  /** `text` with the line ends of the file it replaces. */
  likeBefore(before: string, text: string): string;
  /** Puts `from` in the place of `to`, at once. */
  replace(from: string, to: string): Promise<void>;
  /** Use a persistent file area for each new conversation. */
  sessionFolders: boolean;
  /** User-set requirements, follow-ups and command results in a conversation. */
  turnReview: boolean;
  directChat: boolean;
  geminiStyle: boolean;
  separateCommentary: boolean;
  /** Whether a folder stays as long as a program works in it, so that its agents and terminal have to leave first. */
  holdsFolders: boolean;
  /** Removes a folder that a program may have only just left. */
  removeFolder(path: string): Promise<void>;
  /** A folder that must never go to the Trash: the system's own, and the user's home and its standard folders. */
  protectedFolder(path: string, home: string): boolean;

  // ---------- the desktop
  open(path: string): Promise<void>;
  reveal(path: string): Promise<void>;
  /** `app`: the path that `appsFor` gave. */
  openWith(app: string, path: string): Promise<void>;
  /** The programs that say they open a file, its usual one first. Only inside the desktop app. */
  appsFor(path: string): Promise<{ name: string; path: string }[]>;
  /** Only inside the desktop app; never a permanent removal. */
  trashFiles(paths: string[]): Promise<void>;
  trashFolder(path: string): Promise<void>;

  // ---------- export
  zip(folder: string, file: string): Promise<void>;
  /** An SVG for print: as PDF, else as PNG; `scratch` is a folder for its work. */
  printSvg(input: string, scratch: string): Promise<{ file: string; ext: string } | undefined>;
  /** Another picture format as PNG. */
  toPng(input: string, output: string): Promise<boolean>;
  /** The font for Chinese in PDF and LaTeX. */
  chineseFont: string;
  /** Paths of temporary files in an error text. */
  temporaryPaths: RegExp;
}
