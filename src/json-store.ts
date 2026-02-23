import { writeFileSync, readFileSync, readdirSync, unlinkSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Generic file-backed JSON store. Each entry is persisted as a separate
 * JSON file keyed by ID. Pass no directory for a fast in-memory-only store.
 */
export class JsonStore<T> {
  private items = new Map<string, T>();
  private persistDir: string | null;

  constructor(persistDir?: string | null) {
    this.persistDir = persistDir ?? null;

    if (this.persistDir) {
      mkdirSync(this.persistDir, { recursive: true });
      this.loadFromDisk();
    }
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  set(id: string, item: T): void {
    this.items.set(id, item);
    this.writeToDisk(id, item);
  }

  delete(id: string): boolean {
    const existed = this.items.delete(id);
    if (existed) this.removeFromDisk(id);
    return existed;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  keys(): string[] {
    return [...this.items.keys()];
  }

  values(): T[] {
    return [...this.items.values()];
  }

  entries(): [string, T][] {
    return [...this.items.entries()];
  }

  get size(): number {
    return this.items.size;
  }

  clear(): void {
    if (this.persistDir) {
      for (const id of this.items.keys()) {
        this.removeFromDisk(id);
      }
    }
    this.items.clear();
  }

  /**
   * Re-persist an item after in-place mutation.
   */
  save(id: string): void {
    const item = this.items.get(id);
    if (item) this.writeToDisk(id, item);
  }

  /**
   * Delete entries whose file on disk is older than maxAgeMs.
   * Returns the number of entries deleted.
   * Only works with a persistDir; no-ops for in-memory stores.
   */
  expireOlderThan(maxAgeMs: number): number {
    if (!this.persistDir) return 0;

    const now = Date.now();
    let deleted = 0;

    for (const id of [...this.items.keys()]) {
      const filePath = join(this.persistDir, `${id}.json`);
      try {
        const stat = statSync(filePath);
        if (now - stat.mtimeMs > maxAgeMs) {
          this.items.delete(id);
          this.removeFromDisk(id);
          deleted++;
        }
      } catch {
        // file missing — clean up the in-memory entry
        this.items.delete(id);
        deleted++;
      }
    }

    return deleted;
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private writeToDisk(id: string, item: T): void {
    if (!this.persistDir) return;
    writeFileSync(join(this.persistDir, `${id}.json`), JSON.stringify(item, null, 2));
  }

  private removeFromDisk(id: string): void {
    if (!this.persistDir) return;
    try {
      unlinkSync(join(this.persistDir, `${id}.json`));
    } catch {
      // file may not exist
    }
  }

  private loadFromDisk(): void {
    if (!this.persistDir) return;
    let files: string[];
    try {
      files = readdirSync(this.persistDir).filter((f) => f.endsWith(".json"));
    } catch {
      return;
    }

    for (const file of files) {
      try {
        const data = readFileSync(join(this.persistDir!, file), "utf-8");
        const item = JSON.parse(data) as T;
        const id = file.replace(/\.json$/, "");
        this.items.set(id, item);
      } catch {
        // skip malformed
      }
    }
  }
}
