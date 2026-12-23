// Write locks on files and folders, per working folder. Every session in a folder sees them. Held in memory only, so
// a restart releases them all; a worker releases its lock when it ends, is cancelled or crashes.
import { within } from "./workspace.js";

export interface Lock { item: string; parent: string; worker?: string; label: string; paths: string[] }

const overlap = (a: string[], b: string[]) => a.some((path) => within(path, b)) || b.some((path) => within(path, a));

export class Locks {
  private held = new Map<string, Lock[]>();

  /** The lock in `folder` that overlaps `paths`, other than `item`'s own. */
  holder(folder: string, paths: string[], item?: string) {
    return (this.held.get(folder) ?? []).find((lock) => lock.item !== item && overlap(lock.paths, paths));
  }
  acquire(folder: string, lock: Lock) {
    if (this.holder(folder, lock.paths, lock.item)) return false;
    this.held.set(folder, [...(this.held.get(folder) ?? []).filter(({ item }) => item !== lock.item), lock]);
    return true;
  }
  update(item: string, change: Partial<Lock>) {
    for (const locks of this.held.values()) for (const lock of locks) if (lock.item === item) Object.assign(lock, change);
  }
  release(item: string) {
    for (const [folder, locks] of this.held) {
      const rest = locks.filter((lock) => lock.item !== item);
      if (rest.length) this.held.set(folder, rest); else this.held.delete(folder);
    }
  }
  list(folder: string) { return [...this.held.get(folder) ?? []]; }
}
