// Specs (规范): the user's reusable instructions (a writing style, a review checklist), kept in Rymoux's own data
// folder. One is used for a whole project (every conversation in it), for one conversation (a main or a side one), or
// for a single message; the user picks, and agents can list and read them on demand, and save one when asked to.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { realpath } from "node:fs/promises";
import { existsSync } from "node:fs";
import { lightPolish } from "./polishes.js";
import { folderOf } from "./sessionFolder.js";
import { atomicJson, readJson, type Store } from "./store.js";
import type { SessionMeta } from "./types.js";

/** `by`: who wrote the current text. `previous`: the text before the last change, to go back to. `kind`: "polish" says how
 * dictation words what was said (polishes.ts); without it, it is for the agents. */
export interface Spec { id: string; kind?: "polish"; name: string; text: string; updatedAt: string; by?: "agent"; previous?: { text: string; updatedAt: string } }
export class SpecError extends Error {}
const file = (store: Store, kind?: Spec["kind"]) => join(store.root, kind ? "polishes.json" : "specs.json");
let writes: Promise<unknown> = Promise.resolve();

/** Those for the agents, or the polishes. */
export async function listSpecs(store: Store, kind?: Spec["kind"]) { return (await readJson<Spec[]>(file(store, kind))) ?? []; }
const kindOf = async (store: Store, id: string) => (await listSpecs(store, "polish")).some((spec) => spec.id === id) ? "polish" as const : undefined;
export async function saveSpec(store: Store, input: { id?: string; kind?: unknown; name?: unknown; text?: unknown }, by?: "agent") {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!name || name.length > 60) throw new SpecError("规范需要名称（不超过 60 字）");
  if (!text || text.length > 40_000) throw new SpecError("规范需要内容（不超过 4 万字）");
  const work = writes.then(async () => {
    const kind = input.id ? await kindOf(store, input.id) : input.kind === "polish" ? "polish" : undefined, specs = await listSpecs(store, kind);
    if (specs.some((spec) => spec.name === name && spec.id !== input.id)) throw new SpecError("已有同名的规范");
    const id = input.id ?? randomUUID();
    const old = specs.find((spec) => spec.id === input.id);
    if (input.id && !old) throw new SpecError("规范不存在");
    const previous = old && old.text !== text ? { text: old.text, updatedAt: old.updatedAt } : old?.previous;
    const spec: Spec = { id, ...(kind && { kind }), name, text, updatedAt: new Date().toISOString(), ...(by && { by }), ...(previous && { previous }) };
    await atomicJson(file(store, kind), [...specs.filter((item) => item.id !== id), spec]);
    return spec;
  });
  writes = work.catch(() => undefined);
  return work;
}
export async function removeSpec(store: Store, id: string) {
  if (id === lightPolish.id) throw new SpecError("默认的润色不能删除，可以修改");
  const work = writes.then(async () => {
    const kind = await kindOf(store, id);
    await atomicJson(file(store, kind), (await listSpecs(store, kind)).filter((spec) => spec.id !== id));
  });
  writes = work.catch(() => undefined);
  await work;
}

async function projectOf(meta: SessionMeta) {
  return meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd ? await realpath(meta.cwd).catch(() => meta.cwd) : undefined;
}
/** The specs in use for a conversation: its project's and its own. */
export async function activeSpecs(store: Store, meta: SessionMeta) {
  const project = await projectOf(meta);
  const ids = new Set([...(project ? (await store.projects())[project]?.specs ?? [] : []), ...meta.specs ?? []]);
  return (await listSpecs(store)).filter((spec) => ids.has(spec.id));
}
export const specBlock = (spec: Pick<Spec, "name" | "text">) => "<规范 name=\"" + spec.name.replace(/"/g, "'") + "\">\n" + spec.text + "\n</规范>";

// ---- the agents' tools
export async function listSpecsTool(store: Store, caller: string) {
  const meta = await store.get(caller);
  const active = new Set(meta ? (await activeSpecs(store, meta)).map(({ id }) => id) : []);
  return { specs: (await listSpecs(store)).map((spec) => ({ name: spec.name, in_use: active.has(spec.id), first_line: spec.text.split("\n").find((line) => line.trim())?.slice(0, 120) ?? "" })),
    note: "in_use 为 true 的规范已附在你的指令里；其他的在用户提到或任务需要时用 read_spec 读出全文再遵守。" };
}
export async function readSpecTool(store: Store, input: unknown) {
  const name = typeof (input as { name?: unknown })?.name === "string" ? (input as { name: string }).name.trim() : "";
  const spec = (await listSpecs(store)).find((item) => item.name === name);
  if (!spec) throw new SpecError("没有名为「" + name + "」的规范；用 list_specs 查看有哪些");
  return { name: spec.name, text: spec.text.slice(0, 20_000) };
}

/** Saves a spec for the user, who asked for it. It is not used anywhere until the user picks where. An existing one is
 *  only replaced when the call says so, and its text before the change stays restorable in the library. */
export async function saveSpecTool(store: Store, input: unknown) {
  const { name, text, update } = (input ?? {}) as { name?: unknown; text?: unknown; update?: unknown };
  const existing = (await listSpecs(store)).find((spec) => typeof name === "string" && spec.name === name.replace(/\s+/g, " ").trim());
  if (existing && update !== true) throw new SpecError("已有名为「" + existing.name + "」的规范。用户要更新它时加 update=true（先用 read_spec 读出原文再改）；否则换个名称");
  const spec = await saveSpec(store, { id: existing?.id, name, text }, "agent");
  return { saved: spec.name, updated: Boolean(existing), note: existing ? "已更新，上一版保留在规范库里，用户可以恢复。"
    : "已存入规范库。用户在输入框旁的「规范」里选择用于这条消息、本会话或本项目后才生效。" };
}

// ---- the agents' list of the project's conversations
/** Where a conversation's files are, when it has any: from the caller's working folder, or in full when it works elsewhere. */
async function filesFolder(store: Store, meta: SessionMeta, me: SessionMeta) {
  const folder = await folderOf(store, meta), path = folder && join(meta.cwd ?? store.sessionDir(meta.id), folder);
  return path && existsSync(path) ? { files: (meta.cwd && meta.cwd === me.cwd ? folder : path) + "/" } : {};
}
export async function listSessionsTool(store: Store, caller: string, input: unknown) {
  const me = await store.get(caller);
  if (!me) throw new SpecError("找不到调用的会话");
  const scope = (input as { scope?: unknown })?.scope === "all" ? "all" : "project";
  const project = await projectOf(me);
  const sessions = [];
  for (const meta of await store.list()) {
    if (meta.worker || (scope === "project" && await projectOf(meta) !== project)) continue;
    sessions.push({ session_id: meta.id, title: meta.title, kind: meta.kind === "side" ? "侧栏" : "主会话", ...(meta.parentId && { parent_id: meta.parentId }),
      updated: (meta.updatedAt ?? "").slice(0, 10), current: meta.id === caller || meta.id === me.parentId,
      ...await filesFolder(store, meta, me) });
  }
  sessions.sort((a, b) => b.updated.localeCompare(a.updated));
  return { scope, sessions: sessions.slice(0, 80), note: "用 read_history（session_id）读某个会话的原文；不必先问用户，用户已允许你查看。" };
}
