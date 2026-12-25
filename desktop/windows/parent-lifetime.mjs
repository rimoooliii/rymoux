// On Windows the server needs to run its shutdown listeners before exiting.
process.stdin.once("end", () => process.emit("SIGTERM"));
process.stdin.resume();
