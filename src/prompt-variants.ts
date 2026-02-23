/**
 * Named prompt variant sets for benchmarking different refinement strategies.
 * Each variant overrides the builder, reviewer, and/or fixer prompts.
 */

import type { EvaluationResult } from "./types.js";
import { targetedFixerPrompt } from "./prompts.js";

export interface PromptVariant {
  name: string;
  description: string;
  builderPrompt: (task: string, context: string) => string;
  reviewerPrompt: (code: string) => string;
  fixerPrompt: (code: string, score: number, issues: string[], evalResult?: EvaluationResult) => string;
}

// ── 1. Baseline (current prompts) ───────────────────────────────────────────

const baseline: PromptVariant = {
  name: "baseline",
  description: "Current prompts (control group)",
  builderPrompt(task, context) {
    const contextBlock = context ? `\n\nContext / existing code to work with:\n${context}` : "";
    return [
      `You are a SENIOR DEVELOPER. Write clean, production-ready, well-structured code for the following task.`,
      `Output ONLY the code (in a fenced code block). Do not explain.`,
      ``,
      `Task: ${task}${contextBlock}`,
    ].join("\n");
  },
  reviewerPrompt(code) {
    return [
      `You are a STRICT CODE REVIEWER. Review the following code thoroughly.`,
      `Score it 1-10 (be harsh — 8+ means production-ready).`,
      `Check for: correctness, edge cases, security, performance, readability, error handling.`,
      ``,
      `Respond with ONLY this JSON (no markdown, no code fence):`,
      `{"score": N, "issues": ["issue1", "issue2"], "summary": "brief overall assessment"}`,
      ``,
      `Code to review:`,
      code,
    ].join("\n");
  },
  fixerPrompt(code, score, issues) {
    return [
      `You are a CODE FIXER. The code below scored ${score}/10.`,
      `Fix ALL of the following issues. Output ONLY the corrected code (in a fenced code block). Do not explain what you changed.`,
      ``,
      `Issues:`,
      ...issues.map((issue, i) => `${i + 1}. ${issue}`),
      ``,
      `Code to fix:`,
      code,
    ].join("\n");
  },
};

// ── 2. Rubric Reviewer ──────────────────────────────────────────────────────

const rubricReviewer: PromptVariant = {
  name: "rubric-reviewer",
  description: "Explicit scoring rubric (correctness 0-3, edge cases 0-2, etc.)",
  builderPrompt: baseline.builderPrompt,
  reviewerPrompt(code) {
    return [
      `You are a STRICT CODE REVIEWER using a detailed scoring rubric.`,
      ``,
      `Score each category:`,
      `- Correctness (0-3): Does the code produce correct results for typical inputs?`,
      `- Edge cases (0-2): Does it handle boundary conditions, empty inputs, overflow?`,
      `- Security (0-1): No injection, no leaked secrets, safe defaults?`,
      `- Performance (0-1): Reasonable complexity, no unnecessary allocations?`,
      `- Readability (0-2): Clear naming, logical structure, appropriate comments?`,
      `- Error handling (0-1): Graceful failures, informative messages?`,
      ``,
      `Total score = sum of categories (max 10). Be strict.`,
      ``,
      `Respond with ONLY this JSON (no markdown, no code fence):`,
      `{"score": N, "issues": ["issue1", "issue2"], "summary": "brief overall assessment"}`,
      ``,
      `Code to review:`,
      code,
    ].join("\n");
  },
  fixerPrompt: baseline.fixerPrompt,
};

// ── 3. Chain-of-Thought Fixer ───────────────────────────────────────────────

const cotFixer: PromptVariant = {
  name: "cot-fixer",
  description: "Fixer analyzes each issue before writing code",
  builderPrompt: baseline.builderPrompt,
  reviewerPrompt: baseline.reviewerPrompt,
  fixerPrompt(code, score, issues) {
    return [
      `You are a CODE FIXER. The code below scored ${score}/10.`,
      ``,
      `Before writing code, analyze EACH issue:`,
      `1. What is the root cause?`,
      `2. What is the minimal correct fix?`,
      `3. Could the fix introduce regressions?`,
      ``,
      `Issues to fix:`,
      ...issues.map((issue, i) => `${i + 1}. ${issue}`),
      ``,
      `First write your analysis, then output the COMPLETE corrected code in a fenced code block.`,
      ``,
      `Code to fix:`,
      code,
    ].join("\n");
  },
};

// ── 4. Strict First Pass ────────────────────────────────────────────────────

const strictFirstPass: PromptVariant = {
  name: "strict-first-pass",
  description: "Reviewer caps first review at 6/10 to force a fix pass",
  builderPrompt: baseline.builderPrompt,
  reviewerPrompt(code) {
    return [
      `You are a STRICT CODE REVIEWER. Review the following code thoroughly.`,
      `Score it 1-10 (be harsh — 8+ means production-ready).`,
      ``,
      `IMPORTANT: For a FIRST review of any code, your score should NOT exceed 6/10.`,
      `Even good code benefits from at least one round of fixes. Be thorough in finding issues.`,
      `Check for: correctness, edge cases, security, performance, readability, error handling.`,
      ``,
      `Respond with ONLY this JSON (no markdown, no code fence):`,
      `{"score": N, "issues": ["issue1", "issue2"], "summary": "brief overall assessment"}`,
      ``,
      `Code to review:`,
      code,
    ].join("\n");
  },
  fixerPrompt: baseline.fixerPrompt,
};

// ── 5. Issue-Prioritized Fixer ──────────────────────────────────────────────

const issuePrioritizedFixer: PromptVariant = {
  name: "issue-prioritized-fixer",
  description: "Fixer addresses issues by severity order (critical → minor)",
  builderPrompt: baseline.builderPrompt,
  reviewerPrompt: baseline.reviewerPrompt,
  fixerPrompt(code, score, issues) {
    return [
      `You are a CODE FIXER. The code below scored ${score}/10.`,
      ``,
      `Fix the following issues in PRIORITY ORDER (most severe first):`,
      `1. Correctness bugs (wrong output, crashes)`,
      `2. Security vulnerabilities`,
      `3. Edge case failures`,
      `4. Performance issues`,
      `5. Readability / style`,
      ``,
      `Issues reported:`,
      ...issues.map((issue, i) => `${i + 1}. ${issue}`),
      ``,
      `Re-order these by severity, fix them top-down, and output ONLY the corrected code (in a fenced code block). Do not explain.`,
      ``,
      `Code to fix:`,
      code,
    ].join("\n");
  },
};

// ── 6. Eval-Aware Fixer ───────────────────────────────────────────────────

const evalAwareFixer: PromptVariant = {
  name: "eval-aware-fixer",
  description: "Uses structured evaluation results (passing/failing checks) to guide fixes",
  builderPrompt: baseline.builderPrompt,
  reviewerPrompt: baseline.reviewerPrompt,
  fixerPrompt(code, score, issues, evalResult?) {
    return targetedFixerPrompt(code, score, issues, evalResult);
  },
};

// ── Registry ────────────────────────────────────────────────────────────────

export const promptVariants: Record<string, PromptVariant> = {
  baseline,
  "rubric-reviewer": rubricReviewer,
  "cot-fixer": cotFixer,
  "strict-first-pass": strictFirstPass,
  "issue-prioritized-fixer": issuePrioritizedFixer,
  "eval-aware-fixer": evalAwareFixer,
};

export const variantNames = Object.keys(promptVariants);
