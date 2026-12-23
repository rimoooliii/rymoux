import { randomBytes, randomInt } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

export const providerEnv = [
  "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
  "OPENAI_API_KEY", "CODEX_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "DEEPSEEK_API_KEY",
];

export function redactSample(value: string): string {
  for (const name of providerEnv) {
    const secret = process.env[name];
    if (secret) value = value.replaceAll(secret, "[redacted]");
  }
  return value
    .replace(/\bBearer +[\w.+/=-]+/gi, "[redacted]")
    .replace(/\bsk-[\w-]+/gi, "[redacted]")
    .replace(/sk-|authorization|api_key/gi, "[redacted]");
}

export function errorEvidence(error: unknown) {
  if (!(error instanceof Error)) return { message: String(error) };
  const code = "code" in error ? error.code : undefined;
  const data = "data" in error ? error.data : undefined;
  const cause = error.cause instanceof Error ? error.cause.message : error.cause;
  return { name: error.name, message: error.message, code, data, cause };
}

export function ndjson(records: readonly unknown[]): string {
  return records.map((record) => redactSample(JSON.stringify(record)) + "\n").join("");
}

// The probe draws digits into test pixels directly so it requires no font or image packages.
const digits = [
  ["01110", "11011", "11011", "11011", "11011", "11011", "01110"],
  ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  ["01110", "11011", "00011", "00110", "01100", "11000", "11111"],
  ["11110", "00011", "00011", "01110", "00011", "00011", "11110"],
  ["00011", "00111", "01111", "11011", "11111", "00011", "00011"],
  ["11111", "11000", "11000", "11110", "00011", "00011", "11110"],
  ["01110", "11000", "11000", "11110", "11011", "11011", "01110"],
  ["11111", "00011", "00110", "00110", "01100", "01100", "01100"],
  ["01110", "11011", "11011", "01110", "11011", "11011", "01110"],
  ["01110", "11011", "11011", "01111", "00011", "00011", "01110"],
];

function pngChunk(type: string, data = Buffer.alloc(0)): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, chunk.length - 4)), chunk.length - 4);
  return chunk;
}

function rgbPng(width: number, height: number, pixels: Buffer): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;
  const rows = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND"),
  ]);
}

export function numberPng(exclude: readonly string[] = []) {
  let value: string;
  do value = String(randomInt(1000, 10000));
  while (exclude.includes(value));

  const scale = 12;
  const width = 336;
  const height = 132;
  const pixels = Buffer.alloc(width * height * 3, 255);
  Array.from(value, Number).forEach((digit, index) => {
    digits[digit].forEach((row, y) => {
      Array.from(row).forEach((ink, x) => {
        if (ink !== "1") return;
        for (let dy = 0; dy < scale; dy++) {
          const offset = ((24 + y * scale + dy) * width + 30 + (index * 6 + x) * scale) * 3;
          pixels.fill(0, offset, offset + scale * 3);
        }
      });
    });
  });
  return { value, png: rgbPng(width, height, pixels) };
}

export function largePng(): Buffer {
  // A 1080p synthetic test target between 3 MB and 3 MiB, with no desktop data.
  const width = 1920;
  const height = 1080;
  const pixels = Buffer.alloc(width * height * 3, 242);
  randomBytes(width * 3 * 535).copy(pixels, width * 3 * 40);
  return rgbPng(width, height, pixels);
}

export function notePdf(): Buffer {
  const text = "BT /F1 28 Tf 50 720 Td (COBALT-HERON) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
