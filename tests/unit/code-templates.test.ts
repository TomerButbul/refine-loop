import { describe, it, expect } from "vitest";
import {
  generateFirstPassCode,
  generateFixedCode,
  getFirstPassCode,
} from "../../bench/code-templates.js";
import { taskIds } from "../../bench/tasks.js";

describe("getFirstPassCode", () => {
  it("returns non-empty code for all 10 tasks", () => {
    for (const taskId of taskIds) {
      const code = getFirstPassCode(taskId);
      expect(code.length).toBeGreaterThan(100);
    }
  });

  it("returns empty string for unknown task", () => {
    expect(getFirstPassCode("nonexistent")).toBe("");
  });

  it("code contains deliberate bug comments", () => {
    const code = getFirstPassCode("cron-parser");
    expect(code).toContain("BUG");
  });
});

describe("generateFirstPassCode", () => {
  it("includes base code for the task", () => {
    const code = generateFirstPassCode("cron-parser", 42, 3);
    expect(code).toContain("parseCron");
  });

  it("includes trial-specific comment", () => {
    const code = generateFirstPassCode("cron-parser", 42, 3);
    expect(code).toContain("Trial seed: 42");
    expect(code).toContain("active bugs: 3");
  });

  it("produces different output for different seeds", () => {
    const code1 = generateFirstPassCode("cron-parser", 42, 3);
    const code2 = generateFirstPassCode("cron-parser", 99, 5);
    expect(code1).not.toBe(code2);
  });

  it("returns fallback for unknown task", () => {
    const code = generateFirstPassCode("nonexistent", 42, 0);
    expect(code).toContain("no template");
  });
});

describe("generateFixedCode", () => {
  it("includes base fixed code for the task", () => {
    const code = generateFixedCode("lru-cache-ttl", 3, 4);
    expect(code).toContain("LRUCache");
    expect(code).toContain("destroy");
  });

  it("includes fix completeness comment", () => {
    const code = generateFixedCode("lru-cache-ttl", 3, 4);
    expect(code).toContain("Fix completeness: 75%");
    expect(code).toContain("3/4 bugs addressed");
  });

  it("shows 100% when all bugs fixed", () => {
    const code = generateFixedCode("lru-cache-ttl", 5, 5);
    expect(code).toContain("Fix completeness: 100%");
  });

  it("handles zero total bugs", () => {
    const code = generateFixedCode("lru-cache-ttl", 0, 0);
    expect(code).toContain("Fix completeness: 100%");
  });

  it("returns fallback for unknown task", () => {
    const code = generateFixedCode("nonexistent", 0, 0);
    expect(code).toContain("no template");
  });

  it("fixed code does NOT contain BUG comments", () => {
    for (const taskId of taskIds) {
      const base = generateFixedCode(taskId, 0, 0);
      // The fix comment line is fine, but the main code body should not have BUG markers
      const lines = base.split("\n").filter((l) => !l.startsWith("// Fix completeness"));
      const bugLines = lines.filter((l) => l.includes("// BUG:"));
      expect(bugLines).toHaveLength(0);
    }
  });
});
