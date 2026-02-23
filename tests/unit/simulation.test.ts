import { describe, it, expect } from "vitest";
import {
  simulateFirstPass,
  simulateReview,
  simulateFix,
  gaussianNoise,
  generateSummary,
  bugCatalogs,
  variantBehaviors,
  type ActiveBug,
} from "../../bench/simulation.js";

// ── Deterministic seeded PRNG (same as run-benchmark.ts) ────────────────────

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Bug catalogs ────────────────────────────────────────────────────────────

describe("bugCatalogs", () => {
  it("has entries for all 10 benchmark tasks", () => {
    const expected = [
      "cron-parser",
      "lru-cache-ttl",
      "typed-event-emitter",
      "weighted-intervals",
      "token-bucket",
      "expression-parser",
      "migration-engine",
      "http-retry-client",
      "myers-diff",
      "state-machine-dsl",
    ];
    for (const taskId of expected) {
      expect(bugCatalogs[taskId]).toBeDefined();
      expect(bugCatalogs[taskId].length).toBeGreaterThanOrEqual(3);
    }
  });

  it("each bug has valid fields", () => {
    for (const [_taskId, bugs] of Object.entries(bugCatalogs)) {
      for (const bug of bugs) {
        expect(bug.id).toBeTruthy();
        expect(bug.description).toBeTruthy();
        expect(["critical", "major", "minor"]).toContain(bug.severity);
        expect(bug.scoreImpact).toBeGreaterThan(0);
        expect(bug.presenceProb).toBeGreaterThanOrEqual(0.5);
        expect(bug.presenceProb).toBeLessThanOrEqual(0.95);
        expect(bug.fixDifficulty).toBeGreaterThanOrEqual(0);
        expect(bug.fixDifficulty).toBeLessThanOrEqual(1);
      }
    }
  });

  it("bug IDs are unique within each task", () => {
    for (const [_taskId, bugs] of Object.entries(bugCatalogs)) {
      const ids = bugs.map((b) => b.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

// ── Variant behaviors ───────────────────────────────────────────────────────

describe("variantBehaviors", () => {
  it("has entries for all 5 variants", () => {
    const expected = [
      "baseline",
      "rubric-reviewer",
      "cot-fixer",
      "strict-first-pass",
      "issue-prioritized-fixer",
    ];
    for (const v of expected) {
      expect(variantBehaviors[v]).toBeDefined();
    }
  });

  it("all rates are in valid ranges", () => {
    for (const [_name, b] of Object.entries(variantBehaviors)) {
      expect(b.detectionRate).toBeGreaterThan(0);
      expect(b.detectionRate).toBeLessThanOrEqual(1);
      expect(b.fixRateMultiplier).toBeGreaterThan(0);
      expect(b.fixRateMultiplier).toBeLessThanOrEqual(1);
      expect(b.regressionRate).toBeGreaterThanOrEqual(0);
      expect(b.regressionRate).toBeLessThanOrEqual(1);
      expect(b.scoreNoiseSigma).toBeGreaterThan(0);
    }
  });

  it("strict-first-pass has iterationOneBias", () => {
    expect(variantBehaviors["strict-first-pass"].iterationOneBias).toBeDefined();
    expect(variantBehaviors["strict-first-pass"].iterationOneBias!).toBeLessThan(0);
  });

  it("issue-prioritized-fixer has severityBoosts", () => {
    const boosts = variantBehaviors["issue-prioritized-fixer"].severityBoosts;
    expect(boosts).toBeDefined();
    expect(boosts!.critical).toBeGreaterThan(0);
    expect(boosts!.minor).toBeLessThan(0);
  });
});

// ── gaussianNoise ───────────────────────────────────────────────────────────

describe("gaussianNoise", () => {
  it("returns 0-centered values on average", () => {
    const rng = mulberry32(123);
    const samples: number[] = [];
    for (let i = 0; i < 10000; i++) {
      samples.push(gaussianNoise(rng, 1.0));
    }
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    expect(Math.abs(mean)).toBeLessThan(0.05); // should be ~0
  });

  it("respects sigma parameter", () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    const smallSigma: number[] = [];
    const largeSigma: number[] = [];
    for (let i = 0; i < 5000; i++) {
      smallSigma.push(gaussianNoise(rng1, 0.5));
      largeSigma.push(gaussianNoise(rng2, 2.0));
    }
    const sdSmall = Math.sqrt(smallSigma.reduce((s, x) => s + x * x, 0) / smallSigma.length);
    const sdLarge = Math.sqrt(largeSigma.reduce((s, x) => s + x * x, 0) / largeSigma.length);
    expect(sdLarge).toBeGreaterThan(sdSmall * 2);
  });

  it("is deterministic with same seed", () => {
    const rng1 = mulberry32(99);
    const rng2 = mulberry32(99);
    for (let i = 0; i < 20; i++) {
      expect(gaussianNoise(rng1, 1.0)).toBe(gaussianNoise(rng2, 1.0));
    }
  });
});

// ── simulateFirstPass ───────────────────────────────────────────────────────

describe("simulateFirstPass", () => {
  it("returns a subset of bugs from the catalog", () => {
    const rng = mulberry32(42);
    const bugs = simulateFirstPass(rng, "cron-parser");
    expect(bugs.length).toBeGreaterThan(0);
    expect(bugs.length).toBeLessThanOrEqual(bugCatalogs["cron-parser"].length);
  });

  it("marks all bugs as not detected and not fixed", () => {
    const rng = mulberry32(42);
    const bugs = simulateFirstPass(rng, "cron-parser");
    for (const bug of bugs) {
      expect(bug.detected).toBe(false);
      expect(bug.fixed).toBe(false);
    }
  });

  it("returns empty array for unknown task", () => {
    const rng = mulberry32(42);
    expect(simulateFirstPass(rng, "nonexistent")).toEqual([]);
  });

  it("is deterministic with same seed", () => {
    const bugs1 = simulateFirstPass(mulberry32(42), "token-bucket");
    const bugs2 = simulateFirstPass(mulberry32(42), "token-bucket");
    expect(bugs1.map((b) => b.id)).toEqual(bugs2.map((b) => b.id));
  });

  it("produces different results with different seeds", () => {
    // Run many seeds and check we get at least 2 different bug counts
    const counts = new Set<number>();
    for (let seed = 0; seed < 50; seed++) {
      const bugs = simulateFirstPass(mulberry32(seed), "http-retry-client");
      counts.add(bugs.length);
    }
    expect(counts.size).toBeGreaterThan(1);
  });
});

// ── simulateReview ──────────────────────────────────────────────────────────

describe("simulateReview", () => {
  function makeActiveBugs(): ActiveBug[] {
    return [
      {
        id: "t-1",
        description: "Critical bug",
        severity: "critical",
        scoreImpact: 2.0,
        category: "correctness",
        presenceProb: 1,
        fixDifficulty: 0.5,
        detected: false,
        fixed: false,
      },
      {
        id: "t-2",
        description: "Major bug",
        severity: "major",
        scoreImpact: 1.0,
        category: "api",
        presenceProb: 1,
        fixDifficulty: 0.3,
        detected: false,
        fixed: false,
      },
      {
        id: "t-3",
        description: "Minor bug",
        severity: "minor",
        scoreImpact: 0.5,
        category: "style",
        presenceProb: 1,
        fixDifficulty: 0.1,
        detected: false,
        fixed: false,
      },
    ];
  }

  it("returns score between 1 and 10", () => {
    for (let seed = 0; seed < 100; seed++) {
      const rng = mulberry32(seed);
      const bugs = makeActiveBugs();
      const result = simulateReview(rng, bugs, variantBehaviors["baseline"], 1);
      expect(result.score).toBeGreaterThanOrEqual(1);
      expect(result.score).toBeLessThanOrEqual(10);
    }
  });

  it("returns integer scores", () => {
    const rng = mulberry32(42);
    const bugs = makeActiveBugs();
    const result = simulateReview(rng, bugs, variantBehaviors["baseline"], 1);
    expect(Number.isInteger(result.score)).toBe(true);
  });

  it("produces higher scores when fewer bugs are present", () => {
    const scoresMany: number[] = [];
    const scoresFew: number[] = [];
    for (let seed = 0; seed < 200; seed++) {
      const rng1 = mulberry32(seed);
      const manyBugs = makeActiveBugs();
      scoresMany.push(simulateReview(rng1, manyBugs, variantBehaviors["baseline"], 1).score);

      const rng2 = mulberry32(seed);
      const fewBugs = [makeActiveBugs()[2]]; // just the minor bug
      scoresFew.push(simulateReview(rng2, fewBugs, variantBehaviors["baseline"], 1).score);
    }
    const avgMany = scoresMany.reduce((a, b) => a + b, 0) / scoresMany.length;
    const avgFew = scoresFew.reduce((a, b) => a + b, 0) / scoresFew.length;
    expect(avgFew).toBeGreaterThan(avgMany);
  });

  it("issues list only contains detected bugs", () => {
    const rng = mulberry32(42);
    const bugs = makeActiveBugs();
    const result = simulateReview(rng, bugs, variantBehaviors["baseline"], 1);
    const detected = bugs.filter((b) => b.detected && !b.fixed);
    expect(result.issues.length).toBe(detected.length);
  });

  it("does not include fixed bugs in issues", () => {
    const rng = mulberry32(42);
    const bugs = makeActiveBugs();
    bugs[0].fixed = true; // mark critical bug as fixed
    const result = simulateReview(rng, bugs, variantBehaviors["baseline"], 1);
    expect(result.issues).not.toContain("Critical bug");
  });

  it("returns a non-empty summary", () => {
    const rng = mulberry32(42);
    const bugs = makeActiveBugs();
    const result = simulateReview(rng, bugs, variantBehaviors["baseline"], 1);
    expect(result.summary.length).toBeGreaterThan(0);
  });

  it("strict-first-pass gives lower scores on iteration 1", () => {
    const baselineScores: number[] = [];
    const strictScores: number[] = [];
    for (let seed = 0; seed < 200; seed++) {
      const bugs1 = makeActiveBugs();
      const bugs2 = makeActiveBugs();
      baselineScores.push(
        simulateReview(mulberry32(seed), bugs1, variantBehaviors["baseline"], 1).score
      );
      strictScores.push(
        simulateReview(mulberry32(seed), bugs2, variantBehaviors["strict-first-pass"], 1).score
      );
    }
    const avgBaseline = baselineScores.reduce((a, b) => a + b, 0) / baselineScores.length;
    const avgStrict = strictScores.reduce((a, b) => a + b, 0) / strictScores.length;
    expect(avgStrict).toBeLessThan(avgBaseline);
  });

  it("rubric-reviewer detects more bugs on average", () => {
    let baselineDetected = 0;
    let rubricDetected = 0;
    const N = 200;
    for (let seed = 0; seed < N; seed++) {
      const bugs1 = makeActiveBugs();
      const bugs2 = makeActiveBugs();
      simulateReview(mulberry32(seed), bugs1, variantBehaviors["baseline"], 1);
      simulateReview(mulberry32(seed), bugs2, variantBehaviors["rubric-reviewer"], 1);
      baselineDetected += bugs1.filter((b) => b.detected).length;
      rubricDetected += bugs2.filter((b) => b.detected).length;
    }
    expect(rubricDetected / N).toBeGreaterThan(baselineDetected / N);
  });
});

// ── simulateFix ─────────────────────────────────────────────────────────────

describe("simulateFix", () => {
  function makeDetectedBugs(): ActiveBug[] {
    return [
      {
        id: "t-1",
        description: "Easy bug",
        severity: "minor",
        scoreImpact: 0.5,
        category: "style",
        presenceProb: 1,
        fixDifficulty: 0.1,
        detected: true,
        fixed: false,
      },
      {
        id: "t-2",
        description: "Hard bug",
        severity: "critical",
        scoreImpact: 2.0,
        category: "correctness",
        presenceProb: 1,
        fixDifficulty: 0.9,
        detected: true,
        fixed: false,
      },
    ];
  }

  it("fixes some detected bugs", () => {
    let totalFixed = 0;
    for (let seed = 0; seed < 100; seed++) {
      const rng = mulberry32(seed);
      const bugs = makeDetectedBugs();
      const result = simulateFix(rng, bugs, variantBehaviors["baseline"]);
      totalFixed += result.fixedCount;
    }
    expect(totalFixed).toBeGreaterThan(0);
    expect(totalFixed).toBeLessThan(200); // not 100% fix rate
  });

  it("easy bugs get fixed more often than hard bugs", () => {
    let easyFixed = 0;
    let hardFixed = 0;
    const N = 500;
    for (let seed = 0; seed < N; seed++) {
      const rng = mulberry32(seed);
      const bugs = makeDetectedBugs();
      simulateFix(rng, bugs, variantBehaviors["baseline"]);
      if (bugs[0].fixed) easyFixed++;
      if (bugs[1].fixed) hardFixed++;
    }
    expect(easyFixed / N).toBeGreaterThan(hardFixed / N);
  });

  it("does not fix undetected bugs", () => {
    const rng = mulberry32(42);
    const bugs: ActiveBug[] = [
      {
        id: "t-1",
        description: "Undetected",
        severity: "minor",
        scoreImpact: 0.5,
        category: "style",
        presenceProb: 1,
        fixDifficulty: 0.1,
        detected: false,
        fixed: false,
      },
    ];
    simulateFix(rng, bugs, variantBehaviors["baseline"]);
    expect(bugs[0].fixed).toBe(false);
  });

  it("does not re-fix already fixed bugs", () => {
    const rng = mulberry32(42);
    const bugs: ActiveBug[] = [
      {
        id: "t-1",
        description: "Already fixed",
        severity: "minor",
        scoreImpact: 0.5,
        category: "style",
        presenceProb: 1,
        fixDifficulty: 0.1,
        detected: true,
        fixed: true,
      },
    ];
    const result = simulateFix(rng, bugs, variantBehaviors["baseline"]);
    expect(result.fixedCount).toBe(0);
  });

  it("cot-fixer fixes more bugs than baseline on average", () => {
    let baselineFixed = 0;
    let cotFixed = 0;
    const N = 500;
    for (let seed = 0; seed < N; seed++) {
      const bugs1 = makeDetectedBugs();
      const bugs2 = makeDetectedBugs();
      baselineFixed += simulateFix(
        mulberry32(seed),
        bugs1,
        variantBehaviors["baseline"]
      ).fixedCount;
      cotFixed += simulateFix(mulberry32(seed), bugs2, variantBehaviors["cot-fixer"]).fixedCount;
    }
    expect(cotFixed / N).toBeGreaterThan(baselineFixed / N);
  });

  it("can introduce regressions", () => {
    let totalRegressions = 0;
    for (let seed = 0; seed < 500; seed++) {
      const rng = mulberry32(seed);
      const bugs = makeDetectedBugs();
      const result = simulateFix(rng, bugs, variantBehaviors["baseline"]);
      totalRegressions += result.regressionsAdded;
    }
    expect(totalRegressions).toBeGreaterThan(0);
  });

  it("regressions have unique IDs (no duplicates)", () => {
    for (let seed = 0; seed < 100; seed++) {
      const rng = mulberry32(seed);
      const bugs = makeDetectedBugs();
      simulateFix(rng, bugs, variantBehaviors["baseline"]);
      const ids = bugs.map((b) => b.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("issue-prioritized-fixer fixes critical bugs better, minor bugs worse", () => {
    let baselineCritical = 0,
      prioritizedCritical = 0;
    let baselineMinor = 0,
      prioritizedMinor = 0;
    const N = 500;
    for (let seed = 0; seed < N; seed++) {
      // Baseline
      const bugs1: ActiveBug[] = [
        {
          id: "c",
          description: "Critical",
          severity: "critical",
          scoreImpact: 2,
          category: "c",
          presenceProb: 1,
          fixDifficulty: 0.5,
          detected: true,
          fixed: false,
        },
        {
          id: "m",
          description: "Minor",
          severity: "minor",
          scoreImpact: 0.5,
          category: "s",
          presenceProb: 1,
          fixDifficulty: 0.5,
          detected: true,
          fixed: false,
        },
      ];
      simulateFix(mulberry32(seed), bugs1, variantBehaviors["baseline"]);
      if (bugs1[0].fixed) baselineCritical++;
      if (bugs1[1].fixed) baselineMinor++;

      // Prioritized
      const bugs2: ActiveBug[] = [
        {
          id: "c",
          description: "Critical",
          severity: "critical",
          scoreImpact: 2,
          category: "c",
          presenceProb: 1,
          fixDifficulty: 0.5,
          detected: true,
          fixed: false,
        },
        {
          id: "m",
          description: "Minor",
          severity: "minor",
          scoreImpact: 0.5,
          category: "s",
          presenceProb: 1,
          fixDifficulty: 0.5,
          detected: true,
          fixed: false,
        },
      ];
      simulateFix(mulberry32(seed), bugs2, variantBehaviors["issue-prioritized-fixer"]);
      if (bugs2[0].fixed) prioritizedCritical++;
      if (bugs2[1].fixed) prioritizedMinor++;
    }
    // Prioritized should be better at critical, worse at minor
    expect(prioritizedCritical / N).toBeGreaterThan(baselineCritical / N);
    expect(prioritizedMinor / N).toBeLessThan(baselineMinor / N);
  });
});

// ── generateSummary ─────────────────────────────────────────────────────────

describe("generateSummary", () => {
  it("returns excellent message for score >= 9", () => {
    const bugs: ActiveBug[] = [];
    const summary = generateSummary(bugs, 9);
    expect(summary).toContain("Excellent");
  });

  it("mentions critical bugs for low scores", () => {
    const bugs: ActiveBug[] = [
      {
        id: "c",
        description: "Memory leak",
        severity: "critical",
        scoreImpact: 2,
        category: "c",
        presenceProb: 1,
        fixDifficulty: 0.5,
        detected: true,
        fixed: false,
      },
    ];
    const summary = generateSummary(bugs, 3);
    expect(summary).toContain("critical");
  });

  it("mentions major issues for mid-range scores", () => {
    const bugs: ActiveBug[] = [
      {
        id: "m",
        description: "Missing validation",
        severity: "major",
        scoreImpact: 1,
        category: "v",
        presenceProb: 1,
        fixDifficulty: 0.3,
        detected: true,
        fixed: false,
      },
    ];
    const summary = generateSummary(bugs, 7);
    expect(summary).toContain("Missing validation");
  });

  it("does not mention fixed bugs", () => {
    const bugs: ActiveBug[] = [
      {
        id: "f",
        description: "Fixed bug",
        severity: "critical",
        scoreImpact: 2,
        category: "c",
        presenceProb: 1,
        fixDifficulty: 0.5,
        detected: true,
        fixed: true,
      },
    ];
    const summary = generateSummary(bugs, 9);
    expect(summary).not.toContain("Fixed bug");
  });
});
