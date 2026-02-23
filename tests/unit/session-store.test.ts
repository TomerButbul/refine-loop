import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SessionStore } from "../../src/session-store.js";
import type { Session } from "../../src/types.js";
import { rmSync } from "node:fs";
import { join } from "node:path";

function makeSession(id: string): Session {
  return {
    id,
    task: `task-${id}`,
    context: "",
    phase: "building",
    iteration: 1,
    maxIterations: 3,
    threshold: 8,
    currentCode: "",
    history: [],
  };
}

describe("SessionStore (in-memory)", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("starts empty", () => {
    expect(store.size).toBe(0);
    expect(store.keys()).toEqual([]);
  });

  it("set and get", () => {
    const session = makeSession("abc");
    store.set("abc", session);
    expect(store.get("abc")).toBe(session);
  });

  it("get returns undefined for missing key", () => {
    expect(store.get("missing")).toBeUndefined();
  });

  it("has returns true/false", () => {
    store.set("x", makeSession("x"));
    expect(store.has("x")).toBe(true);
    expect(store.has("y")).toBe(false);
  });

  it("delete removes entry", () => {
    store.set("x", makeSession("x"));
    expect(store.delete("x")).toBe(true);
    expect(store.has("x")).toBe(false);
    expect(store.size).toBe(0);
  });

  it("delete returns false for missing key", () => {
    expect(store.delete("missing")).toBe(false);
  });

  it("keys returns all keys", () => {
    store.set("a", makeSession("a"));
    store.set("b", makeSession("b"));
    expect(store.keys().sort()).toEqual(["a", "b"]);
  });

  it("values returns all sessions", () => {
    const s1 = makeSession("a");
    const s2 = makeSession("b");
    store.set("a", s1);
    store.set("b", s2);
    expect(store.values()).toContain(s1);
    expect(store.values()).toContain(s2);
  });

  it("size tracks count", () => {
    store.set("a", makeSession("a"));
    store.set("b", makeSession("b"));
    expect(store.size).toBe(2);
    store.delete("a");
    expect(store.size).toBe(1);
  });

  it("clear removes everything", () => {
    store.set("a", makeSession("a"));
    store.set("b", makeSession("b"));
    store.clear();
    expect(store.size).toBe(0);
    expect(store.keys()).toEqual([]);
  });
});

describe("SessionStore (file-backed)", () => {
  const testDir = join(import.meta.dirname ?? ".", "..", "..", "data", "sessions", "__test__");

  beforeEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("persists and loads sessions across restarts", () => {
    const store1 = new SessionStore(testDir);
    const session = makeSession("persist");
    store1.set("persist", session);

    session.phase = "complete";
    session.iteration = 3;
    store1.save("persist");

    const store2 = new SessionStore(testDir);
    expect(store2.size).toBe(1);
    const loaded = store2.get("persist")!;
    expect(loaded.phase).toBe("complete");
    expect(loaded.iteration).toBe(3);
  });
});
