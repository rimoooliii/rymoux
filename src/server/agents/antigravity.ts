export const antigravityProfile = {
  config: { id: "google", label: "Antigravity", kind: "acp", command: "agy", args: ["acp"], readOnlyMode: "plan" },
  color: "#4c8df6", refreshModels: true,
  check: ["agy", "usage"],
  connected: (out: string, err: string) => !/not (?:logged|signed) in|authentication required/i.test(out + err),
  instructions: (model: string, _readOnly: boolean, style: boolean) =>
    style && /gemini/i.test(model) ? "行文要求：不讨好，不夸张，不自造术语。没有核对过的内容，明确说没有核对。" : undefined,
} as const;
