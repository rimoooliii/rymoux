// The system Rymoux runs on. This line is the only place in shared code that asks which it is.
import { mac } from "./mac.js";
import type { System } from "./types.js";

export const system: System = mac;
export type { System } from "./types.js";
