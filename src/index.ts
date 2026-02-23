#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SessionStore } from "./session-store.js";
import { JsonStore } from "./json-store.js";
import { createSession, transition, type PromptOverrides, type TransitionOptions } from "./state-machine.js";
import { benchTasks, taskIds } from "../bench/tasks.js";
import { promptVariants, variantNames } from "./prompt-variants.js";
import { reviewFocusPresets, presetNames } from "./review-focuses.js";
import { loadResults, generateReport } from "./report.js";
import type { EvaluationResult, ReviewFocus } from "./types.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── Paths ───────────────────────────────────────────────────────────────────

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const sessionDir = join(__dirname, "..", "data", "sessions");
const benchMetaDir = join(__dirname, "..", "data", "bench-meta");
const resultsDir = join(__dirname, "..", "bench", "results");

// ── Stores ──────────────────────────────────────────────────────────────────

const store = new SessionStore(sessionDir);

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

const benchMeta = new JsonStore<BenchMeta>(benchMetaDir);

// ── Input limits ─────────────────────────────────────────────────────────────

const MAX_TASK_LENGTH = 10_000; // 10 KB
const MAX_CONTEXT_LENGTH = 500_000; // 500 KB
const MAX_CONTENT_LENGTH = 1_000_000; // 1 MB (code + review submissions)

// ── Session expiry ──────────────────────────────────────────────────────────

const SESSION_TTL_HOURS = Number(process.env.REFINE_SESSION_TTL_HOURS) || 24;
const SESSION_MAX_AGE_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // every hour

function runCleanup() {
  const expiredSessions = store.expireOlderThan(SESSION_MAX_AGE_MS);
  const expiredMeta = benchMeta.expireOlderThan(SESSION_MAX_AGE_MS);
  if (expiredSessions > 0 || expiredMeta > 0) {
    process.stderr.write(
      `[refine-loop] Cleanup: expired ${expiredSessions} sessions, ${expiredMeta} bench-meta entries\n`
    );
  }
}

// Run cleanup on startup and periodically
runCleanup();
const cleanupTimer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
cleanupTimer.unref(); // don't block process exit

// ── MCP Server ──────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "refine-loop",
  version: "1.0.0",
});

// ── Error codes & helper ─────────────────────────────────────────────────────

type ErrorCode =
  | "session_not_found"
  | "session_complete"
  | "session_cancelled"
  | "unknown_task"
  | "unknown_variant"
  | "input_too_large"
  | "parse_failed";

function errorResult(text: string, code?: ErrorCode) {
  const msg = code ? `[${code}] ${text}` : text;
  return {
    content: [{ type: "text" as const, text: msg }],
    isError: true as const,
  };
}

// ── Tool 1: refine_start ────────────────────────────────────────────────────

server.tool(
  "refine_start",
  "Start a new code refinement session. Creates a build→review→fix loop that iterates until the code meets quality threshold.",
  {
    task: z
      .string()
      .max(MAX_TASK_LENGTH)
      .describe("Description of the code to write (e.g. 'Write a TypeScript email validator')"),
    context: z
      .string()
      .max(MAX_CONTEXT_LENGTH)
      .optional()
      .describe("Optional existing code or file contents to work with"),
    max_iterations: z
      .number()
      .min(1)
      .max(10)
      .default(3)
      .describe("Maximum review-fix iterations (default: 3)"),
    threshold: z
      .number()
      .min(1)
      .max(10)
      .default(8)
      .describe("Minimum score to accept (1-10, default: 8)"),
    multi_file: z
      .boolean()
      .default(false)
      .describe("Enable multi-file mode. Code uses '--- file: path ---' markers to delimit files."),
    review_preset: z
      .string()
      .optional()
      .describe(`Review focus preset for parallel review: ${presetNames.join(", ")}`),
    review_focuses: z
      .string()
      .optional()
      .describe("JSON array of ReviewFocus objects: [{name, description, weight}]"),
  },
  async ({ task, context, max_iterations, threshold, multi_file, review_preset, review_focuses }) => {
    // Resolve review focuses
    let focuses: ReviewFocus[] | undefined;
    if (review_preset) {
      focuses = reviewFocusPresets[review_preset];
      if (!focuses) {
        return errorResult(
          `Unknown review preset "${review_preset}". Available: ${presetNames.join(", ")}`,
          "unknown_variant"
        );
      }
    }
    if (review_focuses) {
      try {
        focuses = JSON.parse(review_focuses);
      } catch {
        return errorResult("Invalid review_focuses JSON", "parse_failed");
      }
    }

    const { session, prompt } = createSession({
      task,
      context,
      maxIterations: max_iterations,
      threshold,
      multiFile: multi_file,
      reviewFocuses: focuses,
    });
    store.set(session.id, session);

    const extras: string[] = [];
    if (multi_file) extras.push("multi-file");
    if (focuses) extras.push(`review focuses: ${focuses.map((f) => f.name).join(", ")}`);
    const extrasLine = extras.length > 0 ? `   Mode: ${extras.join(" | ")}\n` : "";

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `🔄 Refinement session started (id: ${session.id})`,
            `   Task: ${task}`,
            `   Max iterations: ${max_iterations} | Threshold: ${threshold}/10`,
            extrasLine,
            `── Instructions ──`,
            prompt,
            ``,
            `When you have the code ready, call refine_submit with session_id="${session.id}" and the code as content.`,
          ].join("\n"),
        },
      ],
    };
  }
);

// ── Tool 2: refine_submit ───────────────────────────────────────────────────

server.tool(
  "refine_submit",
  "Submit code, review, or fix to advance the refinement session. The server determines next steps based on the current phase.",
  {
    session_id: z.string().describe("Session ID from refine_start"),
    content: z
      .string()
      .max(MAX_CONTENT_LENGTH)
      .describe("The code, review JSON, or fixed code to submit"),
    evaluation_results: z
      .string()
      .optional()
      .describe("Optional JSON string of EvaluationResult with structured check data for targeted fixing"),
  },
  async ({ session_id, content, evaluation_results }) => {
    const session = store.get(session_id);
    if (!session) {
      return errorResult(
        `Session "${session_id}" not found. Active sessions: ${store.keys().join(", ") || "none"}`,
        "session_not_found"
      );
    }

    // Parse evaluation results if provided
    let transitionOptions: TransitionOptions | undefined;
    if (evaluation_results) {
      try {
        const parsed: EvaluationResult = JSON.parse(evaluation_results);
        transitionOptions = { evaluationResults: parsed };
      } catch {
        return errorResult("Invalid evaluation_results JSON", "parse_failed");
      }
    }

    // Resolve prompt overrides for benchmark sessions
    const meta = benchMeta.get(session_id);
    let overrides: PromptOverrides | undefined;
    if (meta) {
      // For oneshot variants, strip the __oneshot suffix to find the base variant
      const baseVariant = meta.variant.replace(/__oneshot$/, "");
      const pv = promptVariants[baseVariant];
      if (!pv) {
        return errorResult(
          `Benchmark session "${session_id}" references unknown variant "${meta.variant}". Available: ${variantNames.join(", ")}`,
          "unknown_variant"
        );
      }
      overrides = { reviewerPrompt: pv.reviewerPrompt, fixerPrompt: pv.fixerPrompt };
    }

    const result = transition(session, content, overrides, transitionOptions);
    store.save(session_id);

    // Record bench metrics if this is a benchmark session
    if (meta) {
      meta.steps.push({
        timestamp: Date.now(),
        phase: session.phase,
        score: result.review?.score,
        codeLength: session.currentCode.length,
      });
      benchMeta.save(session_id);

      // Write results on completion, then clean up meta
      if (result.isComplete) {
        writeBenchResult(session_id, session, meta);
        benchMeta.delete(session_id);
      }
    }

    return {
      content: [{ type: "text" as const, text: result.message }],
    };
  }
);

// ── Tool 3: refine_status ───────────────────────────────────────────────────

server.tool(
  "refine_status",
  "Check the status of refinement sessions. Omit session_id to list all active sessions.",
  {
    session_id: z.string().optional().describe("Session ID to check (omit to list all sessions)"),
  },
  async ({ session_id }) => {
    if (!session_id) {
      if (store.size === 0) {
        return {
          content: [{ type: "text" as const, text: "No active refinement sessions." }],
        };
      }

      const lines = ["Active refinement sessions:", ""];
      for (const s of store.values()) {
        const lastScore =
          s.history.length > 0 ? (s.history[s.history.length - 1].review?.score ?? "—") : "—";
        lines.push(
          `  ${s.id}: phase=${s.phase}, iteration=${s.iteration}/${s.maxIterations}, last_score=${lastScore}, task="${s.task.slice(0, 60)}"`
        );
      }
      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    }

    const session = store.get(session_id);
    if (!session) {
      return errorResult(`Session "${session_id}" not found.`, "session_not_found");
    }

    const lastReview = session.history[session.history.length - 1]?.review;
    const lines = [
      `Session: ${session.id}`,
      `Task: ${session.task}`,
      `Phase: ${session.phase}`,
      `Iteration: ${session.iteration}/${session.maxIterations}`,
      `Threshold: ${session.threshold}/10`,
      `Last score: ${lastReview?.score ?? "—"}/10`,
    ];

    if (lastReview) {
      lines.push(`Last summary: ${lastReview.summary}`);
      if (lastReview.issues.length > 0) {
        lines.push(`Open issues: ${lastReview.issues.join("; ")}`);
      }
    }

    if (session.history.length > 0) {
      lines.push("", "History:");
      for (const entry of session.history) {
        if (entry.review) {
          lines.push(
            `  Iteration ${entry.iteration}: ${entry.review.score}/10 — ${entry.review.summary}`
          );
        }
      }
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// ── Tool 4: refine_cancel ───────────────────────────────────────────────────

server.tool(
  "refine_cancel",
  "Cancel a running refinement session. Moves it to 'cancelled' state so no further submissions are accepted.",
  {
    session_id: z.string().describe("Session ID to cancel"),
  },
  async ({ session_id }) => {
    const session = store.get(session_id);
    if (!session) {
      return errorResult(
        `Session "${session_id}" not found. Active sessions: ${store.keys().join(", ") || "none"}`,
        "session_not_found"
      );
    }

    if (session.phase === "complete") {
      return errorResult(
        `Session "${session_id}" is already complete and cannot be cancelled.`,
        "session_complete"
      );
    }

    if (session.phase === "cancelled") {
      return errorResult(`Session "${session_id}" is already cancelled.`, "session_cancelled");
    }

    const previousPhase = session.phase;
    session.phase = "cancelled";
    store.save(session_id);

    // Clean up bench metadata if present
    const meta = benchMeta.get(session_id);
    if (meta) {
      meta.steps.push({ timestamp: Date.now(), phase: "cancelled" });
      benchMeta.save(session_id);
    }

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `🚫 Session "${session_id}" cancelled (was in ${previousPhase} phase).`,
            `   Iteration: ${session.iteration}/${session.maxIterations}`,
            session.history.length > 0
              ? `   Last score: ${session.history[session.history.length - 1]?.review?.score ?? "—"}/10`
              : `   No reviews completed yet.`,
            ``,
            `Start a new session with refine_start or refine_bench.`,
          ].join("\n"),
        },
      ],
    };
  }
);

// ── Tool 5: refine_metrics ──────────────────────────────────────────────────

server.tool(
  "refine_metrics",
  "Get operational metrics: session count, phase breakdown, age distribution, and bench metadata count.",
  {},
  async () => {
    const sessions = store.values();
    const now = Date.now();

    // Phase breakdown
    const phaseCount: Record<string, number> = {};
    const ages: number[] = [];

    for (const s of sessions) {
      phaseCount[s.phase] = (phaseCount[s.phase] || 0) + 1;
      // Estimate session age from first history entry timestamp or use iteration count
      // Since we don't store createdAt, use the bench meta if available, otherwise estimate
      const meta = benchMeta.get(s.id);
      if (meta) {
        ages.push(now - meta.startedAt);
      }
    }

    ages.sort((a, b) => a - b);
    const formatAge = (ms: number) => {
      if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
      if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
      return `${(ms / 3_600_000).toFixed(1)}h`;
    };

    const lines = [
      `Refine-Loop Metrics`,
      `═══════════════════`,
      ``,
      `Sessions: ${sessions.length}`,
      `Bench metadata: ${benchMeta.size}`,
      ``,
      `Phase breakdown:`,
    ];

    if (sessions.length === 0) {
      lines.push(`  (no active sessions)`);
    } else {
      for (const [phase, count] of Object.entries(phaseCount).sort()) {
        lines.push(`  ${phase}: ${count}`);
      }
    }

    lines.push(``);
    lines.push(`Age distribution (bench sessions only):`);

    if (ages.length === 0) {
      lines.push(`  (no bench sessions with timing data)`);
    } else {
      lines.push(`  oldest:  ${formatAge(ages[ages.length - 1])}`);
      lines.push(`  median:  ${formatAge(ages[Math.floor(ages.length / 2)])}`);
      lines.push(`  newest:  ${formatAge(ages[0])}`);
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// ── Tool 6: refine_bench ────────────────────────────────────────────────────

server.tool(
  "refine_bench",
  "Start a benchmark session. Wraps refine_start with a task from the catalog and tracks timing metrics automatically.",
  {
    task_id: z.string().describe(`Task ID from the catalog: ${taskIds.join(", ")}`),
    variant: z
      .string()
      .default("baseline")
      .describe(`Prompt variant: ${variantNames.join(", ")}`),
    max_iterations: z
      .number()
      .min(1)
      .max(10)
      .default(3)
      .describe("Maximum review-fix iterations (default: 3)"),
    threshold: z
      .number()
      .min(1)
      .max(10)
      .default(8)
      .describe("Minimum score to accept (1-10, default: 8)"),
    review_preset: z
      .string()
      .optional()
      .describe(`Review focus preset: ${presetNames.join(", ")}`),
  },
  async ({ task_id, variant, max_iterations, threshold, review_preset }) => {
    const task = benchTasks[task_id];
    if (!task) {
      return errorResult(
        `Unknown task_id "${task_id}". Available: ${taskIds.join(", ")}`,
        "unknown_task"
      );
    }

    const pv = promptVariants[variant];
    if (!pv) {
      return errorResult(
        `Unknown variant "${variant}". Available: ${variantNames.join(", ")}`,
        "unknown_variant"
      );
    }

    // Resolve review focuses from preset
    const focuses = review_preset ? reviewFocusPresets[review_preset] : undefined;

    const { session } = createSession({
      task: task.description,
      maxIterations: max_iterations,
      threshold,
      reviewFocuses: focuses,
    });
    store.set(session.id, session);

    const meta: BenchMeta = {
      taskId: task_id,
      variant,
      startedAt: Date.now(),
      steps: [{ timestamp: Date.now(), phase: "building" }],
    };
    benchMeta.set(session.id, meta);

    // Use variant-specific builder prompt
    const variantPrompt = pv.builderPrompt(task.description, "");

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `📊 Benchmark session started (id: ${session.id})`,
            `   Task: ${task.title} [${task.id}]`,
            `   Variant: ${variant}`,
            `   Max iterations: ${max_iterations} | Threshold: ${threshold}/10`,
            focuses ? `   Review focuses: ${focuses.map((f) => f.name).join(", ")}` : ``,
            ``,
            `── Instructions ──`,
            variantPrompt,
            ``,
            `When you have the code ready, call refine_submit with session_id="${session.id}" and the code as content.`,
          ].join("\n"),
        },
      ],
    };
  }
);

// ── Tool 7: refine_oneshot ──────────────────────────────────────────────────

server.tool(
  "refine_oneshot",
  "Start a one-shot benchmark session (no review/fix loop). Writes code once, gets reviewed once. Use alongside refine_bench to compare loop vs no-loop quality.",
  {
    task_id: z.string().describe(`Task ID from the catalog: ${taskIds.join(", ")}`),
    variant: z
      .string()
      .default("baseline")
      .describe(`Prompt variant: ${variantNames.join(", ")}`),
  },
  async ({ task_id, variant }) => {
    const task = benchTasks[task_id];
    if (!task) {
      return errorResult(
        `Unknown task_id "${task_id}". Available: ${taskIds.join(", ")}`,
        "unknown_task"
      );
    }

    const pv = promptVariants[variant];
    if (!pv) {
      return errorResult(
        `Unknown variant "${variant}". Available: ${variantNames.join(", ")}`,
        "unknown_variant"
      );
    }

    // One-shot = 1 iteration, threshold 10 (will never pass, so we always get a review score)
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });
    store.set(session.id, session);

    const meta: BenchMeta = {
      taskId: task_id,
      variant: `${variant}__oneshot`,
      startedAt: Date.now(),
      steps: [{ timestamp: Date.now(), phase: "building" }],
    };
    benchMeta.set(session.id, meta);

    const variantPrompt = pv.builderPrompt(task.description, "");

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `🎯 One-shot benchmark started (id: ${session.id})`,
            `   Task: ${task.title} [${task.id}]`,
            `   Variant: ${variant} (one-shot — no fix loop)`,
            ``,
            `── Instructions ──`,
            variantPrompt,
            ``,
            `Write the code, then call refine_submit with session_id="${session.id}".`,
            `After code submission, review it with refine_submit. The session completes after one review (no fix pass).`,
          ].join("\n"),
        },
      ],
    };
  }
);

// ── Tool 8: refine_report ───────────────────────────────────────────────────

server.tool(
  "refine_report",
  "Reads all benchmark result JSON files and generates a rich markdown comparison report with distributions, score curves, and statistical comparisons.",
  {},
  async () => {
    try {
      mkdirSync(resultsDir, { recursive: true });
    } catch {
      // already exists
    }

    const results = loadResults(resultsDir);
    const report = generateReport(results);

    return {
      content: [{ type: "text" as const, text: report }],
    };
  }
);

// ── Helpers ─────────────────────────────────────────────────────────────────

function writeBenchResult(
  sessionId: string,
  session: import("./types.js").Session,
  meta: BenchMeta
): void {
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
      ...(h.files ? { fileCount: Object.keys(h.files).length } : {}),
    })),
    completedAt: new Date().toISOString(),
  };

  try {
    mkdirSync(resultsDir, { recursive: true });
  } catch {
    // already exists
  }

  const filename = `${meta.taskId}_${meta.variant}_${Date.now()}.json`;
  writeFileSync(join(resultsDir, filename), JSON.stringify(result, null, 2));
}

// ── Start Server ────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
