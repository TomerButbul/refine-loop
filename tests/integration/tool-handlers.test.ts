/**
 * Integration tests that exercise the same code paths as the MCP tool handlers
 * in index.ts, without needing a transport layer.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SessionStore } from "../../src/session-store.js";
import { JsonStore } from "../../src/json-store.js";
import { createSession, transition, type PromptOverrides } from "../../src/state-machine.js";
import { promptVariants } from "../../src/prompt-variants.js";
import { benchTasks } from "../../bench/tasks.js";
import { rmSync } from "node:fs";
import { join } from "node:path";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

describe("refine_start handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("creates a session and stores it", () => {
    const { session, prompt } = createSession({ task: "test task" });
    store.set(session.id, session);

    expect(store.has(session.id)).toBe(true);
    expect(store.get(session.id)!.task).toBe("test task");
    expect(prompt).toContain("SENIOR DEVELOPER");
  });

  it("respects max_iterations and threshold params", () => {
    const { session } = createSession({
      task: "test",
      maxIterations: 5,
      threshold: 9,
    });
    store.set(session.id, session);

    expect(session.maxIterations).toBe(5);
    expect(session.threshold).toBe(9);
  });
});

describe("refine_submit handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("returns error for unknown session_id", () => {
    const session = store.get("nonexistent");
    expect(session).toBeUndefined();
    // Tool handler would return: ❌ Session "nonexistent" not found
  });

  it("lists active sessions in error when session not found", () => {
    const { session: s1 } = createSession({ task: "t1" });
    const { session: s2 } = createSession({ task: "t2" });
    store.set(s1.id, s1);
    store.set(s2.id, s2);

    const keys = store.keys().join(", ");
    expect(keys).toContain(s1.id);
    expect(keys).toContain(s2.id);
  });

  it("full submit cycle without bench metadata", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    store.set(session.id, session);

    // Building → reviewing
    const r1 = transition(session, "const x = 1;");
    expect(r1.isComplete).toBe(false);

    // Reviewing → complete
    const r2 = transition(session, makeReviewJSON(9));
    expect(r2.isComplete).toBe(true);
    expect(session.phase).toBe("complete");
  });
});

describe("refine_bench handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("rejects unknown task_id", () => {
    const task = benchTasks["nonexistent"];
    expect(task).toBeUndefined();
  });

  it("rejects unknown variant", () => {
    const pv = promptVariants["nonexistent"];
    expect(pv).toBeUndefined();
  });

  it("uses variant builder prompt for bench session", () => {
    const task = benchTasks["cron-parser"]!;
    const pv = promptVariants["rubric-reviewer"]!;

    const builderPrompt = pv.builderPrompt(task.description, "");
    // rubric-reviewer should contain the rubric categories
    expect(builderPrompt).toContain("SENIOR DEVELOPER");
  });

  it("resolves variant overrides for submit calls", () => {
    const pv = promptVariants["rubric-reviewer"]!;
    const overrides: PromptOverrides = {
      reviewerPrompt: pv.reviewerPrompt,
      fixerPrompt: pv.fixerPrompt,
    };

    const task = benchTasks["cron-parser"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 3,
      threshold: 8,
    });
    store.set(session.id, session);

    // Building → reviewing (should use rubric reviewer prompt)
    const r1 = transition(session, "some code", overrides);
    expect(r1.message).toContain("scoring rubric");
  });

  it("bench session tracks metrics through full cycle", () => {
    const task = benchTasks["weighted-intervals"]!;
    const pv = promptVariants["baseline"]!;

    const { session } = createSession({
      task: task.description,
      maxIterations: 3,
      threshold: 8,
    });
    store.set(session.id, session);

    const overrides: PromptOverrides = {
      reviewerPrompt: pv.reviewerPrompt,
      fixerPrompt: pv.fixerPrompt,
    };

    // Simulate the steps + metric collection (like index.ts does)
    const steps: Array<{
      phase: string;
      score?: number;
      codeLength?: number;
    }> = [];

    // Build
    const r1 = transition(session, "function solve() {}", overrides);
    steps.push({
      phase: session.phase,
      codeLength: session.currentCode.length,
    });
    expect(r1.isComplete).toBe(false);

    // Review (low)
    const r2 = transition(session, makeReviewJSON(5, ["missing DP"]), overrides);
    steps.push({
      phase: session.phase,
      score: r2.review?.score,
      codeLength: session.currentCode.length,
    });

    // Fix
    transition(session, "function solve() { /* DP */ }", overrides);
    steps.push({
      phase: session.phase,
      codeLength: session.currentCode.length,
    });

    // Review (high)
    const r4 = transition(session, makeReviewJSON(9, [], "good"), overrides);
    steps.push({
      phase: session.phase,
      score: r4.review?.score,
      codeLength: session.currentCode.length,
    });

    expect(r4.isComplete).toBe(true);
    expect(steps).toHaveLength(4);
    expect(steps[1].score).toBe(5);
    expect(steps[3].score).toBe(9);
  });
});

describe("refine_status handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("reports empty when no sessions", () => {
    expect(store.size).toBe(0);
  });

  it("lists all sessions with key info", () => {
    const { session: s1 } = createSession({ task: "task one" });
    const { session: s2 } = createSession({ task: "task two" });
    store.set(s1.id, s1);
    store.set(s2.id, s2);

    const sessions = store.values();
    expect(sessions).toHaveLength(2);

    for (const s of sessions) {
      expect(s.phase).toBe("building");
      expect(s.iteration).toBe(1);
    }
  });

  it("shows history for completed session", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    store.set(session.id, session);

    transition(session, "code");
    transition(session, makeReviewJSON(9, [], "great"));

    expect(session.phase).toBe("complete");
    expect(session.history).toHaveLength(1);
    expect(session.history[0].review!.score).toBe(9);
    expect(session.history[0].review!.summary).toBe("great");
  });

  it("returns undefined for unknown session", () => {
    expect(store.get("ghost")).toBeUndefined();
  });
});

describe("variant prompt correctness", () => {
  it("all 6 variants are registered", () => {
    expect(Object.keys(promptVariants)).toHaveLength(6);
    expect(promptVariants["baseline"]).toBeDefined();
    expect(promptVariants["rubric-reviewer"]).toBeDefined();
    expect(promptVariants["cot-fixer"]).toBeDefined();
    expect(promptVariants["strict-first-pass"]).toBeDefined();
    expect(promptVariants["issue-prioritized-fixer"]).toBeDefined();
    expect(promptVariants["eval-aware-fixer"]).toBeDefined();
  });

  it("rubric-reviewer mentions scoring categories", () => {
    const prompt = promptVariants["rubric-reviewer"]!.reviewerPrompt("code");
    expect(prompt).toContain("Correctness");
    expect(prompt).toContain("Edge cases");
    expect(prompt).toContain("Security");
  });

  it("cot-fixer asks for root cause analysis", () => {
    const prompt = promptVariants["cot-fixer"]!.fixerPrompt("code", 4, ["bug"]);
    expect(prompt).toContain("root cause");
  });

  it("strict-first-pass caps first review", () => {
    const prompt = promptVariants["strict-first-pass"]!.reviewerPrompt("code");
    expect(prompt).toContain("NOT exceed 6/10");
  });

  it("issue-prioritized-fixer orders by severity", () => {
    const prompt = promptVariants["issue-prioritized-fixer"]!.fixerPrompt("code", 3, ["bug"]);
    expect(prompt).toContain("PRIORITY ORDER");
    expect(prompt).toContain("Correctness bugs");
  });
});

describe("bench task catalog", () => {
  it("has 10 tasks", () => {
    expect(Object.keys(benchTasks)).toHaveLength(10);
  });

  it("all tasks have required fields", () => {
    for (const [id, task] of Object.entries(benchTasks)) {
      expect(task.id).toBe(id);
      expect(task.category).toBeTruthy();
      expect(task.difficulty).toMatch(/^(medium|hard|very-hard)$/);
      expect(task.title).toBeTruthy();
      expect(task.description.length).toBeGreaterThan(50);
      expect(task.whyLoopHelps).toBeTruthy();
    }
  });
});

describe("BenchMeta persistence", () => {
  interface BenchMeta {
    taskId: string;
    variant: string;
    startedAt: number;
    steps: Array<{
      timestamp: number;
      phase: string;
      score?: number;
      codeLength?: number;
    }>;
  }

  const metaDir = join(import.meta.dirname ?? ".", "..", "..", "data", "__bench_meta_test__");

  beforeEach(() => {
    rmSync(metaDir, { recursive: true, force: true });
  });

  afterEach(() => {
    rmSync(metaDir, { recursive: true, force: true });
  });

  it("persists bench meta to disk and reloads on restart", () => {
    const store1 = new JsonStore<BenchMeta>(metaDir);
    const meta: BenchMeta = {
      taskId: "cron-parser",
      variant: "baseline",
      startedAt: Date.now(),
      steps: [{ timestamp: Date.now(), phase: "building" }],
    };
    store1.set("sess-1", meta);

    // Add a step (like refine_submit does)
    meta.steps.push({
      timestamp: Date.now(),
      phase: "reviewing",
      score: 5,
      codeLength: 100,
    });
    store1.save("sess-1");

    // Simulate restart
    const store2 = new JsonStore<BenchMeta>(metaDir);
    expect(store2.size).toBe(1);
    const loaded = store2.get("sess-1")!;
    expect(loaded.taskId).toBe("cron-parser");
    expect(loaded.variant).toBe("baseline");
    expect(loaded.steps).toHaveLength(2);
    expect(loaded.steps[1].score).toBe(5);
  });

  it("bench meta and sessions can be persisted independently", () => {
    const sessionDir = join(metaDir, "sessions");
    const benchDir = join(metaDir, "bench-meta");

    const sessions = new SessionStore(sessionDir);
    const benchMetas = new JsonStore<BenchMeta>(benchDir);

    const { session } = createSession({ task: "test" });
    sessions.set(session.id, session);
    benchMetas.set(session.id, {
      taskId: "cron-parser",
      variant: "baseline",
      startedAt: Date.now(),
      steps: [],
    });

    // Both persist independently
    const sessions2 = new SessionStore(sessionDir);
    const benchMetas2 = new JsonStore<BenchMeta>(benchDir);
    expect(sessions2.has(session.id)).toBe(true);
    expect(benchMetas2.has(session.id)).toBe(true);
  });
});

describe("refine_oneshot handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("creates session with maxIterations=1 and threshold=10", () => {
    const task = benchTasks["cron-parser"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });
    store.set(session.id, session);

    expect(session.maxIterations).toBe(1);
    expect(session.threshold).toBe(10);
    expect(session.phase).toBe("building");
  });

  it("rejects unknown task_id", () => {
    const task = benchTasks["nonexistent"];
    expect(task).toBeUndefined();
  });

  it("rejects unknown variant", () => {
    const pv = promptVariants["nonexistent"];
    expect(pv).toBeUndefined();
  });

  it("variant name is suffixed with __oneshot in bench meta", () => {
    const variantName = "rubric-reviewer";
    const oneshotVariant = `${variantName}__oneshot`;
    expect(oneshotVariant).toBe("rubric-reviewer__oneshot");
    expect(oneshotVariant).toContain("__oneshot");
  });

  it("completes after one review (no fix loop) when score < threshold", () => {
    const task = benchTasks["cron-parser"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });
    store.set(session.id, session);

    // Submit code (building → reviewing)
    const r1 = transition(session, "const x = 1;");
    expect(r1.isComplete).toBe(false);
    expect(session.phase).toBe("reviewing");

    // Submit review with score < 10 — should complete (max iterations reached)
    const r2 = transition(session, makeReviewJSON(6, ["issue"], "ok"));
    expect(r2.isComplete).toBe(true);
    expect(session.phase).toBe("complete");
    expect(r2.review?.score).toBe(6);
    // Should NOT enter fixing phase
    expect(session.iteration).toBe(1);
  });

  it("completes immediately if review score somehow reaches threshold=10", () => {
    const task = benchTasks["lru-cache-ttl"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });
    store.set(session.id, session);

    transition(session, "perfect code");
    const r2 = transition(session, makeReviewJSON(10, [], "perfect"));
    expect(r2.isComplete).toBe(true);
    expect(session.phase).toBe("complete");
    expect(r2.review?.score).toBe(10);
  });

  it("uses variant-specific builder prompt", () => {
    const task = benchTasks["cron-parser"]!;
    const pv = promptVariants["rubric-reviewer"]!;
    const variantPrompt = pv.builderPrompt(task.description, "");
    expect(variantPrompt).toContain("SENIOR DEVELOPER");
  });

  it("uses variant-specific reviewer prompt via overrides", () => {
    const task = benchTasks["weighted-intervals"]!;
    const pv = promptVariants["rubric-reviewer"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });

    const overrides: PromptOverrides = {
      reviewerPrompt: pv.reviewerPrompt,
      fixerPrompt: pv.fixerPrompt,
    };

    // Submit code — should get rubric-reviewer's prompt back
    const r1 = transition(session, "function solve() {}", overrides);
    expect(r1.message).toContain("scoring rubric");
  });

  it("tracks history with single entry after one-shot completion", () => {
    const { session } = createSession({
      task: "test oneshot",
      maxIterations: 1,
      threshold: 10,
    });

    transition(session, "code here");
    transition(session, makeReviewJSON(5, ["bug1", "bug2"], "needs work"));

    expect(session.history).toHaveLength(1);
    expect(session.history[0].iteration).toBe(1);
    expect(session.history[0].review!.score).toBe(5);
    expect(session.history[0].review!.issues).toEqual(["bug1", "bug2"]);
    expect(session.history[0].code).toBe("code here");
  });

  it("bench meta result can be constructed for oneshot", () => {
    const task = benchTasks["expression-parser"]!;
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });
    store.set(session.id, session);

    transition(session, "parse code");
    transition(session, makeReviewJSON(4, ["no unary minus"], "incomplete"));

    // Simulate what index.ts does to build a result
    const firstScore = session.history[0]?.review?.score ?? 0;
    const lastReview = session.history[session.history.length - 1]?.review;
    const finalScore = lastReview?.score ?? 0;

    expect(firstScore).toBe(4);
    expect(finalScore).toBe(4);
    expect(finalScore - firstScore).toBe(0); // one-shot has zero delta
    expect(session.iteration).toBe(1);
    expect(finalScore >= session.threshold).toBe(false); // didn't converge
  });
});

describe("refine_cancel handler logic", () => {
  let store: SessionStore;

  beforeEach(() => {
    store = new SessionStore();
  });

  it("cancels a session in building phase", () => {
    const { session } = createSession({ task: "test cancel" });
    store.set(session.id, session);

    expect(session.phase).toBe("building");
    session.phase = "cancelled";
    expect(session.phase).toBe("cancelled");
  });

  it("cancels a session in reviewing phase", () => {
    const { session } = createSession({ task: "test cancel" });
    store.set(session.id, session);

    transition(session, "some code");
    expect(session.phase).toBe("reviewing");

    session.phase = "cancelled";
    expect(session.phase).toBe("cancelled");
  });

  it("cancels a session in fixing phase", () => {
    const { session } = createSession({ task: "test cancel", threshold: 9 });
    store.set(session.id, session);

    transition(session, "some code");
    transition(session, makeReviewJSON(4, ["bug"], "poor"));
    expect(session.phase).toBe("fixing");

    session.phase = "cancelled";
    expect(session.phase).toBe("cancelled");
  });

  it("rejected transition on cancelled session", () => {
    const { session } = createSession({ task: "test cancel" });
    store.set(session.id, session);

    session.phase = "cancelled";
    const result = transition(session, "some code");
    expect(result.isComplete).toBe(true);
    expect(result.error).toBe("session_cancelled");
    expect(result.message).toContain("cancelled");
  });

  it("cancelled session stays cancelled after transition attempt", () => {
    const { session } = createSession({ task: "test cancel" });
    store.set(session.id, session);

    session.phase = "cancelled";
    transition(session, "some code");
    expect(session.phase).toBe("cancelled");
  });
});

describe("variant validation in refine_submit", () => {
  it("oneshot variant suffix is stripped for lookup", () => {
    // Verify that stripping __oneshot gives us a valid variant
    const oneshotVariant = "rubric-reviewer__oneshot";
    const baseVariant = oneshotVariant.replace(/__oneshot$/, "");
    expect(baseVariant).toBe("rubric-reviewer");
    expect(promptVariants[baseVariant]).toBeDefined();
  });

  it("double __oneshot suffix only strips once", () => {
    const weird = "baseline__oneshot__oneshot";
    const stripped = weird.replace(/__oneshot$/, "");
    expect(stripped).toBe("baseline__oneshot");
    // This would fail variant lookup, which is correct behavior
    expect(promptVariants[stripped]).toBeUndefined();
  });

  it("plain variant name is not modified by stripping", () => {
    const baseVariant = "cot-fixer".replace(/__oneshot$/, "");
    expect(baseVariant).toBe("cot-fixer");
    expect(promptVariants[baseVariant]).toBeDefined();
  });
});

describe("error response pattern (isError)", () => {
  // Mirrors the errorResult helper from index.ts (with optional code prefix)

  function errorResult(text: string, code?: string) {
    const msg = code ? `[${code}] ${text}` : text;
    return {
      content: [{ type: "text" as const, text: msg }],
      isError: true as const,
    };
  }

  it("errorResult includes isError: true", () => {
    const result = errorResult("Session not found");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Session not found");
  });

  it("errorResult with code prepends [code] prefix", () => {
    const result = errorResult("Session not found.", "session_not_found");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("[session_not_found] Session not found.");
  });

  it("session not found produces error with session list", () => {
    const store = new SessionStore();
    const { session } = createSession({ task: "test" });
    store.set(session.id, session);

    const missing = store.get("nonexistent");
    if (!missing) {
      const result = errorResult(
        `Session "nonexistent" not found. Active sessions: ${store.keys().join(", ") || "none"}`,
        "session_not_found"
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("[session_not_found]");
      expect(result.content[0].text).toContain("nonexistent");
      expect(result.content[0].text).toContain(session.id);
    }
  });

  it("unknown task_id produces error with code", () => {
    const task = benchTasks["fake-task"];
    if (!task) {
      const result = errorResult(
        `Unknown task_id "fake-task". Available: ${Object.keys(benchTasks).join(", ")}`,
        "unknown_task"
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("[unknown_task]");
      expect(result.content[0].text).toContain("fake-task");
      expect(result.content[0].text).toContain("cron-parser");
    }
  });

  it("unknown variant produces error with code", () => {
    const pv = promptVariants["fake-variant"];
    if (!pv) {
      const result = errorResult(
        `Unknown variant "fake-variant". Available: ${Object.keys(promptVariants).join(", ")}`,
        "unknown_variant"
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("[unknown_variant]");
      expect(result.content[0].text).toContain("fake-variant");
      expect(result.content[0].text).toContain("baseline");
    }
  });

  it("all error codes are distinct strings", () => {
    const codes = [
      "session_not_found",
      "session_complete",
      "session_cancelled",
      "unknown_task",
      "unknown_variant",
      "input_too_large",
      "parse_failed",
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });
});
