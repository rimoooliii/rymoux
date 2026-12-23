import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { errorEvidence, ndjson, numberPng, redactSample } from "./probe-fixtures.js";

const directory = fileURLToPath(new URL("../fixtures/deepseek/", import.meta.url));
const key = process.env.DEEPSEEK_API_KEY;
const base = "https://api.deepseek.com";
const model = "deepseek-flash";
const trace: unknown[] = [{ event: "start", at: new Date().toISOString() }];
let failed = false;

async function request(step: string, path: string, sample: string, payload?: object) {
  const started = performance.now();
  let response: Response | undefined;
  let chunks = 0;
  const raw: Uint8Array[] = [];
  try {
    response = await fetch(base + path, {
      method: payload ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + key,
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    });
    if (response.body) {
      for await (const chunk of response.body) {
        chunks++;
        raw.push(chunk);
      }
    }
    if (!response.ok) failed = true;
    trace.push({
      step, method: payload ? "POST" : "GET", path, sample, status: response.status,
      contentType: response.headers.get("content-type"), chunks, ms: Math.round(performance.now() - started),
    });
    console.log("deepseek " + step + " HTTP " + response.status);
  } catch (error) {
    failed = true;
    const evidence = errorEvidence(error);
    trace.push({
      step, path, status: response?.status, sample: response ? sample : undefined,
      error: evidence, chunks, ms: Math.round(performance.now() - started),
    });
    console.error(redactSample("deepseek " + step + " " + evidence.message));
  } finally {
    if (response) {
      const body = Buffer.concat(raw).toString("utf8");
      await writeFile(join(directory, sample), redactSample(body), { mode: 0o600 });
    }
  }
}

await mkdir(directory, { recursive: true });
try {
  if (!key) {
    failed = true;
    const error = "DEEPSEEK_API_KEY is not set or empty";
    trace.push({ step: "credential-preflight", error, requestsSent: 0 });
    console.error(error);
  } else {
    await request("streaming-text", "/chat/completions", "text.sse", {
      model, stream: true, messages: [{ role: "user", content: "Reply with just OK." }],
    });
    await request("models", "/models", "models.json");

    const test = numberPng();
    trace.push({ step: "image-expectation", model, expectedDigits: test.value });
    await request("image", "/chat/completions", "image.json", {
      model,
      stream: false,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: "What are the four digits in this image? Reply with only the digits." },
          { type: "image_url", image_url: { url: "data:image/png;base64," + test.png.toString("base64") } },
        ],
      }],
    });
  }
} finally {
  await writeFile(join(directory, "trace.ndjson"), ndjson(trace), { mode: 0o600 });
}
process.exitCode = failed ? 1 : 0;
