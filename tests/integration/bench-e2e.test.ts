/**
 * End-to-end test that simulates the full benchmark pipeline:
 * refine_bench → refine_submit loop → result JSON on disk → refine_report reads it.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { writeFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SessionStore } from "../../src/session-store.js";
import { createSession, transition, type PromptOverrides } from "../../src/state-machine.js";
import { promptVariants } from "../../src/prompt-variants.js";
import { benchTasks } from "../../bench/tasks.js";
import type { Session } from "../../src/types.js";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

// ── Replicate the result-writing logic from index.ts ────────────────────────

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

function writeBenchResult(
  resultsDir: string,
  sessionId: string,
  session: Session,
  meta: BenchMeta
) {
  const firstScore = session.history[0]?.review?.score ?? 0;
  const lastReview = session.history[session.history.length - 1]?.review;
  const finalScore = lastReview?.score ?? 0;

  const result = {
    taskId: meta.taskId,
    variant: meta.variant,
    sessionId,
    firstScore,
    finalScore,
    delta: finalScore - firstScore,
    iterations: session.iteration,
    converged: finalScore >= session.threshold,
    elapsedMs: Date.now() - meta.startedAt,
    threshold: session.threshold,
    maxIterations: session.maxIterations,
    steps: meta.steps,
    history: session.history.map((h) => ({
      iteration: h.iteration,
      score: h.review?.score ?? null,
      issues: h.review?.issues ?? [],
      summary: h.review?.summary ?? null,
      codeLength: h.code.length,
    })),
    completedAt: new Date().toISOString(),
  };

  const filename = `${meta.taskId}_${meta.variant}_${Date.now()}.json`;
  writeFileSync(join(resultsDir, filename), JSON.stringify(result, null, 2));
}

function generateReport(resultsDir: string): string {
  let files: string[];
  try {
    files = readdirSync(resultsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return "No benchmark results found.";
  }

  if (files.length === 0) return "No benchmark results found.";

  interface ResultData {
    taskId: string;
    variant: string;
    firstScore: number;
    finalScore: number;
    delta: number;
    iterations: number;
    converged: boolean;
    elapsedMs: number;
  }

  const results: ResultData[] = [];
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(join(resultsDir, f), "utf-8")) as ResultData;
      results.push(data);
    } catch {
      // skip
    }
  }

  if (results.length === 0) return "No valid results.";

  const lines: string[] = [
    "# Benchmark Report",
    "",
    `Total runs: ${results.length}`,
    "",
    "| Task | Variant | Final | Delta | Converged |",
    "|------|---------|-------|-------|-----------|",
  ];

  for (const r of results) {
    lines.push(
      `| ${r.taskId} | ${r.variant} | ${r.finalScore} | ${r.delta >= 0 ? "+" : ""}${r.delta} | ${r.converged ? "yes" : "no"} |`
    );
  }

  return lines.join("\n");
}

// ── Tests ───────────────────────────────────────────────────────────────────

const testResultsDir = join(import.meta.dirname ?? ".", "..", "..", "bench", "results", "__test__");

describe("benchmark end-to-end", () => {
  beforeEach(() => {
    mkdirSync(testResultsDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(testResultsDir, { recursive: true, force: true });
  });

  it("full pipeline: bench start → submit loop → result JSON → report", () => {
    const store = new SessionStore();
    const taskId = "cron-parser";
    const variant = "baseline";
    const task = benchTasks[taskId]!;
    const pv = promptVariants[variant]!;

    // ── Step 1: Start bench session (like refine_bench handler) ──
    const { session } = createSession({
      task: task.description,
      maxIterations: 3,
      threshold: 8,
    });
    store.set(session.id, session);

    const meta: BenchMeta = {
      taskId,
      variant,
      startedAt: Date.now(),
      steps: [{ timestamp: Date.now(), phase: "building" }],
    };

    const overrides: PromptOverrides = {
      reviewerPrompt: pv.reviewerPrompt,
      fixerPrompt: pv.fixerPrompt,
    };

    // ── Step 2: Submit code (building → reviewing) ──
    const r1 = transition(session, "function parseCron() { }", overrides);
    meta.steps.push({
      timestamp: Date.now(),
      phase: session.phase,
      codeLength: session.currentCode.length,
    });
    expect(r1.isComplete).toBe(false);
    expect(session.phase).toBe("reviewing");

    // ── Step 3: Submit review (low score → fixing) ──
    const r2 = transition(
      session,
      makeReviewJSON(4, ["no edge case handling", "missing ranges"], "incomplete"),
      overrides
    );
    meta.steps.push({
      timestamp: Date.now(),
      phase: session.phase,
      score: r2.review?.score,
      codeLength: session.currentCode.length,
    });
    expect(r2.isComplete).toBe(false);
    expect(session.phase).toBe("fixing");

    // ── Step 4: Submit fix (fixing → reviewing) ──
    const r3 = transition(
      session,
      "```ts\nfunction parseCron(expr: string) { /* full impl */ }\n```",
      overrides
    );
    meta.steps.push({
      timestamp: Date.now(),
      phase: session.phase,
      codeLength: session.currentCode.length,
    });
    expect(r3.isComplete).toBe(false);
    expect(session.phase).toBe("reviewing");
    expect(session.iteration).toBe(2);
    // Code fences should have been stripped
    expect(session.currentCode).not.toContain("```");

    // ── Step 5: Submit review (high score → complete) ──
    const r4 = transition(session, makeReviewJSON(9, [], "production ready"), overrides);
    meta.steps.push({
      timestamp: Date.now(),
      phase: session.phase,
      score: r4.review?.score,
      codeLength: session.currentCode.length,
    });
    expect(r4.isComplete).toBe(true);
    expect(session.phase).toBe("complete");

    // ── Step 6: Write result JSON ──
    writeBenchResult(testResultsDir, session.id, session, meta);

    const files = readdirSync(testResultsDir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    expect(files[0]).toContain("cron-parser_baseline_");

    // ── Step 7: Read and validate result JSON ──
    const resultData = JSON.parse(readFileSync(join(testResultsDir, files[0]), "utf-8"));
    expect(resultData.taskId).toBe("cron-parser");
    expect(resultData.variant).toBe("baseline");
    expect(resultData.firstScore).toBe(4);
    expect(resultData.finalScore).toBe(9);
    expect(resultData.delta).toBe(5);
    expect(resultData.iterations).toBe(2);
    expect(resultData.converged).toBe(true);
    expect(resultData.history).toHaveLength(2);
    expect(resultData.steps.length).toBeGreaterThan(0);
    expect(resultData.completedAt).toBeTruthy();

    // ── Step 8: Generate report ──
    const report = generateReport(testResultsDir);
    expect(report).toContain("# Benchmark Report");
    expect(report).toContain("Total runs: 1");
    expect(report).toContain("cron-parser");
    expect(report).toContain("baseline");
    expect(report).toContain("+5");
    expect(report).toContain("yes"); // converged
  });

  it("multiple benchmark runs produce aggregated report", () => {
    // Run 1: baseline, low→high
    {
      const { session } = createSession({
        task: "test",
        maxIterations: 2,
        threshold: 8,
      });
      const meta: BenchMeta = {
        taskId: "lru-cache-ttl",
        variant: "baseline",
        startedAt: Date.now() - 5000,
        steps: [],
      };
      transition(session, "code v1");
      transition(session, makeReviewJSON(9));
      writeBenchResult(testResultsDir, session.id, session, meta);
    }

    // Run 2: rubric-reviewer, didn't converge
    {
      const { session } = createSession({
        task: "test",
        maxIterations: 1,
        threshold: 8,
      });
      const meta: BenchMeta = {
        taskId: "lru-cache-ttl",
        variant: "rubric-reviewer",
        startedAt: Date.now() - 3000,
        steps: [],
      };
      transition(session, "code v1");
      transition(session, makeReviewJSON(5, ["bad"]));
      writeBenchResult(testResultsDir, session.id, session, meta);
    }

    const files = readdirSync(testResultsDir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(2);

    const report = generateReport(testResultsDir);
    expect(report).toContain("Total runs: 2");
    expect(report).toContain("lru-cache-ttl");
    expect(report).toContain("baseline");
    expect(report).toContain("rubric-reviewer");
  });

  it("max iterations produces result with converged=false", () => {
    const { session } = createSession({
      task: "test",
      maxIterations: 1,
      threshold: 8,
    });
    const meta: BenchMeta = {
      taskId: "myers-diff",
      variant: "baseline",
      startedAt: Date.now(),
      steps: [],
    };

    transition(session, "bad code");
    const r = transition(session, makeReviewJSON(3, ["everything wrong"]));
    expect(r.isComplete).toBe(true);

    writeBenchResult(testResultsDir, session.id, session, meta);

    const files = readdirSync(testResultsDir).filter((f) => f.endsWith(".json"));
    const data = JSON.parse(readFileSync(join(testResultsDir, files[0]), "utf-8"));
    expect(data.converged).toBe(false);
    expect(data.finalScore).toBe(3);
  });
});
