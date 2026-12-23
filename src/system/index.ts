// The system Rymoux runs on: the only place in shared code that asks which it is. Only its own part is loaded.
import type { System } from "./types.js";

export const system: System = process.platform === "win32" ? (await import("./windows.js")).windows : (await import("./mac.js")).mac;
export type { System } from "./types.js";
