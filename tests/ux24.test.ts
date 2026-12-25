// UX24 (0.6.3): how each conversation was left is kept beyond the page, and goes when the conversation does.
import { beforeEach, expect, test, vi } from "vitest";

const kept = new Map<string, string>();
/** What a page finds after a start: the module anew, the storage as it was. */
const start = async () => { vi.resetModules(); return import("../src/web/places.js"); };
beforeEach(() => {
  kept.clear();
  // Object.keys lists the entries of a Storage, as it does here.
  vi.stubGlobal("localStorage", new Proxy({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
    { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
});

test("the place in a conversation and in its files comes back after a start", async () => {
  const page = await start();
  page.keepPlace("a", { reading: { id: "m7", offset: -120 } });
  page.keepFilePlace("a", "beds.py", { top: 2400 });
  page.keepFilePlace("a", "beds.py", { cursor: 31 });
  page.keepFilePlace("a", "plan.md", { preview: 900 });
  page.forgetFile("a", "plan.md");
  expect(kept.size).toBe(0); // scrolling does not write each time
  page.writePlaces();
  const next = await start();
  expect(next.placeOf("a")).toEqual({ reading: { id: "m7", offset: -120 }, files: { "beds.py": { top: 2400, cursor: 31 } } });
  next.keepPlace("a", { reading: undefined });
  next.writePlaces();
  expect((await start()).placeOf("a").reading).toBeUndefined();
});

test("side tabs keep their numbers; deleted conversations leave neither an entry nor a tab", async () => {
  const page = await start();
  page.keepPlace("a", { side: { tabs: [{ key: 3, id: "x" }, { key: 4, id: "y" }, { key: 8 }], active: 3, open: true } });
  page.keepPlace("b", { side: { tabs: [{ key: 9, id: "x" }], active: 9, open: true } });
  page.keepPlace("gone", { reading: { id: "m", offset: 0 } });
  page.writePlaces();
  kept.set("rymoux.leftWidth", "200");
  const next = await start();
  expect(next.storedTabs()).toEqual([{ parent: "a", key: 3 }, { parent: "a", key: 4 }, { parent: "a", key: 8 }, { parent: "b", key: 9 }]);
  next.prunePlaces(new Set(["a", "b", "y"]));
  next.writePlaces();
  expect([...kept.keys()].sort()).toEqual(["rymoux.leftWidth", "rymoux.place.a", "rymoux.place.b"]);
  expect(next.placeOf("a").side).toEqual({ tabs: [{ key: 4, id: "y" }, { key: 8 }], active: 4, open: true });
  expect(next.placeOf("b").side).toBeUndefined();
});
