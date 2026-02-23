import type { Session, Review, EvaluationResult, ReviewFocus } from "./types.js";

export function builderPrompt(task: string, context: string): string {
  const contextBlock = context ? `\n\nContext / existing code to work with:\n${context}` : "";
  return [
    `You are a SENIOR DEVELOPER. Write clean, production-ready, well-structured code for the following task.`,
    `Output ONLY the code (in a fenced code block). Do not explain.`,
    ``,
    `Task: ${task}${contextBlock}`,
  ].join("\n");
}

export function reviewerPrompt(code: string): string {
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
}

export function fixerPrompt(code: string, score: number, issues: string[]): string {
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
}

export function targetedFixerPrompt(
  code: string,
  score: number,
  issues: string[],
  evalResult?: EvaluationResult
): string {
  if (!evalResult) {
    return fixerPrompt(code, score, issues);
  }

  const passing = evalResult.checks.filter((c) => c.passed);
  const failing = evalResult.checks.filter((c) => !c.passed);

  const lines: string[] = [
    `You are a CODE FIXER. The code below scored ${score}/10.`,
    `Evaluation: ${evalResult.passedWeight}/${evalResult.totalWeight} weighted checks passing (${evalResult.score}%).`,
    ``,
  ];

  if (passing.length > 0) {
    lines.push(`── DO NOT BREAK (passing checks) ──`);
    for (const c of passing) {
      lines.push(`  ✓ [w=${c.weight}] ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
    }
    lines.push(``);
  }

  if (failing.length > 0) {
    lines.push(`── MUST FIX (failing checks) ──`);
    for (const c of failing) {
      lines.push(`  ✗ [w=${c.weight}] ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
    }
    lines.push(``);
  }

  if (issues.length > 0) {
    lines.push(`── Reviewer Issues ──`);
    lines.push(...issues.map((issue, i) => `${i + 1}. ${issue}`));
    lines.push(``);
  }

  lines.push(
    `Fix the failing checks while preserving all passing behavior.`,
    `Output ONLY the corrected code (in a fenced code block). Do not explain what you changed.`,
    ``,
    `Code to fix:`,
    code
  );

  return lines.join("\n");
}

export function focusedReviewerPrompt(code: string, focus: ReviewFocus): string {
  return [
    `You are a STRICT CODE REVIEWER focused on: ${focus.name.toUpperCase()}.`,
    `${focus.description}`,
    ``,
    `Score this code 1-10 ONLY on the "${focus.name}" dimension (be harsh — 8+ means excellent).`,
    ``,
    `Respond with ONLY this JSON (no markdown, no code fence):`,
    `{"score": N, "issues": ["issue1", "issue2"], "summary": "brief ${focus.name} assessment"}`,
    ``,
    `Code to review:`,
    code,
  ].join("\n");
}

export function completionMessage(session: Session, finalReview: Review): string {
  const lines: string[] = [
    `✅ Refinement complete!`,
    ``,
    `Final score: ${finalReview.score}/10`,
    `Iterations: ${session.iteration}`,
    `Summary: ${finalReview.summary}`,
    ``,
    `── Final Code ──`,
    session.currentCode,
    ``,
  ];

  if (session.history.length > 1) {
    lines.push(`── Iteration History ──`);
    for (const entry of session.history) {
      if (entry.review) {
        lines.push(
          `  Iteration ${entry.iteration}: score ${entry.review.score}/10 — ${entry.review.summary}`
        );
      }
    }
    lines.push(``);
  }

  return lines.join("\n");
}
