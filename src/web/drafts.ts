// Unsent drafts, kept in the page's IndexedDB so that they survive switching conversations, a remount of the window and
// a restart of the app. One record per draft key: a session id, "new" for the new-conversation pane, or
// "side:<parent>:<tab>" for a side tab that has not been sent yet (dropped at the next start, with its tab).
import type { CodeRef } from "./codeLink.js";
export interface StoredQuote { text: string; sourceId?: string; formulaSource?: string; code?: CodeRef }
/** `speech`: recordings that are not written down yet (dictation.ts). */
export interface Draft { text: string; files: File[]; quotes: StoredQuote[]; speech?: ArrayBuffer[] }
/** Files are kept as plain data: in WebKit a stored file is gone once its record is written again. Up to 0.7.9 they were
 * stored as files. */
interface Kept { name: string; type: string; lastModified: number; data: ArrayBuffer }
type Stored = Omit<Draft, "files"> & { files: (Kept | File)[] };
/** The contents of the files at hand, read once; undefined for one that is not there any more. */
const contents = new WeakMap<File, Promise<Kept | undefined>>();
function keep(file: File) {
  let kept = contents.get(file);
  if (!kept) contents.set(file, kept = file.arrayBuffer().then((data) => ({ name: file.name, type: file.type, lastModified: file.lastModified, data }), () => undefined));
  return kept;
}
const present = <T,>(all: (T | undefined)[]) => all.filter((one) => one !== undefined);

let opening: Promise<IDBDatabase | undefined> | undefined;
function database() {
  return opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open("rymoux-drafts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts");
      request.onsuccess = () => resolve(request.result);
      // No storage (private mode, a broken profile): drafts then last as long as the page.
      request.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

let chain: Promise<unknown> = Promise.resolve();
/** `ready`: what the work needs; a transaction would end while waiting for it. */
function queue<T>(work: (store: IDBObjectStore) => Promise<T>, mode: IDBTransactionMode = "readwrite", ready?: Promise<unknown>) {
  const next = chain.then(async () => {
    await ready;
    const db = await database();
    return db ? work(db.transaction("drafts", mode).objectStore("drafts")) : undefined;
  });
  chain = next.catch(() => undefined);
  return next.catch(() => undefined);
}

export function loadDraft(key: string) {
  return queue(async (store) => {
    const draft = await new Promise<Stored | undefined>((resolve) => {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result as Stored | undefined);
      request.onerror = () => resolve(undefined);
    });
    return draft && { ...draft, files: present(await Promise.all(draft.files.map(async (stored) => {
      const kept = stored instanceof File ? await keep(stored) : stored, file = kept && new File([kept.data], kept.name, kept);
      if (file) contents.set(file, Promise.resolve(kept));
      return file;
    }))) };
  }, "readonly");
}
/** All drafts, for restoring quoted passages at start. */
export function loadDrafts() {
  return queue((store) => new Promise<Record<string, Draft>>((resolve) => {
    const result: Record<string, Draft> = {};
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return resolve(result);
      result[String(entry.key)] = entry.value as Draft;
      entry.continue();
    };
    cursor.onerror = () => resolve(result);
  }), "readonly");
}
/** Merges `part` into the draft of `key`; an empty draft is removed. Writes keep their order. */
export function saveDraft(key: string, { files, ...part }: Partial<Draft>) {
  let kept: Kept[] | undefined;
  const ready = files && Promise.all(files.map(keep)).then((all) => { kept = present(all); });
  return queue((store) => new Promise<void>((resolve) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const next: Stored = { text: "", files: [], quotes: [], ...(request.result as Stored | undefined), ...part, ...(kept && { files: kept }) };
      const write = !next.text && !next.files.length && !next.quotes.length && !next.speech?.length ? store.delete(key) : store.put(next, key);
      write.onsuccess = () => resolve();
      write.onerror = () => resolve();
    };
    request.onerror = () => resolve();
  }), "readwrite", ready);
}
export function dropDrafts(match: (key: string) => boolean) {
  return queue((store) => new Promise<void>((resolve) => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return resolve();
      if (match(String(entry.key))) entry.delete();
      entry.continue();
    };
    cursor.onerror = () => resolve();
  }));
}
