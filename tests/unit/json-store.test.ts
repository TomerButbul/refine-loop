import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { JsonStore } from "../../src/json-store.js";
import { rmSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";

interface TestItem {
  id: string;
  value: string;
}

const testDir = join(import.meta.dirname ?? ".", "..", "..", "data", "__json_store_test__");

describe("JsonStore (in-memory)", () => {
  let store: JsonStore<TestItem>;

  beforeEach(() => {
    store = new JsonStore<TestItem>();
  });

  it("starts empty", () => {
    expect(store.size).toBe(0);
    expect(store.keys()).toEqual([]);
  });

  it("set and get", () => {
    const item = { id: "a", value: "hello" };
    store.set("a", item);
    expect(store.get("a")).toBe(item);
  });

  it("get returns undefined for missing key", () => {
    expect(store.get("missing")).toBeUndefined();
  });

  it("has returns true/false", () => {
    store.set("x", { id: "x", value: "v" });
    expect(store.has("x")).toBe(true);
    expect(store.has("y")).toBe(false);
  });

  it("delete removes entry", () => {
    store.set("x", { id: "x", value: "v" });
    expect(store.delete("x")).toBe(true);
    expect(store.has("x")).toBe(false);
  });

  it("delete returns false for missing key", () => {
    expect(store.delete("nope")).toBe(false);
  });

  it("keys/values/entries", () => {
    store.set("a", { id: "a", value: "1" });
    store.set("b", { id: "b", value: "2" });
    expect(store.keys().sort()).toEqual(["a", "b"]);
    expect(store.values()).toHaveLength(2);
    expect(store.entries()).toHaveLength(2);
  });

  it("size tracks count", () => {
    store.set("a", { id: "a", value: "1" });
    store.set("b", { id: "b", value: "2" });
    expect(store.size).toBe(2);
    store.delete("a");
    expect(store.size).toBe(1);
  });

  it("clear removes everything", () => {
    store.set("a", { id: "a", value: "1" });
    store.clear();
    expect(store.size).toBe(0);
  });

  it("expireOlderThan is a no-op without persistDir", () => {
    store.set("a", { id: "a", value: "1" });
    expect(store.expireOlderThan(0)).toBe(0);
    expect(store.size).toBe(1);
  });
});

describe("JsonStore (file-backed)", () => {
  beforeEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("creates directory on construction", () => {
    new JsonStore<TestItem>(testDir);
    expect(readdirSync(testDir)).toEqual([]);
  });

  it("persists items to JSON files", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("abc", { id: "abc", value: "hello" });
    expect(readdirSync(testDir)).toContain("abc.json");
  });

  it("loads items from disk on construction", () => {
    const store1 = new JsonStore<TestItem>(testDir);
    store1.set("s1", { id: "s1", value: "one" });
    store1.set("s2", { id: "s2", value: "two" });

    const store2 = new JsonStore<TestItem>(testDir);
    expect(store2.size).toBe(2);
    expect(store2.get("s1")!.value).toBe("one");
    expect(store2.get("s2")!.value).toBe("two");
  });

  it("delete removes file from disk", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("x", { id: "x", value: "v" });
    store.delete("x");
    expect(readdirSync(testDir)).not.toContain("x.json");
  });

  it("clear removes all files", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("a", { id: "a", value: "1" });
    store.set("b", { id: "b", value: "2" });
    store.clear();
    expect(readdirSync(testDir)).toHaveLength(0);
  });

  it("save persists in-place mutations", () => {
    const store1 = new JsonStore<TestItem>(testDir);
    const item = { id: "mut", value: "original" };
    store1.set("mut", item);

    item.value = "mutated";
    store1.save("mut");

    const store2 = new JsonStore<TestItem>(testDir);
    expect(store2.get("mut")!.value).toBe("mutated");
  });

  it("survives simulated restart", () => {
    const store1 = new JsonStore<TestItem>(testDir);
    store1.set("persist", { id: "persist", value: "survives" });

    const store2 = new JsonStore<TestItem>(testDir);
    expect(store2.size).toBe(1);
    expect(store2.get("persist")!.value).toBe("survives");
  });
});

describe("JsonStore expiry", () => {
  beforeEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("expires entries older than maxAgeMs", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("old", { id: "old", value: "ancient" });
    store.set("new", { id: "new", value: "fresh" });

    // Backdate the "old" file by 2 hours
    const oldFile = join(testDir, "old.json");
    const pastTime = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(oldFile, pastTime, pastTime);

    const deleted = store.expireOlderThan(1 * 60 * 60 * 1000); // 1 hour
    expect(deleted).toBe(1);
    expect(store.has("old")).toBe(false);
    expect(store.has("new")).toBe(true);
    expect(readdirSync(testDir)).toEqual(["new.json"]);
  });

  it("returns 0 when nothing is expired", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("fresh", { id: "fresh", value: "new" });

    const deleted = store.expireOlderThan(24 * 60 * 60 * 1000);
    expect(deleted).toBe(0);
    expect(store.size).toBe(1);
  });

  it("cleans up in-memory entry when file is missing", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("ghost", { id: "ghost", value: "boo" });

    // Manually remove the file but leave the in-memory entry
    rmSync(join(testDir, "ghost.json"), { force: true });

    const deleted = store.expireOlderThan(0);
    expect(deleted).toBe(1);
    expect(store.has("ghost")).toBe(false);
  });

  it("expires all when maxAgeMs is 0", () => {
    const store = new JsonStore<TestItem>(testDir);
    store.set("a", { id: "a", value: "1" });
    store.set("b", { id: "b", value: "2" });

    // Need to ensure files are at least 1ms old for mtime comparison
    const past = new Date(Date.now() - 100);
    utimesSync(join(testDir, "a.json"), past, past);
    utimesSync(join(testDir, "b.json"), past, past);

    const deleted = store.expireOlderThan(0);
    expect(deleted).toBe(2);
    expect(store.size).toBe(0);
  });
});
