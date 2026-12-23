import { createInterface } from "node:readline";

const input = createInterface({ input: process.stdin });
input.once("close", () => process.kill(process.pid, "SIGTERM"));

input.on("line", (line) => {
  process.emit("rymoux:deepseek-key-updated", JSON.parse(line));
  process.stdout.write("deepseek-key-updated\n");
});
