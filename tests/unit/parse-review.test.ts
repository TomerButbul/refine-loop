import { describe, it, expect } from "vitest";
import { parseReview } from "../../src/parse-review.js";

describe("parseReview", () => {
  // ── Valid JSON ────────────────────────────────────────────────────────────

  it("parses valid JSON with all fields", () => {
    const input =
      '{"score": 7, "issues": ["no error handling", "missing types"], "summary": "decent but needs work"}';
    const result = parseReview(input);
    expect(result).toEqual({
      score: 7,
      issues: ["no error handling", "missing types"],
      summary: "decent but needs work",
    });
  });

  it("returns issues as string[] even when given non-string items", () => {
    const input = '{"score": 5, "issues": [1, true, null], "summary": "mixed"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.issues).toEqual(["1", "true", "null"]);
  });

  // ── Score clamping ────────────────────────────────────────────────────────

  it("clamps score of 0 to 1", () => {
    const input = '{"score": 0, "issues": [], "summary": "terrible"}';
    expect(parseReview(input)!.score).toBe(1);
  });

  it("clamps negative score to 1", () => {
    const input = '{"score": -3, "issues": [], "summary": "terrible"}';
    expect(parseReview(input)!.score).toBe(1);
  });

  it("clamps score above 10 to 10", () => {
    const input = '{"score": 15, "issues": [], "summary": "overly generous"}';
    expect(parseReview(input)!.score).toBe(10);
  });

  it("rounds fractional score", () => {
    const input = '{"score": 0.4, "issues": [], "summary": "low"}';
    expect(parseReview(input)!.score).toBe(1); // round(0.4)=0 → clamped to 1
  });

  it("rounds 7.6 to 8", () => {
    const input = '{"score": 7.6, "issues": [], "summary": "good"}';
    expect(parseReview(input)!.score).toBe(8);
  });

  // ── Markdown fallback ────────────────────────────────────────────────────

  it("extracts JSON from markdown code fences", () => {
    const input = `Here is my review:
\`\`\`json
{"score": 6, "issues": ["needs tests"], "summary": "okay"}
\`\`\``;
    const result = parseReview(input);
    expect(result).toEqual({
      score: 6,
      issues: ["needs tests"],
      summary: "okay",
    });
  });

  it("extracts JSON preceded by text", () => {
    const input = `I reviewed the code carefully.
{"score": 8, "issues": [], "summary": "production ready"}`;
    const result = parseReview(input);
    expect(result).toEqual({
      score: 8,
      issues: [],
      summary: "production ready",
    });
  });

  it("defaults missing issues to []", () => {
    const input = '{"score": 5, "summary": "no issues field"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.issues).toEqual([]);
  });

  it("defaults missing summary to 'No summary provided'", () => {
    const input = '{"score": 5, "issues": ["bug"]}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.summary).toBe("No summary provided");
  });

  // ── Failure cases ────────────────────────────────────────────────────────

  it("returns null for non-JSON text", () => {
    expect(parseReview("This is just a comment about the code.")).toBeNull();
  });

  it("returns null for JSON without score", () => {
    expect(parseReview('{"issues": ["bug"], "summary": "no score field"}')).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseReview("")).toBeNull();
  });

  it("returns null when score is a string", () => {
    expect(parseReview('{"score": "high", "issues": [], "summary": "wrong type"}')).toBeNull();
  });

  // ── Greedy regex bug (now fixed) ─────────────────────────────────────────

  it("handles multiple JSON objects — picks the first valid one, not a greedy span", () => {
    const input = `First review: {"score": 3, "issues": ["bad"], "summary": "poor"}
Some text in between
Second review: {"score": 9, "issues": [], "summary": "great"}`;
    const result = parseReview(input);
    expect(result).not.toBeNull();
    // Should parse the FIRST valid JSON object, not span across both
    expect(result!.score).toBe(3);
    expect(result!.summary).toBe("poor");
  });

  it("handles nested braces inside strings", () => {
    const input =
      '{"score": 7, "issues": ["missing {bracket} handling"], "summary": "needs work on {edge} cases"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(7);
  });

  // ── Escaped quotes and complex strings ────────────────────────────────────

  it("handles escaped quotes inside string values", () => {
    const input =
      '{"score": 6, "issues": ["needs \\"proper\\" error handling"], "summary": "has \\"issues\\""}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(6);
    expect(result!.issues).toEqual(['needs "proper" error handling']);
    expect(result!.summary).toBe('has "issues"');
  });

  it("handles escaped backslashes before quotes", () => {
    const input = '{"score": 5, "issues": ["path is C:\\\\Users\\\\test"], "summary": "ok"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(5);
  });

  it("handles deeply nested JSON objects in issues", () => {
    const input = '{"score": 4, "issues": ["config: {a: {b: 1}}"], "summary": "complex nesting"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(4);
    expect(result!.summary).toBe("complex nesting");
  });

  it("handles braces and escaped quotes in markdown-wrapped JSON", () => {
    const input = `Here is the review:
\`\`\`json
{"score": 8, "issues": ["fix {config} module", "handle \\"edge\\" case"], "summary": "good overall"}
\`\`\`
That's my review.`;
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(8);
    expect(result!.issues).toHaveLength(2);
  });

  it("handles string with only closing brace", () => {
    const input = '{"score": 7, "issues": ["missing }"], "summary": "brace issue"}';
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.score).toBe(7);
  });

  // ── Issue cap ─────────────────────────────────────────────────────────────

  it("caps issues at 50", () => {
    const issues = Array.from({ length: 100 }, (_, i) => `issue ${i}`);
    const input = JSON.stringify({ score: 3, issues, summary: "many issues" });
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.issues).toHaveLength(50);
    expect(result!.issues[0]).toBe("issue 0");
    expect(result!.issues[49]).toBe("issue 49");
  });

  it("does not cap issues when under limit", () => {
    const issues = Array.from({ length: 10 }, (_, i) => `issue ${i}`);
    const input = JSON.stringify({ score: 5, issues, summary: "some issues" });
    const result = parseReview(input);
    expect(result).not.toBeNull();
    expect(result!.issues).toHaveLength(10);
  });
});
