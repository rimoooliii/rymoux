import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { longOutput, report, summarize } from "../src/server/compress.js";
import { rx } from "./here.js";

const filler = (count: number) => Array.from({ length: count }, (_, index) => "  ok step " + index).join("\n");

test("TypeScript, ESLint and gcc errors keep their file and line, and repeats collapse", () => {
  const output = [filler(40),
    "src/a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/b.ts(3,1): error TS2322: Type 'string' is not assignable to type 'number'.",
    "/home/me/proj/x.c:7:3: error: expected ';' before 'return'",
    "\x1b[31m  9:1  error  'foo' is defined but never used  no-unused-vars\x1b[0m",
    "Found 2 errors in 2 files.", filler(30)].join("\n");
  const summary = summarize(output);
  expect(summary.errors).toEqual([
    { text: "error TS2322: Type 'string' is not assignable to type 'number'.", where: "src/a.ts:12:5", count: 2 },
    { text: "error: expected ';' before 'return'", where: "/home/me/proj/x.c:7:3", count: 1 },
    { text: "9:1  error  'foo' is defined but never used  no-unused-vars", where: undefined, count: 1 },
    { text: "Found 2 errors in 2 files.", where: undefined, count: 1 },
  ]);
  expect(summary.totalErrors).toBe(5);
  expect(summary.tail).toHaveLength(20);
  expect(summary.tail.at(-1)).toBe("  ok step 29");
});

test("test runners: a FAIL line takes the location printed below it; passing summaries are not errors", () => {
  const output = [filler(30),
    " FAIL  tests/math.test.ts > adds",
    "AssertionError: expected 3 to be 4",
    " ❯ tests/math.test.ts:8:17",
    "Tests  1 failed | 12 passed (13)",
    "0 errors, 0 failures",
    "Errors: 0",
    "no errors found",
    filler(25)].join("\n");
  const { errors } = summarize(output);
  expect(errors.map(({ where, text }) => [where, text])).toEqual([
    ["tests/math.test.ts:8:17", "FAIL  tests/math.test.ts > adds"],
    ["tests/math.test.ts:8:17", "AssertionError: expected 3 to be 4"],
    [undefined, "Tests  1 failed | 12 passed (13)"],
  ]);
});

test("a Python traceback becomes its exception with the innermost frame; a SyntaxError keeps its frame", () => {
  const output = [filler(25),
    "Traceback (most recent call last):",
    '  File "/work/run.py", line 10, in <module>',
    "    main()",
    '  File "/work/lib/solve.py", line 42, in main',
    "    return 1 / 0",
    "ZeroDivisionError: division by zero",
    '  File "/work/bad.py", line 3',
    "    print 'x'",
    "    ^^^^^^^^^",
    "SyntaxError: Missing parentheses in call to 'print'",
    filler(25)].join("\n");
  expect(summarize(output).errors).toEqual([
    { text: "ZeroDivisionError: division by zero", where: "/work/lib/solve.py:42", count: 1 },
    { text: "SyntaxError: Missing parentheses in call to 'print'", where: "/work/bad.py:3", count: 1 },
  ]);
});

test("LaTeX: '!' errors get the file being read and the l.<line> that follows", () => {
  const output = [filler(25),
    "(./book.tex (./chapters/02-waves.tex",
    "! Undefined control sequence.",
    "l.57 \\hbarr",
    "            \\omega",
    "! Undefined control sequence.",
    "l.88 \\hbarr",
    "Output written on book.pdf (12 pages).",
    filler(25)].join("\n");
  expect(summarize(output).errors).toEqual([{ text: "! Undefined control sequence.", where: "./chapters/02-waves.tex:57", count: 2 }]);
});

test("Rust and shell failures; a URL's host:port is not a file location", () => {
  const output = [filler(25),
    "error[E0308]: mismatched types",
    "  --> src/main.rs:4:5",
    "curl: (7) Failed to connect to example.com:443 after 3 ms",
    "sh: line 1: pdflatex: command not found",
    filler(25)].join("\n");
  expect(summarize(output).errors.map(({ where, text }) => [where, text])).toEqual([
    ["src/main.rs:4:5", "error[E0308]: mismatched types"],
    [undefined, "curl: (7) Failed to connect to example.com:443 after 3 ms"],
    [undefined, "sh: line 1: pdflatex: command not found"],
  ]);
});

test("the report keeps only status, distinct errors, the tail and the log; a short output is all tail", () => {
  const long = report(summarize([filler(50), "src/a.ts:1:1 error x", "src/a.ts:2:1 error x"].join("\n")), { exit: "exit 1", seconds: 2.04, log: "/data/rx/1.log" });
  expect(long.split("\n").slice(0, 3)).toEqual(["rx: exit 1 · 52 lines · 2.0 s", "errors (1 distinct of 2):", "  src/a.ts:1:1 · error x (×2)"]);
  expect(long).toContain("last 20 lines:\n");
  expect(long.trimEnd().endsWith("full log: /data/rx/1.log")).toBe(true);
  expect(long.split("\n").length).toBeLessThan(30);
  const short = report(summarize("compiled\nerror: one\n"), { exit: "exit 2", logError: "EPERM" });
  expect(short).toBe("rx: exit 2 · 2 lines\noutput:\n  compiled\n  error: one\nfull log not saved: EPERM\n");
  expect(longOutput("x\n".repeat(61))).toBe(true);
  expect(longOutput("x\n".repeat(10))).toBe(false);
});

test("rx runs the command, passes its status through and saves the whole output", async () => {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-rx-"));
  try {
    const script = "for (let i = 1; i <= 300; i++) console.log('line ' + i); console.error('src/x.ts:9:2 - error TS1005: x'); process.exitCode = 3";
    const failure = await promisify(execFile)(rx[0], [...rx.slice(1), "node", "-e", script], { env: { ...process.env, RYMOUX_RX_DIR: folder } }).catch((error) => error);
    expect(failure.code).toBe(3);
    expect(failure.stdout).toContain("rx: exit 3 · 301 lines");
    expect(failure.stdout).toContain("  src/x.ts:9:2 · error TS1005: x");
    expect(failure.stdout.split("\n").length).toBeLessThan(32);
    const [name] = await readdir(folder);
    const saved = await readFile(join(folder, name), "utf8");
    expect(saved).toContain("line 150\n");
    expect(saved).toContain("# exit 3 after");
    const missing = await promisify(execFile)(rx[0], [...rx.slice(1), "no-such-command-rymoux"], { env: { ...process.env, RYMOUX_RX_DIR: folder } }).catch((error) => error);
    expect(missing.code).toBe(127);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("the Claude Code hook replaces only long Bash output, never an rx call", async () => {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-rx-"));
  const hook = (event: object) => new Promise<string>((resolve, reject) => {
    const child = execFile(rx[0], [...rx.slice(1), "--claude-hook"], { env: { ...process.env, RYMOUX_RX_DIR: folder } }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.end(JSON.stringify(event));
  });
  try {
    const long = { stdout: filler(200) + "\nerror: boom at src/y.ts:3:4", stderr: "", interrupted: false, isImage: false };
    const replaced = JSON.parse(await hook({ tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: long }));
    expect(replaced.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(replaced.hookSpecificOutput.updatedToolOutput).toMatchObject({ stderr: "", interrupted: false, isImage: false });
    expect(replaced.hookSpecificOutput.updatedToolOutput.stdout).toContain("src/y.ts:3:4 · error: boom at");
    expect(await hook({ tool_name: "Bash", tool_input: { command: "rx npm test" }, tool_response: long })).toBe("");
    expect(await hook({ tool_name: "Bash", tool_input: { command: "ls" }, tool_response: { stdout: "a\nb", stderr: "" } })).toBe("");
    expect(await hook({ tool_name: "Read", tool_input: {}, tool_response: long })).toBe("");
    expect(await readdir(folder)).toHaveLength(1);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
