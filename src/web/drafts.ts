// Unsent drafts, kept in the page's IndexedDB so that they survive switching conversations, a remount of the window and
// a restart of the app. One record per draft key: a session id, "new" for the new-conversation pane, or
// "side:<parent>:<tab>" for a side tab that has not been sent yet (dropped when the tab is no longer restored).
import { pageSystem } from "../system/page.js";
import type { CodeRef } from "./codeLink.js";
export interface StoredQuote { text: string; sourceId?: string; formulaSource?: string; code?: CodeRef }
export interface VoiceDraft { id: string; audio: ArrayBuffer[]; raw: string; style?: string }
export interface Draft { voice?: VoiceDraft; text: string; files: File[]; quotes: StoredQuote[] }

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

// A reload can abort an IndexedDB transaction. Leave only a marker (never text) until the clear commits.
const clearedKey = (key: string) => "rymoux.cleared." + key;
export function markDraftCleared(key?: string) {
  if (pageSystem.command && key) localStorage.setItem(clearedKey(key), crypto.randomUUID());
}
export function loadDraft(key: string) {
  return queue((store) => new Promise<Draft | undefined>((resolve) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const value = request.result as Draft | undefined;
      if (value && pageSystem.command && localStorage.getItem(clearedKey(key))) value.text = "";
      resolve(value);
    };
    request.onerror = () => resolve(undefined);
  }), "readonly");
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
  const cleared = pageSystem.command && part.text !== undefined && localStorage.getItem(clearedKey(key));
  // A successful request can still belong to an aborted transaction when the window closes.
  const commit = Boolean(pageSystem.command);
  return queue((store) => new Promise<boolean>((resolve) => {
    if (commit) store.transaction.onabort = () => resolve(false);
    const request = store.get(key);
    request.onsuccess = () => {
      const next: Draft = { text: "", files: [], quotes: [], ...(request.result as Draft | undefined), ...part };
      const write = !next.text && !next.files.length && !next.quotes.length && !next.voice ? store.delete(key) : store.put(next, key);
      if (cleared || commit) store.transaction.oncomplete = () => {
        if (cleared && localStorage.getItem(clearedKey(key)) === cleared) localStorage.removeItem(clearedKey(key));
        resolve(true);
      };
      if (!commit) write.onsuccess = () => resolve(true);
      write.onerror = () => resolve(false);
    };
    request.onerror = () => resolve(false);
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
