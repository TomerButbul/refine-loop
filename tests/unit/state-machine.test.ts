import { describe, it, expect } from "vitest";
import { createSession, transition, type PromptOverrides } from "../../src/state-machine.js";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

describe("createSession", () => {
  it("returns phase=building, iteration=1", () => {
    const { session } = createSession({ task: "write a parser" });
    expect(session.phase).toBe("building");
    expect(session.iteration).toBe(1);
    expect(session.history).toEqual([]);
    expect(session.currentCode).toBe("");
  });

  it("applies defaults for optional params", () => {
    const { session } = createSession({ task: "test" });
    expect(session.maxIterations).toBe(3);
    expect(session.threshold).toBe(8);
    expect(session.context).toBe("");
  });

  it("uses provided values", () => {
    const { session } = createSession({
      task: "test",
      context: "existing code",
      maxIterations: 5,
      threshold: 9,
    });
    expect(session.maxIterations).toBe(5);
    expect(session.threshold).toBe(9);
    expect(session.context).toBe("existing code");
  });

  it("returns a builder prompt", () => {
    const { prompt } = createSession({ task: "write a parser" });
    expect(prompt).toContain("SENIOR DEVELOPER");
    expect(prompt).toContain("write a parser");
  });

  it("generates unique session IDs", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const { session } = createSession({ task: "test" });
      ids.add(session.id);
    }
    expect(ids.size).toBe(100);
  });
});

describe("transition", () => {
  // ── building → reviewing ──────────────────────────────────────────────────

  it("building → reviewing: stores code, returns review prompt", () => {
    const { session } = createSession({ task: "test" });
    const result = transition(session, "const x = 1;");

    expect(session.phase).toBe("reviewing");
    expect(session.currentCode).toBe("const x = 1;");
    expect(result.isComplete).toBe(false);
    expect(result.message).toContain("REVIEW phase");
    expect(result.message).toContain("STRICT CODE REVIEWER");
  });

  // ── reviewing → complete (score meets threshold) ──────────────────────────

  it("reviewing → complete when score >= threshold", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code here"); // building → reviewing

    const result = transition(session, makeReviewJSON(9));

    expect(session.phase).toBe("complete");
    expect(result.isComplete).toBe(true);
    expect(result.review!.score).toBe(9);
    expect(result.message).toContain("Refinement complete");
  });

  it("score at exact threshold (>= not >) → complete", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code");

    const result = transition(session, makeReviewJSON(8));

    expect(session.phase).toBe("complete");
    expect(result.isComplete).toBe(true);
  });

  // ── reviewing → fixing (score below threshold) ────────────────────────────

  it("reviewing → fixing when score < threshold", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code");

    const result = transition(session, makeReviewJSON(5, ["bug1", "bug2"]));

    expect(session.phase).toBe("fixing");
    expect(result.isComplete).toBe(false);
    expect(result.review!.score).toBe(5);
    expect(result.message).toContain("FIX phase");
    expect(result.message).toContain("bug1");
  });

  // ── fixing → reviewing ────────────────────────────────────────────────────

  it("fixing → reviewing: increments iteration, stores new code", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code v1"); // building → reviewing
    transition(session, makeReviewJSON(4, ["fix this"])); // reviewing → fixing

    expect(session.iteration).toBe(1);
    const result = transition(session, "code v2"); // fixing → reviewing

    expect(session.phase).toBe("reviewing");
    expect(session.iteration).toBe(2);
    expect(session.currentCode).toBe("code v2");
    expect(result.isComplete).toBe(false);
    expect(result.message).toContain("iteration 2");
  });

  // ── Max iterations → complete ─────────────────────────────────────────────

  it("max iterations reached → complete despite low score", () => {
    const { session } = createSession({
      task: "test",
      threshold: 8,
      maxIterations: 1,
    });
    transition(session, "code"); // building → reviewing

    const result = transition(session, makeReviewJSON(3, ["still bad"]));

    expect(session.phase).toBe("complete");
    expect(result.isComplete).toBe(true);
    expect(result.message).toContain("Max iterations reached");
  });

  // ── Bad review JSON → stays reviewing with error ──────────────────────────

  it("bad review JSON → stays reviewing with error", () => {
    const { session } = createSession({ task: "test" });
    transition(session, "code"); // building → reviewing

    const result = transition(session, "this is not json");

    expect(session.phase).toBe("reviewing"); // stays in reviewing
    expect(result.isComplete).toBe(false);
    expect(result.error).toBe("parse_failed");
    expect(result.message).toContain("Could not parse review JSON");
  });

  // ── Complete → idempotent ─────────────────────────────────────────────────

  it("complete → idempotent: re-submitting returns same result", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "final code");
    transition(session, makeReviewJSON(9));

    expect(session.phase).toBe("complete");

    const result = transition(session, "anything");

    expect(session.phase).toBe("complete");
    expect(result.isComplete).toBe(true);
    expect(result.message).toContain("already complete");
  });

  // ── Full multi-iteration cycle ────────────────────────────────────────────

  it("full cycle: build → review(low) → fix → review(high) → complete", () => {
    const { session } = createSession({
      task: "write a sort",
      threshold: 8,
      maxIterations: 3,
    });

    // Iteration 1: build
    const r1 = transition(session, "function sort(arr) { return arr; }");
    expect(r1.isComplete).toBe(false);
    expect(session.phase).toBe("reviewing");

    // Iteration 1: review (low score)
    const r2 = transition(session, makeReviewJSON(4, ["doesn't actually sort"], "broken"));
    expect(r2.isComplete).toBe(false);
    expect(session.phase).toBe("fixing");

    // Iteration 2: fix
    const r3 = transition(session, "function sort(arr) { return arr.sort(); }");
    expect(r3.isComplete).toBe(false);
    expect(session.phase).toBe("reviewing");
    expect(session.iteration).toBe(2);

    // Iteration 2: review (high score)
    const r4 = transition(session, makeReviewJSON(9, [], "production ready"));
    expect(r4.isComplete).toBe(true);
    expect(session.phase).toBe("complete");
    expect(r4.review!.score).toBe(9);
  });

  // ── History accumulates correctly ─────────────────────────────────────────

  it("history accumulates across iterations", () => {
    const { session } = createSession({
      task: "test",
      threshold: 9,
      maxIterations: 5,
    });

    transition(session, "code v1");
    transition(session, makeReviewJSON(4, ["issue1"]));
    transition(session, "code v2");
    transition(session, makeReviewJSON(7, ["issue2"]));
    transition(session, "code v3");
    transition(session, makeReviewJSON(9));

    expect(session.history).toHaveLength(3);
    expect(session.history[0].iteration).toBe(1);
    expect(session.history[0].review!.score).toBe(4);
    expect(session.history[1].iteration).toBe(2);
    expect(session.history[1].review!.score).toBe(7);
    expect(session.history[2].iteration).toBe(3);
    expect(session.history[2].review!.score).toBe(9);
  });

  // ── Code fence stripping ───────────────────────────────────────────────────

  it("strips code fences from building submissions", () => {
    const { session } = createSession({ task: "test" });
    transition(session, "```ts\nconst x = 1;\n```");
    expect(session.currentCode).toBe("const x = 1;");
  });

  it("strips code fences from fixing submissions", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code v1");
    transition(session, makeReviewJSON(3, ["bug"]));
    transition(session, "```typescript\nconst fixed = true;\n```");
    expect(session.currentCode).toBe("const fixed = true;");
  });

  // ── Prompt overrides ──────────────────────────────────────────────────────

  it("uses custom reviewerPrompt when overrides provided", () => {
    const { session } = createSession({ task: "test" });
    const overrides: PromptOverrides = {
      reviewerPrompt: (code) => `CUSTOM_REVIEWER: ${code}`,
    };

    const result = transition(session, "my code", overrides);

    expect(result.message).toContain("CUSTOM_REVIEWER: my code");
  });

  it("uses custom fixerPrompt when overrides provided", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    const overrides: PromptOverrides = {
      fixerPrompt: (code, score, issues) =>
        `CUSTOM_FIXER score=${score} issues=${issues.join(",")} code=${code}`,
    };

    transition(session, "code", overrides); // building → reviewing
    const result = transition(session, makeReviewJSON(4, ["bug1", "bug2"]), overrides); // reviewing → fixing

    expect(result.message).toContain("CUSTOM_FIXER score=4 issues=bug1,bug2 code=code");
  });

  it("uses default prompts when no overrides provided", () => {
    const { session } = createSession({ task: "test" });

    const result = transition(session, "code");

    // Default reviewer prompt contains "STRICT CODE REVIEWER"
    expect(result.message).toContain("STRICT CODE REVIEWER");
  });

  it("custom prompts flow through a full cycle", () => {
    const { session } = createSession({ task: "test", threshold: 8, maxIterations: 3 });
    const overrides: PromptOverrides = {
      reviewerPrompt: (code) => `VARIANT_REVIEW: ${code}`,
      fixerPrompt: (code, _score, _issues) => `VARIANT_FIX: ${code}`,
    };

    // build → reviewing (uses custom reviewer)
    const r1 = transition(session, "v1 code", overrides);
    expect(r1.message).toContain("VARIANT_REVIEW: v1 code");

    // review (low) → fixing (uses custom fixer)
    const r2 = transition(session, makeReviewJSON(4, ["issue"]), overrides);
    expect(r2.message).toContain("VARIANT_FIX: v1 code");

    // fix → reviewing again (uses custom reviewer)
    const r3 = transition(session, "v2 code", overrides);
    expect(r3.message).toContain("VARIANT_REVIEW: v2 code");

    // review (high) → complete
    const r4 = transition(session, makeReviewJSON(9), overrides);
    expect(r4.isComplete).toBe(true);
  });
});
