import { describe, it, expect } from "vitest";
import {
  builderPrompt,
  reviewerPrompt,
  fixerPrompt,
  completionMessage,
} from "../../src/prompts.js";
import type { Session, Review } from "../../src/types.js";

describe("builderPrompt", () => {
  it("includes task description", () => {
    const result = builderPrompt("Write a parser", "");
    expect(result).toContain("Write a parser");
  });

  it("includes SENIOR DEVELOPER role", () => {
    const result = builderPrompt("test", "");
    expect(result).toContain("SENIOR DEVELOPER");
  });

  it("omits context block when context is empty", () => {
    const result = builderPrompt("test", "");
    expect(result).not.toContain("Context / existing code");
  });

  it("includes context block when context is provided", () => {
    const result = builderPrompt("test", "const x = 1;");
    expect(result).toContain("Context / existing code to work with:");
    expect(result).toContain("const x = 1;");
  });
});

describe("reviewerPrompt", () => {
  it("includes the code to review", () => {
    const result = reviewerPrompt("function add(a, b) { return a + b; }");
    expect(result).toContain("function add(a, b) { return a + b; }");
  });

  it("includes STRICT CODE REVIEWER role", () => {
    const result = reviewerPrompt("code");
    expect(result).toContain("STRICT CODE REVIEWER");
  });

  it("includes expected JSON format", () => {
    const result = reviewerPrompt("code");
    expect(result).toContain('"score"');
    expect(result).toContain('"issues"');
    expect(result).toContain('"summary"');
  });
});

describe("fixerPrompt", () => {
  it("includes score", () => {
    const result = fixerPrompt("code", 4, ["bug"]);
    expect(result).toContain("4/10");
  });

  it("includes all issues numbered", () => {
    const result = fixerPrompt("code", 3, ["issue A", "issue B", "issue C"]);
    expect(result).toContain("1. issue A");
    expect(result).toContain("2. issue B");
    expect(result).toContain("3. issue C");
  });

  it("includes the code to fix", () => {
    const result = fixerPrompt("const broken = true;", 2, ["it's broken"]);
    expect(result).toContain("const broken = true;");
  });

  it("includes CODE FIXER role", () => {
    const result = fixerPrompt("code", 5, []);
    expect(result).toContain("CODE FIXER");
  });
});

describe("completionMessage", () => {
  function makeSession(overrides: Partial<Session> = {}): Session {
    return {
      id: "test-id",
      task: "test task",
      context: "",
      phase: "complete",
      iteration: 1,
      maxIterations: 3,
      threshold: 8,
      currentCode: "final code here",
      history: [],
      ...overrides,
    };
  }

  const review: Review = {
    score: 9,
    issues: [],
    summary: "excellent code",
  };

  it("includes final score", () => {
    const result = completionMessage(makeSession(), review);
    expect(result).toContain("9/10");
  });

  it("includes iteration count", () => {
    const result = completionMessage(makeSession({ iteration: 2 }), review);
    expect(result).toContain("Iterations: 2");
  });

  it("includes summary", () => {
    const result = completionMessage(makeSession(), review);
    expect(result).toContain("excellent code");
  });

  it("includes final code", () => {
    const result = completionMessage(makeSession(), review);
    expect(result).toContain("final code here");
  });

  it("shows iteration history when > 1 history entries", () => {
    const session = makeSession({
      history: [
        {
          iteration: 1,
          code: "v1",
          review: { score: 4, issues: ["bug"], summary: "poor" },
        },
        {
          iteration: 2,
          code: "v2",
          review: { score: 9, issues: [], summary: "great" },
        },
      ],
    });
    const result = completionMessage(session, review);
    expect(result).toContain("Iteration History");
    expect(result).toContain("Iteration 1: score 4/10");
    expect(result).toContain("Iteration 2: score 9/10");
  });

  it("omits iteration history when only 1 entry", () => {
    const session = makeSession({
      history: [
        {
          iteration: 1,
          code: "v1",
          review: { score: 9, issues: [], summary: "great" },
        },
      ],
    });
    const result = completionMessage(session, review);
    expect(result).not.toContain("Iteration History");
  });
});
