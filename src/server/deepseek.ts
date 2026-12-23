import { readFile } from "node:fs/promises";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { accessibleFile } from "./files.js";
import type { ConfigOption, RunEvent, Runtime, RuntimeConfig, TurnInput } from "./types.js";

interface Chunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_cache_hit_tokens?: number } | null;
  error?: { message: string };
}
const textTypes = /^(?:text\/|application\/(?:json|x-tex)$)/;
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
let desktopKey: string | null = null;

export function setDesktopDeepSeekKey(key: string | null) { desktopKey = key; }
export function desktopDeepSeekKey() { return desktopKey ?? undefined; }
export function deepSeekKey(config: RuntimeConfig) {
  return desktopKey ?? process.env[config.apiKeyEnv ?? "DEEPSEEK_API_KEY"];
}

export class DeepSeekRuntime implements Runtime {
  private controller?: AbortController;
  private models: { id: string }[] = [];
  private selected = "deepseek-flash";
  options: ConfigOption[] = [];
  alive = true;

  constructor(private config: RuntimeConfig, private emit: (event: RunEvent) => void, private fetcher = fetch) {}

  private async request(path: string, payload?: object, signal?: AbortSignal, key = deepSeekKey(this.config)) {
    if (!key) throw new Error("DeepSeek Authentication required，请设置 DEEPSEEK_API_KEY");
    const response = await this.fetcher(this.config.baseUrl + path, {
      method: payload ? "POST" : "GET", signal, redirect: "error",
      headers: { Authorization: "Bearer " + key, ...(payload ? { "Content-Type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok) {
      const text = (await response.text()).replaceAll(key, "[redacted]");
      throw new Error("DeepSeek HTTP " + response.status + " " + text);
    }
    return response;
  }

  async start() {
    if (!this.models.length) {
      const controller = new AbortController();
      this.controller = controller;
      try {
        const answer = await (await this.request("/models", undefined, controller.signal)).json() as { data: { id: string }[] };
        this.models = answer.data;
        if (!this.models.some((model) => model.id === this.selected)) this.selected = this.models[0]?.id ?? "";
        if (!this.selected) throw new Error("DeepSeek 未返回可用模型");
        this.updateOptions();
      } finally { this.controller = undefined; }
    }
    return "deepseek";
  }

  private updateOptions() {
    this.options = [{ id: "model", category: "model", name: "模型", type: "select", currentValue: this.selected,
      options: this.models.map(({ id }) => ({ value: id, name: id })) }];
  }

  async setOption(_id: string, key: string, value: string | boolean) {
    if (key !== "model" || typeof value !== "string" || !this.models.some((model) => model.id === value)) {
      throw new Error("DeepSeek 不支持该配置");
    }
    this.selected = value;
    this.updateOptions();
    return this.options;
  }

  async prompt(_id: string, input: TurnInput) {
    const controller = new AbortController();
    this.controller = controller;
    const key = deepSeekKey(this.config);
    try {
      const content: ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] = [];
      if (input.text.trim()) content.push({ type: "text", text: input.text });
      for (const attachment of input.attachments) {
        const file = await accessibleFile(input.cwd, attachment.path);
        if (imageTypes.has(file.type.mime)) {
          const bytes = await readFile(file.absolute);
          content.push({ type: "image_url", image_url: { url: "data:" + file.type.mime + ";base64," + bytes.toString("base64") } });
        } else if (textTypes.test(file.type.mime) && file.size <= 200_000) {
          const text = await readFile(file.absolute, "utf8");
          if (text.length <= 50_000) {
            content.push({ type: "text", text: "[附件: " + attachment.path + "]\n" + text });
            continue;
          }
          this.emit({ type: "warning", message: "DeepSeek 只读取 5 万字符以内的文本附件：" + attachment.name });
        } else {
          this.emit({ type: "warning", message: "DeepSeek 无法读取此类附件：" + attachment.name });
        }
      }
      if (!content.length) throw new Error("DeepSeek 没有可发送的文本或附件");
      const response = await this.request("/chat/completions", {
        model: input.model || this.selected, stream: true, stream_options: { include_usage: true },
        messages: [
          { role: "system", content: input.memory ?? "你无法访问用户的本地文件。" },
          ...(input.history ?? []),
          { role: "user", content: content.length === 1 && content[0].type === "text" ? content[0].text : content },
        ],
      }, controller.signal, key);
      if (!response.body) throw new Error("DeepSeek 返回了空的流");
      const events = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
      for await (const { data } of events) {
        if (data === "[DONE]") return "end_turn";
        const chunk = JSON.parse(data) as Chunk;
        if (chunk.error) {
          throw new Error(key ? chunk.error.message.replaceAll(key, "[redacted]") : chunk.error.message);
        }
        for (const choice of chunk.choices ?? []) {
          if (choice.delta?.content) this.emit({ type: "text", text: choice.delta.content });
        }
        if (chunk.usage) {
          this.emit({ type: "usage", usage: { input: chunk.usage.prompt_tokens, cached: chunk.usage.prompt_cache_hit_tokens ?? 0, output: chunk.usage.completion_tokens } });
        }
      }
      throw new Error("DeepSeek 流在结束标记前关闭");
    } catch (error) {
      if (controller.signal.aborted) return "cancelled";
      throw error;
    } finally { this.controller = undefined; }
  }

  async cancel() { this.controller?.abort(); }
  kill() { this.controller?.abort(); this.alive = false; }
  respond() {}
}
