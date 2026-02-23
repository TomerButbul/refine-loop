/**
 * Predefined review focus presets for parallel (multi-focus) reviews.
 * Each preset defines multiple review "angles" that are scored independently
 * and merged into a weighted average.
 */

import type { ReviewFocus } from "./types.js";

// ── Presets ──────────────────────────────────────────────────────────────────

const webApp: ReviewFocus[] = [
  {
    name: "correctness",
    description:
      "Does the code implement ALL required features correctly? Check every functional requirement. Test edge cases mentally.",
    weight: 3,
  },
  {
    name: "UX/accessibility",
    description:
      "Is the UI clean, responsive, and accessible? Check for ARIA labels, semantic HTML, keyboard support, mobile layout, and visual polish.",
    weight: 2,
  },
  {
    name: "security",
    description:
      "Are there XSS vulnerabilities, injection risks, or unsafe patterns? Check innerHTML usage, input sanitization, and CSP readiness.",
    weight: 2,
  },
  {
    name: "performance",
    description:
      "Is the code efficient? Check for unnecessary DOM queries, memory leaks (event listeners, intervals), and excessive re-renders.",
    weight: 1,
  },
];

const algorithm: ReviewFocus[] = [
  {
    name: "correctness",
    description:
      "Does the algorithm produce correct output for ALL inputs including edge cases? Check boundary conditions, empty inputs, overflow, negative numbers.",
    weight: 3,
  },
  {
    name: "complexity",
    description:
      "Is the time/space complexity optimal or acceptable? Identify the big-O and check if a better approach exists.",
    weight: 2,
  },
  {
    name: "robustness",
    description:
      "Does it handle invalid inputs gracefully? Check type handling, error cases, and defensive coding.",
    weight: 1,
  },
];

const api: ReviewFocus[] = [
  {
    name: "correctness",
    description:
      "Does the API implement all required endpoints with correct request/response formats? Check status codes, error responses, and data validation.",
    weight: 3,
  },
  {
    name: "security",
    description:
      "Are there authentication gaps, injection vulnerabilities, or missing input validation? Check auth middleware, SQL/NoSQL injection, and rate limiting.",
    weight: 3,
  },
  {
    name: "API design",
    description:
      "Does it follow REST conventions (or the specified pattern)? Check URL naming, HTTP methods, pagination, and error format consistency.",
    weight: 2,
  },
  {
    name: "error handling",
    description:
      "Are errors caught, logged, and returned with appropriate status codes and messages? Check for unhandled promise rejections and missing try/catch.",
    weight: 1,
  },
];

const general: ReviewFocus[] = [
  {
    name: "correctness",
    description:
      "Does the code do what it's supposed to? Check all requirements, edge cases, and expected behavior.",
    weight: 3,
  },
  {
    name: "quality",
    description:
      "Is the code well-structured, readable, and maintainable? Check naming, organization, and appropriate abstraction level.",
    weight: 2,
  },
];

// ── Registry ─────────────────────────────────────────────────────────────────

export const reviewFocusPresets: Record<string, ReviewFocus[]> = {
  "web-app": webApp,
  algorithm,
  api,
  general,
};

export const presetNames = Object.keys(reviewFocusPresets);
