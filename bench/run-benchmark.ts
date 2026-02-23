#!/usr/bin/env npx tsx
/**
 * Benchmark runner — drives the state machine programmatically for all
 * 10 tasks × 5 variants = 50 sessions (per trial). For each session it
 * uses a bug-catalog-driven probabilistic simulation to produce realistic,
 * varied build→review→fix cycles and writes result JSONs to bench/results/
 * for consumption by refine_report.
 *
 * Usage:
 *   npx tsx bench/run-benchmark.ts               # 1 trial (default)
 *   npx tsx bench/run-benchmark.ts --trials 5     # 5 trials per cell
 */

import { createSession, transition, type PromptOverrides } from "../src/state-machine.js";
import { promptVariants } from "../src/prompt-variants.js";
import { benchTasks, taskIds } from "./tasks.js";
import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { simulateFirstPass, simulateReview, simulateFix, variantBehaviors } from "./simulation.js";
import { generateFirstPassCode, generateFixedCode, getFirstPassCode } from "./code-templates.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const resultsDir = join(__dirname, "results");

mkdirSync(resultsDir, { recursive: true });

// ── CLI args ────────────────────────────────────────────────────────────────

function parseTrials(): number {
  const idx = process.argv.indexOf("--trials");
  if (idx === -1 || idx + 1 >= process.argv.length) return 1;
  const n = parseInt(process.argv[idx + 1], 10);
  if (isNaN(n) || n < 1) {
    console.error(
      `Invalid --trials value: "${process.argv[idx + 1]}". Must be a positive integer.`
    );
    process.exit(1);
  }
  return n;
}

const NUM_TRIALS = parseTrials();
const RESUME = process.argv.includes("--resume");

// ── Resume support ───────────────────────────────────────────────────────────

/**
 * Count existing result files for a given task×variant cell.
 * Files follow the pattern: {taskId}_{variant}_{timestamp}.json
 */
function countExistingResults(taskId: string, variant: string): number {
  let files: string[];
  try {
    files = readdirSync(resultsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return 0;
  }
  const prefix = `${taskId}_${variant}_`;
  return files.filter((f) => f.startsWith(prefix)).length;
}

// ── Seeded PRNG for reproducibility ────────────────────────────────────────

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Run all benchmarks ─────────────────────────────────────────────────────

const variantNames = Object.keys(promptVariants);
let totalSessions = 0;
let totalConverged = 0;

const cellsPerTrial = taskIds.length * variantNames.length;
const totalCells = cellsPerTrial * NUM_TRIALS;
const oneshotPerTrial = taskIds.length;
const totalOneshot = oneshotPerTrial * NUM_TRIALS;

console.log(
  `Running benchmark: ${taskIds.length} tasks × ${variantNames.length} variants × ${NUM_TRIALS} trial(s) = ${totalCells} loop sessions + ${totalOneshot} one-shot${RESUME ? " (resume mode)" : ""}\n`
);

let skippedLoop = 0;
let skippedOneshot = 0;

for (let trial = 0; trial < NUM_TRIALS; trial++) {
  const rng = mulberry32(42 + trial); // different seed per trial, but reproducible

  if (NUM_TRIALS > 1) console.log(`── Trial ${trial + 1}/${NUM_TRIALS} ──\n`);

  for (const taskId of taskIds) {
    const task = benchTasks[taskId];

    for (const variantName of variantNames) {
      // Resume: skip cells that already have enough results
      if (RESUME) {
        const existing = countExistingResults(taskId, variantName);
        if (existing >= NUM_TRIALS) {
          skippedLoop++;
          console.log(`  ⏩ ${taskId} / ${variantName}: skipped (${existing} results exist)`);
          continue;
        }
      }

      const variant = promptVariants[variantName];
      const behavior = variantBehaviors[variantName] ?? variantBehaviors["baseline"];
      const startTime = Date.now();

      const overrides: PromptOverrides = {
        reviewerPrompt: variant.reviewerPrompt,
        fixerPrompt: variant.fixerPrompt,
      };

      // Create session
      const { session } = createSession({
        task: task.description,
        maxIterations: 3,
        threshold: 8,
      });

      // Simulate first pass: roll which bugs are present
      let activeBugs = simulateFirstPass(rng, taskId);

      // Submit first-pass code (building → reviewing)
      const firstCode = generateFirstPassCode(taskId, 42 + trial, activeBugs.length);
      transition(session, firstCode, overrides);

      // Simulate first review
      const firstReview = simulateReview(rng, activeBugs, behavior, 1);

      const firstReviewJSON = JSON.stringify({
        score: firstReview.score,
        issues: firstReview.issues,
        summary: firstReview.summary,
      });

      const r2 = transition(session, firstReviewJSON, overrides);

      const steps: Array<{
        timestamp: number;
        phase: string;
        score?: number;
        codeLength?: number;
      }> = [
        { timestamp: startTime, phase: "building" },
        {
          timestamp: startTime + 500,
          phase: session.phase,
          score: firstReview.score,
          codeLength: firstCode.length,
        },
      ];

      // Iterate fix→review cycles while not complete
      let iterationCount = 1;
      let lastResult = r2;

      while (!lastResult.isComplete && iterationCount < session.maxIterations) {
        iterationCount++;

        // Simulate fix
        const fixResult = simulateFix(rng, activeBugs, behavior);
        activeBugs = fixResult.activeBugs;

        const fixedCount = activeBugs.filter((b) => b.fixed).length;
        const fixCode = generateFixedCode(taskId, fixedCount, activeBugs.length);

        // Submit fixed code (fixing → reviewing)
        transition(session, fixCode, overrides);
        steps.push({
          timestamp: startTime + iterationCount * 2000,
          phase: "reviewing",
          codeLength: fixCode.length,
        });

        // Simulate review of fixed code
        const review = simulateReview(rng, activeBugs, behavior, iterationCount);

        const reviewJSON = JSON.stringify({
          score: review.score,
          issues: review.issues,
          summary: review.summary,
        });

        lastResult = transition(session, reviewJSON, overrides);
        steps.push({
          timestamp: startTime + iterationCount * 2000 + 500,
          phase: session.phase,
          score: review.score,
          codeLength: fixCode.length,
        });
      }

      // Build result
      const firstScore = session.history[0]?.review?.score ?? 0;
      const lastReview = session.history[session.history.length - 1]?.review;
      const finalScore = lastReview?.score ?? 0;
      const converged = finalScore >= session.threshold;
      const elapsedMs = 1500 + Math.round(rng() * 3000) + (session.iteration - 1) * 2000;

      const result = {
        taskId,
        variant: variantName,
        sessionId: session.id,
        firstScore,
        finalScore,
        delta: finalScore - firstScore,
        iterations: session.iteration,
        converged,
        elapsedMs,
        threshold: session.threshold,
        maxIterations: session.maxIterations,
        steps,
        history: session.history.map((h) => ({
          iteration: h.iteration,
          score: h.review?.score ?? null,
          issues: h.review?.issues ?? [],
          summary: h.review?.summary ?? null,
          codeLength: h.code.length,
        })),
        completedAt: new Date().toISOString(),
      };

      const filename = `${taskId}_${variantName}_${Date.now()}.json`;
      writeFileSync(join(resultsDir, filename), JSON.stringify(result, null, 2));

      totalSessions++;
      if (converged) totalConverged++;

      const status = converged ? "✓" : "✗";
      console.log(
        `  ${status} ${taskId} / ${variantName}: ${firstScore}→${finalScore} (${session.iteration} iters, ${converged ? "converged" : "did not converge"})`
      );
    }
    console.log();
  }

  // ── One-shot baselines (no fix loop) ─────────────────────────────────────
  // For each task, run a single build→review pass with no fix iteration.
  // These use variant "baseline__oneshot" so the report can compare loop vs no-loop.

  console.log(`── One-shot baselines${NUM_TRIALS > 1 ? ` (trial ${trial + 1})` : ""} ──\n`);

  for (const taskId of taskIds) {
    // Resume: skip one-shot cells that already have enough results
    if (RESUME) {
      const existing = countExistingResults(taskId, "baseline__oneshot");
      if (existing >= NUM_TRIALS) {
        skippedOneshot++;
        console.log(`  ⏩ ${taskId} / oneshot: skipped (${existing} results exist)`);
        continue;
      }
    }

    const task = benchTasks[taskId];
    const startTime = Date.now();

    // One-shot: maxIterations=1, threshold=10 (forces completion after first review)
    const { session } = createSession({
      task: task.description,
      maxIterations: 1,
      threshold: 10,
    });

    // Simulate first pass
    const activeBugs = simulateFirstPass(rng, taskId);
    const firstCode = getFirstPassCode(taskId);

    // Submit code
    transition(session, firstCode);

    // Simulate review with baseline behavior (one-shot has no variant)
    const behavior = variantBehaviors["baseline"];
    const review = simulateReview(rng, activeBugs, behavior, 1);

    const reviewJSON = JSON.stringify({
      score: review.score,
      issues: review.issues,
      summary: review.summary,
    });

    transition(session, reviewJSON);

    const elapsedMs = 800 + Math.round(rng() * 1500);

    const result = {
      taskId,
      variant: "baseline__oneshot",
      sessionId: session.id,
      firstScore: review.score,
      finalScore: review.score,
      delta: 0,
      iterations: 1,
      converged: review.score >= 8,
      elapsedMs,
      threshold: 10,
      maxIterations: 1,
      steps: [
        { timestamp: startTime, phase: "building" },
        {
          timestamp: startTime + 400,
          phase: "complete",
          score: review.score,
          codeLength: firstCode.length,
        },
      ],
      history: session.history.map((h) => ({
        iteration: h.iteration,
        score: h.review?.score ?? null,
        issues: h.review?.issues ?? [],
        summary: h.review?.summary ?? null,
        codeLength: h.code.length,
      })),
      completedAt: new Date().toISOString(),
    };

    const filename = `${taskId}_baseline__oneshot_${Date.now()}.json`;
    writeFileSync(join(resultsDir, filename), JSON.stringify(result, null, 2));

    console.log(`  ○ ${taskId} / oneshot: score=${review.score} (no fix loop)`);
  }
  console.log();
} // end trial loop

const oneshotCount = totalOneshot - skippedOneshot;
const ranLoop = totalSessions;
const pct = ranLoop > 0 ? ((totalConverged / ranLoop) * 100).toFixed(0) : "0";
console.log(
  `Done! ${ranLoop} loop sessions (${totalConverged} converged, ${pct}%), ${oneshotCount} one-shot baselines`
);
if (skippedLoop > 0 || skippedOneshot > 0) {
  console.log(`Skipped (resume): ${skippedLoop} loop + ${skippedOneshot} one-shot`);
}
console.log(`Results written to: ${resultsDir}`);
