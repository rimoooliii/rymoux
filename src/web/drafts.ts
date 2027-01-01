// Unsent drafts, kept in the page's IndexedDB so that they survive switching conversations, a remount of the window and
// a restart of the app. One record per draft key: a session id, "new" for the new-conversation pane, or
// "side:<parent>:<tab>" for a side tab that has not been sent yet (dropped at the next start, with its tab).
import type { CodeRef } from "./codeLink.js";
export interface StoredQuote { text: string; sourceId?: string; formulaSource?: string; code?: CodeRef }
/** `speech`: recordings that are not written down yet (dictation.ts), as plain data: a stored file would be gone once the
 * record is written again. */
export interface Draft { text: string; files: File[]; quotes: StoredQuote[]; speech?: ArrayBuffer[] }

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
function queue<T>(work: (store: IDBObjectStore) => Promise<T>, mode: IDBTransactionMode = "readwrite") {
  const next = chain.then(async () => {
    const db = await database();
    return db ? work(db.transaction("drafts", mode).objectStore("drafts")) : undefined;
  });
  chain = next.catch(() => undefined);
  return next.catch(() => undefined);
}

export function loadDraft(key: string) {
  return queue(async (store) => {
    const draft = await new Promise<Draft | undefined>((resolve) => {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result as Draft | undefined);
      request.onerror = () => resolve(undefined);
    });
    // In WebKit a stored file is read from the record it came in, and is gone once that is written again: its contents
    // are taken out before the next write.
    return draft && { ...draft, files: await Promise.all(draft.files.map(async (file) => new File([await file.arrayBuffer()], file.name, file))) };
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
export function saveDraft(key: string, part: Partial<Draft>) {
  return queue((store) => new Promise<void>((resolve) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const next: Draft = { text: "", files: [], quotes: [], ...(request.result as Draft | undefined), ...part };
      const write = !next.text && !next.files.length && !next.quotes.length && !next.speech?.length ? store.delete(key) : store.put(next, key);
      write.onsuccess = () => resolve();
      write.onerror = () => resolve();
    };
    request.onerror = () => resolve();
  }));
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
