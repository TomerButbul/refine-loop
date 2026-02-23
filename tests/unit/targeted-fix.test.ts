import { describe, it, expect } from "vitest";
import { targetedFixerPrompt, fixerPrompt } from "../../src/prompts.js";
import { createSession, transition } from "../../src/state-machine.js";
import { promptVariants } from "../../src/prompt-variants.js";
import type { EvaluationResult } from "../../src/types.js";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

const sampleEvalResult: EvaluationResult = {
  score: 65,
  totalWeight: 20,
  passedWeight: 13,
  checks: [
    { name: "html-valid", passed: true, weight: 1, detail: "Valid HTML document" },
    { name: "input-field", passed: true, weight: 2, detail: "Has text input" },
    { name: "localstorage-set", passed: true, weight: 3, detail: "Saves to localStorage" },
    { name: "xss-prevention", passed: false, weight: 2, detail: "No sanitization found" },
    { name: "responsive", passed: false, weight: 1, detail: "No @media queries" },
    { name: "filter-buttons", passed: false, weight: 2, detail: "Missing filter UI" },
  ],
};

describe("targetedFixerPrompt", () => {
  it("includes DO NOT BREAK section for passing checks", () => {
    const result = targetedFixerPrompt("code", 5, ["bug"], sampleEvalResult);
    expect(result).toContain("DO NOT BREAK");
    expect(result).toContain("html-valid");
    expect(result).toContain("input-field");
    expect(result).toContain("localstorage-set");
  });

  it("includes MUST FIX section for failing checks", () => {
    const result = targetedFixerPrompt("code", 5, ["bug"], sampleEvalResult);
    expect(result).toContain("MUST FIX");
    expect(result).toContain("xss-prevention");
    expect(result).toContain("responsive");
    expect(result).toContain("filter-buttons");
  });

  it("includes weight annotations", () => {
    const result = targetedFixerPrompt("code", 5, ["bug"], sampleEvalResult);
    expect(result).toContain("[w=3]");
    expect(result).toContain("[w=2]");
    expect(result).toContain("[w=1]");
  });

  it("includes evaluation score summary", () => {
    const result = targetedFixerPrompt("code", 5, [], sampleEvalResult);
    expect(result).toContain("13/20");
    expect(result).toContain("65%");
  });

  it("includes reviewer issues when present", () => {
    const result = targetedFixerPrompt("code", 5, ["missing bold parsing", "no XSS prevention"], sampleEvalResult);
    expect(result).toContain("Reviewer Issues");
    expect(result).toContain("1. missing bold parsing");
    expect(result).toContain("2. no XSS prevention");
  });

  it("falls back to standard fixerPrompt when no evalResult", () => {
    const withEval = targetedFixerPrompt("code", 5, ["bug"]);
    const standard = fixerPrompt("code", 5, ["bug"]);
    expect(withEval).toBe(standard);
  });

  it("includes the code to fix", () => {
    const result = targetedFixerPrompt("const x = 1;", 4, [], sampleEvalResult);
    expect(result).toContain("const x = 1;");
  });

  it("includes check detail when provided", () => {
    const result = targetedFixerPrompt("code", 5, [], sampleEvalResult);
    expect(result).toContain("No sanitization found");
    expect(result).toContain("Valid HTML document");
  });
});

describe("eval-aware-fixer variant", () => {
  it("is registered in promptVariants", () => {
    expect(promptVariants["eval-aware-fixer"]).toBeDefined();
  });

  it("uses targeted prompt when evalResult provided", () => {
    const pv = promptVariants["eval-aware-fixer"]!;
    const result = pv.fixerPrompt("code", 5, ["bug"], sampleEvalResult);
    expect(result).toContain("DO NOT BREAK");
    expect(result).toContain("MUST FIX");
  });

  it("falls back to standard prompt when no evalResult", () => {
    const pv = promptVariants["eval-aware-fixer"]!;
    const result = pv.fixerPrompt("code", 5, ["bug"]);
    expect(result).toContain("CODE FIXER");
    expect(result).toContain("1. bug");
  });
});

describe("transition with evaluationResults", () => {
  it("passes evaluationResults to fixer prompt in reviewing→fixing", () => {
    const { session } = createSession({ task: "test", threshold: 8 });

    // Custom fixer that records what it receives
    let receivedEvalResult: EvaluationResult | undefined;
    const overrides = {
      fixerPrompt: (_code: string, _score: number, _issues: string[], evalResult?: EvaluationResult) => {
        receivedEvalResult = evalResult;
        return "CUSTOM_FIX";
      },
    };

    transition(session, "code", overrides); // building → reviewing
    transition(session, makeReviewJSON(4, ["bug"]), overrides, { evaluationResults: sampleEvalResult });

    expect(receivedEvalResult).toBeDefined();
    expect(receivedEvalResult!.score).toBe(65);
    expect(receivedEvalResult!.checks).toHaveLength(6);
  });

  it("works without evaluationResults (backward compat)", () => {
    const { session } = createSession({ task: "test", threshold: 8 });
    transition(session, "code"); // building → reviewing
    const result = transition(session, makeReviewJSON(4, ["bug"])); // reviewing → fixing
    expect(result.message).toContain("FIX phase");
    expect(result.message).toContain("CODE FIXER"); // default prompt
  });
});
