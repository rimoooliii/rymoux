import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { modelEffort, supportedChoices } from "../src/server/modes.js";
import { system } from "../src/system/index.js";
import { coldCodexOptions } from "../src/server/codex.js";
import type { ConfigOption } from "../src/server/types.js";
import { repository } from "./git/fixture.js";

test("shows new visible Codex models before the first turn without changing the prior selection or duplicating entries", async () => {
  const { root } = await repository();
  const saved: ConfigOption[] = [
    { id: "model", name: "模型", category: "model", type: "select", currentValue: "old", options: [{ value: "old", name: "Existing" }] },
    { id: "effort", name: "强度", category: "thought_level", type: "select", currentValue: "high" },
  ];
  expect(await coldCodexOptions(saved, root)).toEqual(saved);
  await writeFile(join(root, "models_cache.json"), JSON.stringify({ models: [
    { slug: "gpt-6.3-astra", display_name: "GPT-6.3-Astra", visibility: "list" },
    { slug: "old", display_name: "Existing", visibility: "list" },
    { slug: "hidden", display_name: "Hidden", visibility: "hide" },
  ] }));
  const options = await coldCodexOptions(saved, root);
  expect(options[0].currentValue).toBe("old");
  expect(options[0].options).toEqual([{ value: "gpt-6.3-astra", name: "GPT-6.3-Astra" }, { value: "old", name: "Existing" }]);
  expect(options[1]).toEqual(saved[1]);
  expect(saved[0].options).toHaveLength(1);
  expect((await coldCodexOptions([], root))[0].options).toEqual(options[0].options);
});

test("the first Windows turn offers the selected model's own effort levels", async () => {
  const { root } = await repository();
  const entry = (slug: string, levels: string[]) => ({ slug, display_name: slug, visibility: "list",
    default_reasoning_level: "low", supported_reasoning_levels: levels.map(effort => ({ effort })) });
  await writeFile(join(root, "models_cache.json"), JSON.stringify({ models: [entry("large", ["low", "max"]), entry("small", ["low"])] }));
  const options = await coldCodexOptions([], root);
  if (!system.perModelEffort) {
    expect(options).toHaveLength(1);
    expect(modelEffort(options)).toBeUndefined();
    return;
  }
  expect(modelEffort(options)?.options?.map(item => item.value)).toEqual(["low", "max"]);
  expect(supportedChoices(options, { model: "small", effort: "max" })).toEqual({ model: "small", effort: "low" });
  expect(supportedChoices(options, { model: "large", effort: "max" }).effort).toBe("max");
  expect(options.find(option => option.id === "mode")?.currentValue).toBe("read-only");
});
