/**
 * Bug-catalog-driven probabilistic simulation for realistic benchmark results.
 *
 * Instead of hardcoded scores, each trial rolls per-bug presence probabilities,
 * simulates detection and fix rates per variant, and introduces regressions —
 * producing meaningfully varied outcomes across trials.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface BugDef {
  id: string;
  description: string;
  severity: "critical" | "major" | "minor";
  scoreImpact: number; // how much this bug costs (positive = deduction)
  category: string; // e.g. "correctness", "performance", "api"
  presenceProb: number; // 0.50–0.95: chance this bug appears in first pass
  fixDifficulty: number; // 0.0–1.0: higher = harder to fix
}

export interface VariantBehavior {
  detectionRate: number; // 0–1: fraction of bugs the reviewer detects
  scoreBias: number; // additive bias on review score
  scoreNoiseSigma: number; // std dev of Gaussian noise on score
  fixRateMultiplier: number; // multiplied with (1 - fixDifficulty) for fix chance
  regressionRate: number; // chance of introducing a regression per fix round
  severityBoosts?: Partial<Record<"critical" | "major" | "minor", number>>;
  iterationOneBias?: number; // extra bias on iteration 1 only
}

export interface ActiveBug extends BugDef {
  detected: boolean;
  fixed: boolean;
}

export interface SimReviewResult {
  score: number;
  issues: string[];
  summary: string;
}

export interface SimFixResult {
  activeBugs: ActiveBug[]; // updated bug list (some fixed, maybe regressions added)
  fixedCount: number;
  regressionsAdded: number;
}

// ── Bug catalogs per task ──────────────────────────────────────────────────

export const bugCatalogs: Record<string, BugDef[]> = {
  "cron-parser": [
    {
      id: "cp-1",
      description: "No validation for step === 0 (infinite loop)",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.9,
      fixDifficulty: 0.2,
    },
    {
      id: "cp-2",
      description: "No bounds validation for field values",
      severity: "major",
      scoreImpact: 1.0,
      category: "validation",
      presenceProb: 0.85,
      fixDifficulty: 0.3,
    },
    {
      id: "cp-3",
      description: "O(N) minute scan in nextN is very slow",
      severity: "major",
      scoreImpact: 1.0,
      category: "performance",
      presenceProb: 0.8,
      fixDifficulty: 0.6,
    },
    {
      id: "cp-4",
      description: "No month/day name support",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.7,
      fixDifficulty: 0.4,
    },
    {
      id: "cp-5",
      description: "DOW 7 not mapped to Sunday",
      severity: "minor",
      scoreImpact: 0.5,
      category: "correctness",
      presenceProb: 0.75,
      fixDifficulty: 0.15,
    },
    {
      id: "cp-6",
      description: "No special string support (@yearly etc.)",
      severity: "minor",
      scoreImpact: 0.5,
      category: "api",
      presenceProb: 0.65,
      fixDifficulty: 0.3,
    },
  ],
  "lru-cache-ttl": [
    {
      id: "lru-1",
      description: "No TTL check on get() — expired entries returned",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.92,
      fixDifficulty: 0.2,
    },
    {
      id: "lru-2",
      description: "No cleanup interval for eager expiration",
      severity: "major",
      scoreImpact: 1.0,
      category: "performance",
      presenceProb: 0.8,
      fixDifficulty: 0.4,
    },
    {
      id: "lru-3",
      description: "No destroy() method for timer cleanup",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.85,
      fixDifficulty: 0.2,
    },
    {
      id: "lru-4",
      description: "Duplicate linked list node on rapid set()",
      severity: "minor",
      scoreImpact: 0.7,
      category: "correctness",
      presenceProb: 0.6,
      fixDifficulty: 0.5,
    },
  ],
  "typed-event-emitter": [
    {
      id: "ee-1",
      description: "once() modifies Set during forEach iteration",
      severity: "critical",
      scoreImpact: 1.5,
      category: "correctness",
      presenceProb: 0.88,
      fixDifficulty: 0.3,
    },
    {
      id: "ee-2",
      description: "No waitFor() method",
      severity: "major",
      scoreImpact: 1.2,
      category: "api",
      presenceProb: 0.8,
      fixDifficulty: 0.5,
    },
    {
      id: "ee-3",
      description: "Uses Function type instead of typed Handler<T>",
      severity: "minor",
      scoreImpact: 0.5,
      category: "types",
      presenceProb: 0.7,
      fixDifficulty: 0.2,
    },
  ],
  "weighted-intervals": [
    {
      id: "wi-1",
      description: "Predecessor search is O(n) not O(log n)",
      severity: "major",
      scoreImpact: 1.2,
      category: "performance",
      presenceProb: 0.85,
      fixDifficulty: 0.4,
    },
    {
      id: "wi-2",
      description: "No backtracking — selected array always empty",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.9,
      fixDifficulty: 0.5,
    },
    {
      id: "wi-3",
      description: "Equal endpoints not handled in predecessor",
      severity: "minor",
      scoreImpact: 0.5,
      category: "correctness",
      presenceProb: 0.65,
      fixDifficulty: 0.3,
    },
  ],
  "token-bucket": [
    {
      id: "tb-1",
      description: "waitForTokens not FIFO — starvation risk",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.9,
      fixDifficulty: 0.6,
    },
    {
      id: "tb-2",
      description: "No waiter queue",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.85,
      fixDifficulty: 0.5,
    },
    {
      id: "tb-3",
      description: "No destroy() — leaks timers",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.88,
      fixDifficulty: 0.2,
    },
    {
      id: "tb-4",
      description: "No zero-token edge case handling",
      severity: "minor",
      scoreImpact: 0.4,
      category: "correctness",
      presenceProb: 0.55,
      fixDifficulty: 0.1,
    },
    {
      id: "tb-5",
      description: "Fixed 100ms polling is wasteful",
      severity: "minor",
      scoreImpact: 0.5,
      category: "performance",
      presenceProb: 0.7,
      fixDifficulty: 0.3,
    },
  ],
  "expression-parser": [
    {
      id: "ep-1",
      description: "No unary minus support — '-5' crashes",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.92,
      fixDifficulty: 0.4,
    },
    {
      id: "ep-2",
      description: "No exponentiation (^) operator",
      severity: "major",
      scoreImpact: 1.5,
      category: "api",
      presenceProb: 0.88,
      fixDifficulty: 0.5,
    },
    {
      id: "ep-3",
      description: "Inconsistent whitespace handling",
      severity: "minor",
      scoreImpact: 0.5,
      category: "correctness",
      presenceProb: 0.75,
      fixDifficulty: 0.2,
    },
    {
      id: "ep-4",
      description: "No error position reporting",
      severity: "minor",
      scoreImpact: 0.5,
      category: "api",
      presenceProb: 0.7,
      fixDifficulty: 0.3,
    },
    {
      id: "ep-5",
      description: "No AST type discrimination — uses generic object",
      severity: "minor",
      scoreImpact: 0.4,
      category: "types",
      presenceProb: 0.65,
      fixDifficulty: 0.2,
    },
  ],
  "migration-engine": [
    {
      id: "me-1",
      description: "No transactional rollback on mid-batch failure",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.92,
      fixDifficulty: 0.7,
    },
    {
      id: "me-2",
      description: "Rollback iterates forward instead of backward",
      severity: "critical",
      scoreImpact: 1.5,
      category: "correctness",
      presenceProb: 0.85,
      fixDifficulty: 0.4,
    },
    {
      id: "me-3",
      description: "No duplicate version detection",
      severity: "major",
      scoreImpact: 1.0,
      category: "validation",
      presenceProb: 0.8,
      fixDifficulty: 0.2,
    },
    {
      id: "me-4",
      description: "No concurrency lock",
      severity: "major",
      scoreImpact: 1.0,
      category: "correctness",
      presenceProb: 0.75,
      fixDifficulty: 0.5,
    },
  ],
  "http-retry-client": [
    {
      id: "hrc-1",
      description: "No circuit breaker check before request",
      severity: "critical",
      scoreImpact: 1.5,
      category: "correctness",
      presenceProb: 0.9,
      fixDifficulty: 0.5,
    },
    {
      id: "hrc-2",
      description: "No AbortController for timeout",
      severity: "critical",
      scoreImpact: 1.5,
      category: "correctness",
      presenceProb: 0.88,
      fixDifficulty: 0.4,
    },
    {
      id: "hrc-3",
      description: "Missing 429 handling with Retry-After",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.82,
      fixDifficulty: 0.4,
    },
    {
      id: "hrc-4",
      description: "No jitter on exponential backoff",
      severity: "major",
      scoreImpact: 0.8,
      category: "correctness",
      presenceProb: 0.78,
      fixDifficulty: 0.2,
    },
    {
      id: "hrc-5",
      description: "No circuit state transitions (open→half-open→closed)",
      severity: "major",
      scoreImpact: 1.0,
      category: "correctness",
      presenceProb: 0.8,
      fixDifficulty: 0.6,
    },
    {
      id: "hrc-6",
      description: "Concurrent requests don't share circuit state",
      severity: "minor",
      scoreImpact: 0.5,
      category: "correctness",
      presenceProb: 0.55,
      fixDifficulty: 0.5,
    },
  ],
  "myers-diff": [
    {
      id: "md-1",
      description: "Uses LCS not Myers — not shortest edit script",
      severity: "critical",
      scoreImpact: 2.0,
      category: "correctness",
      presenceProb: 0.85,
      fixDifficulty: 0.8,
    },
    {
      id: "md-2",
      description: "O(nm) space instead of O(n+m)",
      severity: "major",
      scoreImpact: 1.0,
      category: "performance",
      presenceProb: 0.8,
      fixDifficulty: 0.7,
    },
    {
      id: "md-3",
      description: "No patch() function",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.88,
      fixDifficulty: 0.3,
    },
    {
      id: "md-4",
      description: "No prefix/suffix optimization",
      severity: "minor",
      scoreImpact: 0.5,
      category: "performance",
      presenceProb: 0.7,
      fixDifficulty: 0.3,
    },
  ],
  "state-machine-dsl": [
    {
      id: "sm-1",
      description: "No enter/exit actions on transitions",
      severity: "major",
      scoreImpact: 1.2,
      category: "api",
      presenceProb: 0.88,
      fixDifficulty: 0.4,
    },
    {
      id: "sm-2",
      description: "No guard conditions for conditional transitions",
      severity: "major",
      scoreImpact: 1.0,
      category: "api",
      presenceProb: 0.75,
      fixDifficulty: 0.6,
    },
    {
      id: "sm-3",
      description: "No context (extended state) support",
      severity: "major",
      scoreImpact: 1.2,
      category: "api",
      presenceProb: 0.82,
      fixDifficulty: 0.5,
    },
    {
      id: "sm-4",
      description: "Types use generic strings — no compile-time safety",
      severity: "minor",
      scoreImpact: 0.7,
      category: "types",
      presenceProb: 0.7,
      fixDifficulty: 0.4,
    },
    {
      id: "sm-5",
      description: "matches() doesn't narrow context type",
      severity: "minor",
      scoreImpact: 0.5,
      category: "types",
      presenceProb: 0.6,
      fixDifficulty: 0.5,
    },
  ],
};

// ── Variant behaviors ──────────────────────────────────────────────────────

export const variantBehaviors: Record<string, VariantBehavior> = {
  baseline: {
    detectionRate: 0.85,
    scoreBias: 0,
    scoreNoiseSigma: 0.8,
    fixRateMultiplier: 0.8,
    regressionRate: 0.08,
  },
  "rubric-reviewer": {
    detectionRate: 0.95,
    scoreBias: -0.5,
    scoreNoiseSigma: 0.5,
    fixRateMultiplier: 0.8,
    regressionRate: 0.08,
  },
  "cot-fixer": {
    detectionRate: 0.85,
    scoreBias: 0,
    scoreNoiseSigma: 0.8,
    fixRateMultiplier: 0.93,
    regressionRate: 0.03,
  },
  "strict-first-pass": {
    detectionRate: 0.85,
    scoreBias: -0.3,
    scoreNoiseSigma: 0.8,
    fixRateMultiplier: 0.8,
    regressionRate: 0.08,
    iterationOneBias: -1.5,
  },
  "issue-prioritized-fixer": {
    detectionRate: 0.85,
    scoreBias: 0,
    scoreNoiseSigma: 0.8,
    fixRateMultiplier: 0.8,
    regressionRate: 0.06,
    severityBoosts: { critical: 0.12, minor: -0.1 },
  },
};

// ── Regression pool (minor bugs introduced during fixes) ───────────────────

const REGRESSION_POOL: BugDef[] = [
  {
    id: "reg-1",
    description: "Introduced off-by-one in boundary check",
    severity: "minor",
    scoreImpact: 0.4,
    category: "correctness",
    presenceProb: 1,
    fixDifficulty: 0.2,
  },
  {
    id: "reg-2",
    description: "Accidental variable shadowing in nested scope",
    severity: "minor",
    scoreImpact: 0.3,
    category: "correctness",
    presenceProb: 1,
    fixDifficulty: 0.15,
  },
  {
    id: "reg-3",
    description: "Missing null check after refactor",
    severity: "minor",
    scoreImpact: 0.5,
    category: "correctness",
    presenceProb: 1,
    fixDifficulty: 0.2,
  },
  {
    id: "reg-4",
    description: "Unused import left after fix",
    severity: "minor",
    scoreImpact: 0.2,
    category: "style",
    presenceProb: 1,
    fixDifficulty: 0.05,
  },
  {
    id: "reg-5",
    description: "Edge case regression in error path",
    severity: "minor",
    scoreImpact: 0.4,
    category: "correctness",
    presenceProb: 1,
    fixDifficulty: 0.25,
  },
];

// ── Gaussian noise (Box-Muller transform) ──────────────────────────────────

export function gaussianNoise(rng: () => number, sigma: number): number {
  const u1 = rng();
  const u2 = rng();
  // Box-Muller: two uniform randoms → one standard normal
  const z = Math.sqrt(-2 * Math.log(Math.max(u1, 1e-10))) * Math.cos(2 * Math.PI * u2);
  return z * sigma;
}

// ── Simulation functions ───────────────────────────────────────────────────

/**
 * Roll per-bug presence probabilities to determine which bugs appear in first pass.
 */
export function simulateFirstPass(rng: () => number, taskId: string): ActiveBug[] {
  const catalog = bugCatalogs[taskId];
  if (!catalog) return [];

  return catalog
    .filter((bug) => rng() < bug.presenceProb)
    .map((bug) => ({ ...bug, detected: false, fixed: false }));
}

/**
 * Score code based on detected bug impacts + variant bias + Gaussian noise.
 * Returns a review result with score, issues list, and summary text.
 */
export function simulateReview(
  rng: () => number,
  activeBugs: ActiveBug[],
  variant: VariantBehavior,
  iteration: number
): SimReviewResult {
  // Detect unfixed bugs
  const unfixedBugs = activeBugs.filter((b) => !b.fixed);
  for (const bug of unfixedBugs) {
    bug.detected = rng() < variant.detectionRate;
  }

  // Score starts at 10, deduct for detected unfixed bugs
  const detectedBugs = unfixedBugs.filter((b) => b.detected);
  const totalDeduction = detectedBugs.reduce((sum, b) => sum + b.scoreImpact, 0);

  let score = 10 - totalDeduction;

  // Apply variant bias
  score += variant.scoreBias;

  // Apply iteration-one-specific bias
  if (iteration === 1 && variant.iterationOneBias !== undefined) {
    score += variant.iterationOneBias;
  }

  // Add Gaussian noise
  score += gaussianNoise(rng, variant.scoreNoiseSigma);

  // Clamp to [1, 10]
  score = Math.max(1, Math.min(10, Math.round(score)));

  // Build issues list from detected bugs
  const issues = detectedBugs.map((b) => b.description);

  // Generate contextual summary
  const summary = generateSummary(activeBugs, score);

  return { score, issues, summary };
}

/**
 * Fix bugs probabilistically. Harder bugs are less likely to be fixed.
 * May introduce regressions from the regression pool.
 */
export function simulateFix(
  rng: () => number,
  activeBugs: ActiveBug[],
  variant: VariantBehavior
): SimFixResult {
  let fixedCount = 0;

  // Attempt to fix each detected, unfixed bug
  for (const bug of activeBugs) {
    if (bug.fixed || !bug.detected) continue;

    let fixChance = (1 - bug.fixDifficulty) * variant.fixRateMultiplier;

    // Apply severity-based boosts
    if (variant.severityBoosts?.[bug.severity] !== undefined) {
      fixChance += variant.severityBoosts[bug.severity]!;
    }

    fixChance = Math.max(0, Math.min(1, fixChance));

    if (rng() < fixChance) {
      bug.fixed = true;
      fixedCount++;
    }
  }

  // Possibly introduce regressions
  let regressionsAdded = 0;
  if (fixedCount > 0 && rng() < variant.regressionRate) {
    const regIdx = Math.floor(rng() * REGRESSION_POOL.length);
    const regression = REGRESSION_POOL[regIdx];
    // Only add if not already present (by id)
    if (!activeBugs.some((b) => b.id === regression.id)) {
      activeBugs.push({ ...regression, detected: false, fixed: false });
      regressionsAdded = 1;
    }
  }

  return { activeBugs, fixedCount, regressionsAdded };
}

/**
 * Generate a contextual summary from the current bug state and score.
 */
export function generateSummary(bugs: ActiveBug[], score: number): string {
  const unfixed = bugs.filter((b) => !b.fixed);
  const criticalUnfixed = unfixed.filter((b) => b.severity === "critical");
  const majorUnfixed = unfixed.filter((b) => b.severity === "major");

  if (score >= 9) {
    return "Excellent implementation with minor polish remaining.";
  }
  if (score >= 7) {
    if (majorUnfixed.length > 0) {
      return `Good overall but ${majorUnfixed.length} notable issue(s) remain: ${majorUnfixed[0].description}.`;
    }
    return "Solid implementation with a few rough edges.";
  }
  if (score >= 5) {
    if (criticalUnfixed.length > 0) {
      return `Functional base but ${criticalUnfixed.length} critical bug(s) need attention: ${criticalUnfixed[0].description}.`;
    }
    return `Several issues found across ${unfixed.length} areas. Needs iteration.`;
  }
  // score < 5
  if (criticalUnfixed.length > 0) {
    return `Significant problems: ${criticalUnfixed.length} critical and ${majorUnfixed.length} major issue(s). Core functionality needs rework.`;
  }
  return `Multiple issues found (${unfixed.length} total). Implementation needs substantial improvement.`;
}
