import { describe, it, expect } from "vitest";
import {
  generateReport,
  avg,
  median,
  stdDev,
  formatMs,
  welchTTest,
  tDistCDF,
  lnGamma,
  regularizedIncompleteBeta,
  formatPValue,
  significanceLabel,
  type ResultData,
} from "../../src/report.js";

describe("statistical helpers", () => {
  describe("avg", () => {
    it("returns 0 for empty array", () => {
      expect(avg([])).toBe(0);
    });

    it("computes average", () => {
      expect(avg([2, 4, 6])).toBe(4);
    });

    it("handles single element", () => {
      expect(avg([7])).toBe(7);
    });
  });

  describe("median", () => {
    it("returns 0 for empty array", () => {
      expect(median([])).toBe(0);
    });

    it("returns middle value for odd-length array", () => {
      expect(median([1, 3, 5])).toBe(3);
    });

    it("returns average of two middle values for even-length", () => {
      expect(median([1, 3, 5, 7])).toBe(4);
    });

    it("handles unsorted input", () => {
      expect(median([5, 1, 3])).toBe(3);
    });

    it("handles single element", () => {
      expect(median([42])).toBe(42);
    });
  });

  describe("stdDev", () => {
    it("returns 0 for fewer than 2 elements", () => {
      expect(stdDev([])).toBe(0);
      expect(stdDev([5])).toBe(0);
    });

    it("computes sample standard deviation", () => {
      // [2, 4, 6] → mean=4, variance=4, stddev=2
      expect(stdDev([2, 4, 6])).toBeCloseTo(2, 5);
    });

    it("returns 0 for identical values", () => {
      expect(stdDev([5, 5, 5])).toBe(0);
    });
  });

  describe("formatMs", () => {
    it("formats sub-second as ms", () => {
      expect(formatMs(150)).toBe("150ms");
    });

    it("formats seconds with one decimal", () => {
      expect(formatMs(2500)).toBe("2.5s");
    });

    it("rounds ms to integer", () => {
      expect(formatMs(99.7)).toBe("100ms");
    });
  });
});

describe("generateReport", () => {
  function makeResult(overrides: Partial<ResultData> = {}): ResultData {
    return {
      taskId: "cron-parser",
      variant: "baseline",
      firstScore: 4,
      finalScore: 9,
      delta: 5,
      iterations: 2,
      converged: true,
      elapsedMs: 5000,
      ...overrides,
    };
  }

  it("returns message when no results", () => {
    const report = generateReport([]);
    expect(report).toContain("No benchmark results found");
  });

  it("produces a report header with total runs", () => {
    const report = generateReport([makeResult()]);
    expect(report).toContain("# Benchmark Report");
    expect(report).toContain("Total runs: 1");
  });

  it("includes Results by Task table", () => {
    const report = generateReport([makeResult()]);
    expect(report).toContain("## Results by Task");
    expect(report).toContain("cron-parser");
    expect(report).toContain("baseline");
  });

  it("shows min/med/max distribution for multiple runs", () => {
    const report = generateReport([
      makeResult({ finalScore: 7 }),
      makeResult({ finalScore: 9 }),
      makeResult({ finalScore: 8 }),
    ]);
    // min=7, med=8, max=9
    expect(report).toContain("7.0/8.0/9.0");
  });

  it("includes Variant Summary table", () => {
    const report = generateReport([makeResult()]);
    expect(report).toContain("## Variant Summary");
    expect(report).toContain("baseline");
  });

  it("includes value ratio (Δ/s)", () => {
    const report = generateReport([makeResult({ delta: 5, elapsedMs: 5000 })]);
    // 5 delta / 5 seconds = 1.00 Δ/s
    expect(report).toContain("1.00 Δ/s");
  });

  it("includes convergence percentage", () => {
    const report = generateReport([
      makeResult({ converged: true }),
      makeResult({ converged: false }),
    ]);
    expect(report).toContain("50%");
  });

  it("includes pairwise comparison when multiple variants exist", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 7 }),
      makeResult({ variant: "baseline", finalScore: 8 }),
      makeResult({ variant: "rubric-reviewer", finalScore: 9 }),
      makeResult({ variant: "rubric-reviewer", finalScore: 9 }),
    ]);
    expect(report).toContain("## Pairwise Comparison");
    expect(report).toContain("baseline");
    expect(report).toContain("rubric-reviewer");
    expect(report).toContain("d=");
  });

  it("omits pairwise comparison for single variant", () => {
    const report = generateReport([makeResult()]);
    expect(report).not.toContain("Pairwise Comparison");
  });

  it("includes score progression when history has >1 entry", () => {
    const report = generateReport([
      makeResult({
        history: [
          { iteration: 1, score: 4 },
          { iteration: 2, score: 8 },
        ],
      }),
    ]);
    expect(report).toContain("## Score Progression");
    expect(report).toContain("iter 1");
    expect(report).toContain("iter 2");
  });

  it("omits score progression when all runs have single iteration", () => {
    const report = generateReport([makeResult({ history: [{ iteration: 1, score: 9 }] })]);
    expect(report).not.toContain("Score Progression");
  });

  it("handles mixed tasks and variants", () => {
    const report = generateReport([
      makeResult({ taskId: "cron-parser", variant: "baseline" }),
      makeResult({ taskId: "cron-parser", variant: "cot-fixer" }),
      makeResult({ taskId: "lru-cache-ttl", variant: "baseline" }),
    ]);
    expect(report).toContain("cron-parser");
    expect(report).toContain("lru-cache-ttl");
    expect(report).toContain("cot-fixer");
    expect(report).toContain("Total runs: 3");
  });
});

describe("Loop vs One-Shot report section", () => {
  function makeResult(overrides: Partial<ResultData> = {}): ResultData {
    return {
      taskId: "cron-parser",
      variant: "baseline",
      firstScore: 4,
      finalScore: 9,
      delta: 5,
      iterations: 2,
      converged: true,
      elapsedMs: 5000,
      ...overrides,
    };
  }

  it("includes Loop vs One-Shot section when both types exist", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 9, delta: 5 }),
      makeResult({
        variant: "baseline__oneshot",
        firstScore: 5,
        finalScore: 5,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    expect(report).toContain("## Loop vs One-Shot");
    expect(report).toContain("One-Shot Score");
    expect(report).toContain("Loop Final");
  });

  it("omits Loop vs One-Shot section when no oneshot results", () => {
    const report = generateReport([
      makeResult({ variant: "baseline" }),
      makeResult({ variant: "rubric-reviewer" }),
    ]);
    expect(report).not.toContain("Loop vs One-Shot");
  });

  it("omits Loop vs One-Shot section when no loop results", () => {
    const report = generateReport([
      makeResult({
        variant: "baseline__oneshot",
        finalScore: 5,
        delta: 0,
        iterations: 1,
      }),
    ]);
    expect(report).not.toContain("Loop vs One-Shot");
  });

  it("shows 'Yes' for worth-looping when improvement >= 2", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 9 }),
      makeResult({
        variant: "baseline__oneshot",
        finalScore: 5,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    // improvement = 9 - 5 = 4 → "Yes"
    expect(report).toContain("Yes");
  });

  it("shows 'No' for worth-looping when improvement < 1", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 5 }),
      makeResult({
        variant: "baseline__oneshot",
        finalScore: 5,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    // improvement = 5 - 5 = 0 → "No"
    expect(report).toContain("No");
  });

  it("shows 'Marginal' for worth-looping when improvement is between 1 and 2", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 6.5 }),
      makeResult({
        variant: "baseline__oneshot",
        firstScore: 5,
        finalScore: 5,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    // improvement = 6.5 - 5 = 1.5 → "Marginal"
    expect(report).toContain("Marginal");
  });

  it("includes overall one-shot vs loop averages", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 9 }),
      makeResult({ variant: "cot-fixer", finalScore: 8 }),
      makeResult({
        variant: "baseline__oneshot",
        finalScore: 4,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    expect(report).toContain("**Overall:**");
    expect(report).toContain("One-shot avg");
    expect(report).toContain("Loop avg");
  });

  it("matches tasks between oneshot and loop results", () => {
    const report = generateReport([
      makeResult({ taskId: "cron-parser", variant: "baseline", finalScore: 9 }),
      makeResult({ taskId: "lru-cache-ttl", variant: "baseline", finalScore: 8 }),
      makeResult({
        taskId: "cron-parser",
        variant: "baseline__oneshot",
        finalScore: 5,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
      makeResult({
        taskId: "lru-cache-ttl",
        variant: "baseline__oneshot",
        finalScore: 4,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    expect(report).toContain("## Loop vs One-Shot");
    expect(report).toContain("cron-parser");
    expect(report).toContain("lru-cache-ttl");
  });

  it("correctly identifies best loop variant per task", () => {
    const report = generateReport([
      makeResult({ taskId: "cron-parser", variant: "baseline", finalScore: 7 }),
      makeResult({ taskId: "cron-parser", variant: "cot-fixer", finalScore: 9 }),
      makeResult({
        taskId: "cron-parser",
        variant: "baseline__oneshot",
        finalScore: 4,
        delta: 0,
        iterations: 1,
        converged: false,
      }),
    ]);
    // Best loop is cot-fixer with 9
    expect(report).toContain("cot-fixer");
    expect(report).toContain("9.0");
  });
});

// ── Welch's t-test and statistical functions ────────────────────────────────

describe("lnGamma", () => {
  it("lnGamma(1) = 0  (since Gamma(1) = 1)", () => {
    expect(lnGamma(1)).toBeCloseTo(0, 10);
  });

  it("lnGamma(0.5) = ln(sqrt(pi))", () => {
    // Gamma(0.5) = sqrt(pi)
    expect(lnGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 8);
  });

  it("lnGamma(5) = ln(24)", () => {
    // Gamma(5) = 4! = 24
    expect(lnGamma(5)).toBeCloseTo(Math.log(24), 8);
  });

  it("lnGamma(10) = ln(362880)", () => {
    // Gamma(10) = 9! = 362880
    expect(lnGamma(10)).toBeCloseTo(Math.log(362880), 6);
  });
});

describe("regularizedIncompleteBeta", () => {
  it("I_0(a,b) = 0", () => {
    expect(regularizedIncompleteBeta(0, 2, 3)).toBe(0);
  });

  it("I_1(a,b) = 1", () => {
    expect(regularizedIncompleteBeta(1, 2, 3)).toBe(1);
  });

  it("I_0.5(1,1) = 0.5  (uniform distribution)", () => {
    // Beta(1,1) is uniform, so I_0.5 = 0.5
    expect(regularizedIncompleteBeta(0.5, 1, 1)).toBeCloseTo(0.5, 8);
  });

  it("I_0.5(2,2) = 0.5  (symmetric beta)", () => {
    // For symmetric Beta(a,a), I_0.5 = 0.5
    expect(regularizedIncompleteBeta(0.5, 2, 2)).toBeCloseTo(0.5, 6);
  });

  it("known value: I_0.3(2,5) ≈ 0.5798", () => {
    // Analytically: 30 × ∫₀^0.3 t(1-t)⁴ dt = 30 × 0.0192775 ≈ 0.57833
    expect(regularizedIncompleteBeta(0.3, 2, 5)).toBeCloseTo(0.5798, 2);
  });
});

describe("tDistCDF", () => {
  it("CDF at t=0 is 0.5 for any df", () => {
    expect(tDistCDF(0, 1)).toBeCloseTo(0.5, 8);
    expect(tDistCDF(0, 10)).toBeCloseTo(0.5, 8);
    expect(tDistCDF(0, 100)).toBeCloseTo(0.5, 8);
  });

  it("CDF(-inf) approaches 0", () => {
    expect(tDistCDF(-100, 10)).toBeCloseTo(0, 5);
  });

  it("CDF(+inf) approaches 1", () => {
    expect(tDistCDF(100, 10)).toBeCloseTo(1, 5);
  });

  it("known value: t=2.228, df=10 → p ≈ 0.975", () => {
    // t_{0.025,10} ≈ 2.228 → CDF ≈ 0.975
    expect(tDistCDF(2.228, 10)).toBeCloseTo(0.975, 2);
  });

  it("known value: t=1.96, df=1000 → p ≈ 0.975 (approaches normal)", () => {
    expect(tDistCDF(1.96, 1000)).toBeCloseTo(0.975, 2);
  });

  it("symmetry: CDF(-t) = 1 - CDF(t)", () => {
    const cdfPos = tDistCDF(1.5, 15);
    const cdfNeg = tDistCDF(-1.5, 15);
    expect(cdfPos + cdfNeg).toBeCloseTo(1, 8);
  });
});

describe("welchTTest", () => {
  it("returns null when either group has fewer than 2 elements", () => {
    expect(welchTTest([1], [2, 3, 4])).toBeNull();
    expect(welchTTest([1, 2], [3])).toBeNull();
    expect(welchTTest([], [1, 2])).toBeNull();
  });

  it("returns null when both groups have zero variance", () => {
    expect(welchTTest([5, 5, 5], [5, 5, 5])).toBeNull();
  });

  it("identical groups have t=0 and large p-value", () => {
    const result = welchTTest([1, 2, 3, 4, 5], [1, 2, 3, 4, 5]);
    expect(result).not.toBeNull();
    expect(result!.t).toBeCloseTo(0, 10);
    expect(result!.p).toBeCloseTo(1, 5);
  });

  it("clearly different groups have small p-value", () => {
    // Group A: mean~2, Group B: mean~8
    const a = [1, 2, 2, 3, 2, 1, 3, 2, 2, 1];
    const b = [7, 8, 9, 8, 7, 8, 9, 8, 7, 8];
    const result = welchTTest(a, b);
    expect(result).not.toBeNull();
    expect(result!.p).toBeLessThan(0.001);
  });

  it("overlapping groups have larger p-value", () => {
    const a = [4, 5, 6, 5, 4, 5, 6, 5];
    const b = [5, 6, 7, 6, 5, 6, 7, 6];
    const result = welchTTest(a, b);
    expect(result).not.toBeNull();
    expect(result!.p).toBeGreaterThan(0.001);
    expect(result!.p).toBeLessThan(0.05);
  });

  it("works with unequal group sizes", () => {
    const a = [1, 2, 3];
    const b = [8, 9, 10, 11, 12, 13, 14, 15];
    const result = welchTTest(a, b);
    expect(result).not.toBeNull();
    expect(result!.p).toBeLessThan(0.001);
  });

  it("works with unequal variances", () => {
    // Group A: low variance, Group B: high variance
    const a = [5.0, 5.1, 4.9, 5.0, 5.1, 4.9];
    const b = [1, 10, 2, 9, 3, 8];
    const result = welchTTest(a, b);
    expect(result).not.toBeNull();
    // df should be lower than equal-variance assumption
    expect(result!.df).toBeLessThan(a.length + b.length - 2);
  });

  it("known textbook result: two-sample t-test", () => {
    // Example: A=[3,4,5,6,7], B=[7,8,9,10,11]
    // Mean A=5, Mean B=9, Var A=Var B=2.5
    // t = (5-9)/sqrt(2.5/5 + 2.5/5) = -4/1 = -4
    // df with equal variances = 8
    const a = [3, 4, 5, 6, 7];
    const b = [7, 8, 9, 10, 11];
    const result = welchTTest(a, b);
    expect(result).not.toBeNull();
    expect(result!.t).toBeCloseTo(-4, 5);
    expect(result!.df).toBeCloseTo(8, 5); // equal variances → Welch df = Student df
    expect(result!.p).toBeLessThan(0.01);
  });
});

describe("formatPValue", () => {
  it("formats very small p-values as '<.001'", () => {
    expect(formatPValue(0.0001)).toBe("<.001");
    expect(formatPValue(0.00001)).toBe("<.001");
  });

  it("formats small p-values with 3 decimal places", () => {
    expect(formatPValue(0.005)).toBe("0.005");
  });

  it("formats larger p-values with 2 decimal places", () => {
    expect(formatPValue(0.15)).toBe("0.15");
    expect(formatPValue(0.87)).toBe("0.87");
  });
});

describe("significanceLabel", () => {
  it("returns '***' for p < 0.001", () => {
    expect(significanceLabel(0.0001)).toBe("***");
  });

  it("returns '**' for p < 0.01", () => {
    expect(significanceLabel(0.005)).toBe("**");
  });

  it("returns '*' for p < 0.05", () => {
    expect(significanceLabel(0.03)).toBe("*");
  });

  it("returns 'ns' for p >= 0.05", () => {
    expect(significanceLabel(0.05)).toBe("ns");
    expect(significanceLabel(0.5)).toBe("ns");
  });
});

describe("pairwise comparison with significance", () => {
  function makeResult(overrides: Partial<ResultData> = {}): ResultData {
    return {
      taskId: "cron-parser",
      variant: "baseline",
      firstScore: 4,
      finalScore: 9,
      delta: 5,
      iterations: 2,
      converged: true,
      elapsedMs: 5000,
      ...overrides,
    };
  }

  it("includes p-value and significance columns", () => {
    const report = generateReport([
      makeResult({ variant: "baseline", finalScore: 7 }),
      makeResult({ variant: "baseline", finalScore: 8 }),
      makeResult({ variant: "rubric-reviewer", finalScore: 9 }),
      makeResult({ variant: "rubric-reviewer", finalScore: 9 }),
    ]);
    expect(report).toContain("p-value");
    expect(report).toContain("Sig.");
  });

  it("shows significance markers for clearly different groups", () => {
    // Create enough data points for statistical power
    const results: ResultData[] = [];
    for (let i = 0; i < 10; i++) {
      results.push(makeResult({ variant: "baseline", finalScore: 3 + (i % 2) }));
      results.push(makeResult({ variant: "cot-fixer", finalScore: 9 + (i % 2) }));
    }
    const report = generateReport(results);
    // Should show significance (*** or ** or *)
    expect(report).toMatch(/\*{1,3}/);
  });

  it("shows 'ns' for similar groups", () => {
    const results: ResultData[] = [];
    for (let i = 0; i < 10; i++) {
      results.push(makeResult({ variant: "baseline", finalScore: 7 + (i % 3) }));
      results.push(makeResult({ variant: "cot-fixer", finalScore: 7 + (i % 3) }));
    }
    const report = generateReport(results);
    expect(report).toContain("ns");
  });
});
