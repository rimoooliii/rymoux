// The Mac app holds the other end of this pipe: once it is gone, the service ends too.
process.stdin.once("end", () => process.kill(process.pid, "SIGTERM"));
process.stdin.resume();
