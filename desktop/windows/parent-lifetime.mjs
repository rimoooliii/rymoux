// The Windows app and its service: when the app lets go of the pipe the service ends in good order, and each line of the
// pipe is a new DeepSeek key. The Mac's (desktop/macos/parent-lifetime.mjs) sends itself SIGTERM; on Windows that would
// end the process at once, so the signal's listeners are called instead.
import { createInterface } from "node:readline";

const input = createInterface({ input: process.stdin });
input.once("close", () => process.emit("SIGTERM"));
input.on("line", (line) => {
  process.emit("rymoux:deepseek-key-updated", JSON.parse(line));
  process.stdout.write("deepseek-key-updated\n");
});
