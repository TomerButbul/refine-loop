import { describe, it, expect } from "vitest";
import { formatFilesBlock, parseFilesBlock, isMultiFile } from "../../src/file-utils.js";
import { createSession, transition } from "../../src/state-machine.js";

function makeReviewJSON(score: number, issues: string[] = [], summary = "test") {
  return JSON.stringify({ score, issues, summary });
}

describe("formatFilesBlock", () => {
  it("formats files with markers", () => {
    const result = formatFilesBlock({
      "index.html": "<html></html>",
      "style.css": "body { color: red; }",
    });
    expect(result).toContain("--- file: index.html ---");
    expect(result).toContain("<html></html>");
    expect(result).toContain("--- file: style.css ---");
    expect(result).toContain("body { color: red; }");
  });

  it("preserves file content with newlines", () => {
    const result = formatFilesBlock({
      "app.js": "const a = 1;\nconst b = 2;",
    });
    expect(result).toContain("const a = 1;\nconst b = 2;");
  });
});

describe("parseFilesBlock", () => {
  it("parses file markers back to map", () => {
    const input = [
      "--- file: index.html ---",
      "<html></html>",
      "--- file: style.css ---",
      "body { color: red; }",
    ].join("\n");

    const result = parseFilesBlock(input);
    expect(result).not.toBeNull();
    expect(result!["index.html"]).toBe("<html></html>");
    expect(result!["style.css"]).toBe("body { color: red; }");
  });

  it("returns null for content without markers", () => {
    const result = parseFilesBlock("just some code\nwithout markers");
    expect(result).toBeNull();
  });

  it("handles multi-line file content", () => {
    const input = [
      "--- file: app.ts ---",
      "const a = 1;",
      "const b = 2;",
      "export { a, b };",
      "--- file: test.ts ---",
      "import { a } from './app';",
      "console.log(a);",
    ].join("\n");

    const result = parseFilesBlock(input);
    expect(result).not.toBeNull();
    expect(result!["app.ts"]).toBe("const a = 1;\nconst b = 2;\nexport { a, b };");
    expect(result!["test.ts"]).toBe("import { a } from './app';\nconsole.log(a);");
  });

  it("trims trailing newlines from file content", () => {
    const input = "--- file: app.ts ---\ncode\n\n\n";
    const result = parseFilesBlock(input);
    expect(result!["app.ts"]).toBe("code");
  });

  it("handles paths with directories", () => {
    const input = "--- file: src/components/Button.tsx ---\nexport const Button = () => {};";
    const result = parseFilesBlock(input);
    expect(result!["src/components/Button.tsx"]).toBe("export const Button = () => {};");
  });
});

describe("formatFilesBlock / parseFilesBlock roundtrip", () => {
  it("roundtrips correctly", () => {
    const original = {
      "index.html": "<html><body>Hello</body></html>",
      "style.css": "body {\n  margin: 0;\n}",
      "app.js": "console.log('hello');",
    };
    const formatted = formatFilesBlock(original);
    const parsed = parseFilesBlock(formatted);
    expect(parsed).toEqual(original);
  });
});

describe("isMultiFile", () => {
  it("detects file markers", () => {
    expect(isMultiFile("--- file: index.html ---\n<html></html>")).toBe(true);
  });

  it("returns false for plain code", () => {
    expect(isMultiFile("const x = 1;")).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isMultiFile("")).toBe(false);
  });

  it("detects markers with spaces", () => {
    expect(isMultiFile("---  file:  app.ts  ---")).toBe(true);
  });
});

describe("multi-file state machine integration", () => {
  it("building phase parses multi-file submission into session.files", () => {
    const { session } = createSession({ task: "test", multiFile: true });
    const code = [
      "--- file: index.html ---",
      "<html></html>",
      "--- file: style.css ---",
      "body {}",
    ].join("\n");

    transition(session, code);

    expect(session.files).toBeDefined();
    expect(session.files!["index.html"]).toBe("<html></html>");
    expect(session.files!["style.css"]).toBe("body {}");
  });

  it("single-file sessions still work (backward compat)", () => {
    const { session } = createSession({ task: "test" });
    transition(session, "const x = 1;");

    expect(session.currentCode).toBe("const x = 1;");
    expect(session.files).toBeUndefined();
    expect(session.multiFile).toBeUndefined();
  });

  it("auto-detects multi-file content even without multiFile flag", () => {
    const { session } = createSession({ task: "test" });
    const code = "--- file: app.js ---\nconst a = 1;\n--- file: test.js ---\nconst b = 2;";
    transition(session, code);

    // isMultiFile returns true, so it gets auto-detected
    // but multiFile wasn't set on session, so it won't be detected
    // (auto-detection only kicks in when session.multiFile is set OR isMultiFile is true)
    expect(session.multiFile).toBe(true);
    expect(session.files).toBeDefined();
  });

  it("history entries include files when multi-file", () => {
    const { session } = createSession({ task: "test", threshold: 8, multiFile: true });
    const code = "--- file: a.ts ---\nconst a = 1;\n--- file: b.ts ---\nconst b = 2;";

    transition(session, code); // building → reviewing
    transition(session, makeReviewJSON(9)); // reviewing → complete

    expect(session.history).toHaveLength(1);
    expect(session.history[0].files).toBeDefined();
    expect(session.history[0].files!["a.ts"]).toBe("const a = 1;");
  });

  it("fixing phase also parses multi-file content", () => {
    const { session } = createSession({ task: "test", threshold: 8, multiFile: true });

    // building → reviewing
    transition(session, "--- file: a.ts ---\nv1\n--- file: b.ts ---\nv1");
    // reviewing → fixing
    transition(session, makeReviewJSON(4, ["bug"]));
    // fixing → reviewing
    transition(session, "--- file: a.ts ---\nv2\n--- file: b.ts ---\nv2");

    expect(session.files!["a.ts"]).toBe("v2");
    expect(session.files!["b.ts"]).toBe("v2");
  });

  it("createSession sets multiFile and files when requested", () => {
    const { session } = createSession({ task: "test", multiFile: true });
    expect(session.multiFile).toBe(true);
    expect(session.files).toEqual({});
  });
});
