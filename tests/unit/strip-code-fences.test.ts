import { describe, it, expect } from "vitest";
import { stripCodeFences } from "../../src/strip-code-fences.js";

describe("stripCodeFences", () => {
  it("strips ```ts fences", () => {
    const input = "```ts\nconst x = 1;\n```";
    expect(stripCodeFences(input)).toBe("const x = 1;");
  });

  it("strips ```typescript fences", () => {
    const input = "```typescript\nconst x = 1;\n```";
    expect(stripCodeFences(input)).toBe("const x = 1;");
  });

  it("strips bare ``` fences (no language)", () => {
    const input = "```\nconst x = 1;\n```";
    expect(stripCodeFences(input)).toBe("const x = 1;");
  });

  it("preserves multiline content inside fences", () => {
    const input = "```ts\nline 1\nline 2\nline 3\n```";
    expect(stripCodeFences(input)).toBe("line 1\nline 2\nline 3");
  });

  it("returns content unchanged when no fences", () => {
    const input = "const x = 1;";
    expect(stripCodeFences(input)).toBe("const x = 1;");
  });

  it("handles leading/trailing whitespace around fences", () => {
    const input = "  \n```ts\ncode here\n```\n  ";
    expect(stripCodeFences(input)).toBe("code here");
  });

  it("does not strip if only opening fence exists", () => {
    const input = "```ts\nconst x = 1;";
    expect(stripCodeFences(input)).toBe("```ts\nconst x = 1;");
  });

  it("does not strip inner fences (nested markdown)", () => {
    const input = "```ts\nconst md = `\\`\\`\\`js\\ncode\\n\\`\\`\\``;\n```";
    expect(stripCodeFences(input)).toContain("const md");
  });

  it("handles empty code block", () => {
    const input = "```ts\n\n```";
    expect(stripCodeFences(input)).toBe("");
  });
});
