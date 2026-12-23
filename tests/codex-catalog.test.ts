import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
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
