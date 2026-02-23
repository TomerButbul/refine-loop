import type { Review } from "./types.js";

/**
 * Attempt to parse a Review from raw content.
 * Tries direct JSON.parse first, then iterative brace-matching extraction
 * for content wrapped in markdown or preceded by text.
 */
export function parseReview(content: string): Review | null {
  // Try parsing the content directly
  const direct = tryParseReviewJSON(content);
  if (direct) return direct;

  // Iterative extraction: find each '{', try parsing progressively larger substrings.
  // Tracks whether we're inside a JSON string literal so braces within strings
  // (e.g. "fix the {config} issue") don't break the depth counter.
  for (let i = 0; i < content.length; i++) {
    if (content[i] !== "{") continue;

    let depth = 0;
    let inString = false;
    for (let j = i; j < content.length; j++) {
      const ch = content[j];

      if (inString) {
        if (ch === "\\") {
          j++; // skip escaped character (handles \", \\, etc.)
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      // Outside string
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
      }

      if (depth === 0) {
        const candidate = content.slice(i, j + 1);
        const result = tryParseReviewJSON(candidate);
        if (result) return result;
        break;
      }
    }
  }

  return null;
}

const MAX_ISSUES = 50;

function tryParseReviewJSON(text: string): Review | null {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.score === "number") {
      const issues = Array.isArray(parsed.issues)
        ? parsed.issues.slice(0, MAX_ISSUES).map(String)
        : [];
      return {
        score: Math.max(1, Math.min(10, Math.round(parsed.score))),
        issues,
        summary: typeof parsed.summary === "string" ? parsed.summary : "No summary provided",
      };
    }
  } catch {
    // not valid JSON
  }
  return null;
}
