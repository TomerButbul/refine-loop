import { describe, it, expect } from "vitest";
import { reviewFocusPresets, presetNames } from "../../src/review-focuses.js";
import { focusedReviewerPrompt } from "../../src/prompts.js";
import { createSession, transition } from "../../src/state-machine.js";
import type { ReviewFocus } from "../../src/types.js";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

describe("review focus presets", () => {
  it("has web-app, algorithm, api, and general presets", () => {
    expect(presetNames).toContain("web-app");
    expect(presetNames).toContain("algorithm");
    expect(presetNames).toContain("api");
    expect(presetNames).toContain("general");
  });

  it("each preset is a non-empty array of ReviewFocus", () => {
    for (const [name, preset] of Object.entries(reviewFocusPresets)) {
      expect(Array.isArray(preset), `${name} should be array`).toBe(true);
      expect(preset.length, `${name} should not be empty`).toBeGreaterThan(0);

      for (const focus of preset) {
        expect(focus.name).toBeTruthy();
        expect(focus.description).toBeTruthy();
        expect(focus.weight).toBeGreaterThanOrEqual(1);
        expect(focus.weight).toBeLessThanOrEqual(3);
      }
    }
  });

  it("web-app preset has correctness, UX, security, performance", () => {
    const names = reviewFocusPresets["web-app"].map((f) => f.name);
    expect(names).toContain("correctness");
    expect(names).toContain("UX/accessibility");
    expect(names).toContain("security");
    expect(names).toContain("performance");
  });

  it("correctness has highest weight in all presets", () => {
    for (const [name, preset] of Object.entries(reviewFocusPresets)) {
      const correctness = preset.find((f) => f.name === "correctness");
      expect(correctness, `${name} should have correctness focus`).toBeDefined();
      const maxWeight = Math.max(...preset.map((f) => f.weight));
      expect(correctness!.weight, `${name}: correctness should have max weight`).toBe(maxWeight);
    }
  });
});

describe("focusedReviewerPrompt", () => {
  const focus: ReviewFocus = {
    name: "security",
    description: "Check for XSS, injection risks, and unsafe patterns",
    weight: 2,
  };

  it("includes focus name in uppercase", () => {
    const result = focusedReviewerPrompt("code", focus);
    expect(result).toContain("SECURITY");
  });

  it("includes focus description", () => {
    const result = focusedReviewerPrompt("code", focus);
    expect(result).toContain("Check for XSS, injection risks, and unsafe patterns");
  });

  it("includes the code to review", () => {
    const result = focusedReviewerPrompt("const x = 1;", focus);
    expect(result).toContain("const x = 1;");
  });

  it("requests JSON format", () => {
    const result = focusedReviewerPrompt("code", focus);
    expect(result).toContain('"score"');
    expect(result).toContain('"issues"');
    expect(result).toContain('"summary"');
  });

  it("mentions dimension name in expected summary", () => {
    const result = focusedReviewerPrompt("code", focus);
    expect(result).toContain("security assessment");
  });
});

describe("multi-focus review state machine", () => {
  const focuses: ReviewFocus[] = [
    { name: "correctness", description: "Check correctness", weight: 3 },
    { name: "security", description: "Check security", weight: 2 },
  ];

  it("multi-focus session returns focused review prompt first", () => {
    const { session } = createSession({ task: "test", reviewFocuses: focuses });
    const result = transition(session, "code");

    expect(result.message).toContain("CORRECTNESS");
    expect(result.message).toContain("Review focus: correctness");
    expect(session.phase).toBe("reviewing");
  });

  it("collects reviews from all focuses before proceeding", () => {
    const { session } = createSession({ task: "test", threshold: 8, reviewFocuses: focuses });

    // building → reviewing (focus 1)
    transition(session, "code");

    // Submit review for focus 1 → returns focus 2 prompt
    const r2 = transition(session, makeReviewJSON(8, [], "correctness ok"));
    expect(r2.message).toContain("SECURITY");
    expect(session.phase).toBe("reviewing");

    // Submit review for focus 2 → now merges and proceeds
    const r3 = transition(session, makeReviewJSON(6, ["xss risk"], "security issues"));

    // Merged score: (8*3 + 6*2) / (3+2) = 36/5 = 7.2 → rounds to 7
    expect(r3.review).toBeDefined();
    expect(r3.review!.score).toBe(7);
    expect(r3.review!.issues).toContain("xss risk");
    expect(r3.review!.summary).toContain("correctness");
    expect(r3.review!.summary).toContain("security");
  });

  it("merged review score is weighted average", () => {
    const { session } = createSession({ task: "test", threshold: 10, reviewFocuses: focuses });

    transition(session, "code");
    transition(session, makeReviewJSON(10, [], "perfect correctness"));
    const result = transition(session, makeReviewJSON(5, ["issue"], "security problems"));

    // (10*3 + 5*2) / 5 = 40/5 = 8
    expect(result.review!.score).toBe(8);
  });

  it("session with no focuses works as before", () => {
    const { session } = createSession({ task: "test" });
    const result = transition(session, "code");

    expect(result.message).toContain("STRICT CODE REVIEWER"); // default prompt
    expect(session.reviewFocuses).toBeUndefined();
  });

  it("multi-focus fixing phase restarts focus sequence", () => {
    const { session } = createSession({
      task: "test",
      threshold: 9,
      maxIterations: 3,
      reviewFocuses: focuses,
    });

    // Iteration 1: build
    transition(session, "code v1");
    // Reviews
    transition(session, makeReviewJSON(6, [], "ok correctness"));
    const r = transition(session, makeReviewJSON(4, ["bug"], "bad security"));
    expect(r.message).toContain("FIX phase");

    // Fix → reviewing again, should restart focuses
    const r2 = transition(session, "code v2");
    expect(r2.message).toContain("CORRECTNESS"); // first focus again
    expect(r2.message).toContain("Review focus: correctness");
  });

  it("stores reviewFocuses on session from createSession", () => {
    const { session } = createSession({ task: "test", reviewFocuses: focuses });
    expect(session.reviewFocuses).toHaveLength(2);
    expect(session.reviewFocuses![0].name).toBe("correctness");
  });
});
