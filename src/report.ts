import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ResultData {
  taskId: string;
  variant: string;
  firstScore: number;
  finalScore: number;
  delta: number;
  iterations: number;
  converged: boolean;
  elapsedMs: number;
  history?: Array<{
    iteration: number;
    score: number | null;
  }>;
}

export function loadResults(resultsDir: string): ResultData[] {
  let files: string[];
  try {
    files = readdirSync(resultsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }

  const results: ResultData[] = [];
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(join(resultsDir, f), "utf-8")) as ResultData;
      if (data.taskId && data.variant) {
        results.push(data);
      }
    } catch {
      // skip malformed files
    }
  }
  return results;
}

export function generateReport(results: ResultData[]): string {
  if (results.length === 0) {
    return "No benchmark results found. Run refine_bench first.";
  }

  const lines: string[] = [];

  // ── Header ──────────────────────────────────────────────────────────────

  lines.push(`# Benchmark Report`, ``, `Total runs: ${results.length}`, ``);

  // ── Per-task × variant detail table ─────────────────────────────────────

  const grouped = groupBy(results, (r) => `${r.taskId}|${r.variant}`);

  lines.push(
    `## Results by Task`,
    ``,
    `| Task | Variant | Runs | First (min/med/max) | Final (min/med/max) | Avg Δ | Conv. | Avg Iters | Avg Time | Value Ratio |`,
    `|------|---------|------|---------------------|---------------------|-------|-------|-----------|----------|-------------|`
  );

  // Sort by task then variant
  const sortedKeys = [...grouped.keys()].sort();
  for (const key of sortedKeys) {
    const runs = grouped.get(key)!;
    const [taskId, variant] = key.split("|");

    const firstScores = runs.map((r) => r.firstScore);
    const finalScores = runs.map((r) => r.finalScore);
    const deltas = runs.map((r) => r.delta);
    const convergence = runs.filter((r) => r.converged).length / runs.length;
    const avgIters = avg(runs.map((r) => r.iterations));
    const avgTime = avg(runs.map((r) => r.elapsedMs));
    const valueRatio = avgTime > 0 ? (avg(deltas) / (avgTime / 1000)).toFixed(2) : "—";

    lines.push(
      `| ${taskId} | ${variant} | ${runs.length} | ${distStr(firstScores)} | ${distStr(finalScores)} | ${signedNum(avg(deltas))} | ${pct(convergence)} | ${avgIters.toFixed(1)} | ${formatMs(avgTime)} | ${valueRatio} Δ/s |`
    );
  }

  // ── Per-iteration score curves ──────────────────────────────────────────

  const runsWithHistory = results.filter((r) => r.history && r.history.length > 1);
  if (runsWithHistory.length > 0) {
    lines.push(``, `## Score Progression (per-iteration averages)`, ``);

    const curveGrouped = groupBy(runsWithHistory, (r) => `${r.taskId}|${r.variant}`);

    for (const [key, runs] of curveGrouped) {
      const [taskId, variant] = key.split("|");
      const maxIter = Math.max(...runs.map((r) => r.history?.length ?? 0));

      const iterScores: number[][] = [];
      for (let i = 0; i < maxIter; i++) {
        iterScores.push([]);
      }
      for (const r of runs) {
        if (!r.history) continue;
        for (let i = 0; i < r.history.length; i++) {
          const score = r.history[i].score;
          if (score !== null) iterScores[i].push(score);
        }
      }

      const curve = iterScores
        .map((scores, i) => {
          if (scores.length === 0) return `  iter ${i + 1}: —`;
          return `  iter ${i + 1}: ${distStr(scores)}`;
        })
        .join("\n");

      lines.push(`**${taskId}** / ${variant}:`, curve, ``);
    }
  }

  // ── Variant summary ─────────────────────────────────────────────────────

  const variantGrouped = groupBy(results, (r) => r.variant);

  lines.push(
    `## Variant Summary`,
    ``,
    `| Variant | Runs | Final (min/med/max) | Convergence | Avg Iters | Avg Time | Avg Value Ratio |`,
    `|---------|------|---------------------|-------------|-----------|----------|-----------------|`
  );

  for (const [variant, runs] of variantGrouped) {
    const finalScores = runs.map((r) => r.finalScore);
    const convergence = runs.filter((r) => r.converged).length / runs.length;
    const avgIters = avg(runs.map((r) => r.iterations));
    const avgTime = avg(runs.map((r) => r.elapsedMs));
    const avgDelta = avg(runs.map((r) => r.delta));
    const valueRatio = avgTime > 0 ? (avgDelta / (avgTime / 1000)).toFixed(2) : "—";

    lines.push(
      `| ${variant} | ${runs.length} | ${distStr(finalScores)} | ${pct(convergence)} | ${avgIters.toFixed(1)} | ${formatMs(avgTime)} | ${valueRatio} Δ/s |`
    );
  }

  // ── Loop vs One-Shot comparison ────────────────────────────────────────

  const oneshotRuns = results.filter((r) => r.variant.endsWith("__oneshot"));
  const loopRuns = results.filter((r) => !r.variant.endsWith("__oneshot"));

  if (oneshotRuns.length > 0 && loopRuns.length > 0) {
    lines.push(
      ``,
      `## Loop vs One-Shot`,
      ``,
      `| Task | One-Shot Score | Loop Final (best variant) | Improvement | Worth Looping? |`,
      `|------|---------------|--------------------------|-------------|----------------|`
    );

    const oneshotByTask = groupBy(oneshotRuns, (r) => r.taskId);
    const loopByTask = groupBy(loopRuns, (r) => r.taskId);

    for (const [taskId, shots] of oneshotByTask) {
      const loops = loopByTask.get(taskId);
      if (!loops) continue;

      const oneshotAvg = avg(shots.map((r) => r.finalScore));
      const bestLoop = Math.max(...loops.map((r) => r.finalScore));
      const bestVariant = loops.find((r) => r.finalScore === bestLoop)?.variant ?? "—";
      const improvement = bestLoop - oneshotAvg;
      const worth = improvement >= 2 ? "Yes" : improvement >= 1 ? "Marginal" : "No";

      lines.push(
        `| ${taskId} | ${oneshotAvg.toFixed(1)} | ${bestLoop.toFixed(1)} (${bestVariant}) | ${signedNum(improvement)} | ${worth} |`
      );
    }

    const oneshotMean = avg(oneshotRuns.map((r) => r.finalScore));
    const loopMean = avg(loopRuns.map((r) => r.finalScore));
    lines.push(
      ``,
      `**Overall:** One-shot avg = ${oneshotMean.toFixed(1)}, Loop avg = ${loopMean.toFixed(1)}, Improvement = ${signedNum(loopMean - oneshotMean)}`
    );
  }

  // ── Statistical comparison ──────────────────────────────────────────────

  const variantNames = [...variantGrouped.keys()];
  if (variantNames.length >= 2) {
    lines.push(``, `## Pairwise Comparison (final scores)`, ``);
    lines.push(
      `| Variant A | Variant B | Mean A | Mean B | Diff | Effect | p-value | Sig. |`,
      `|-----------|-----------|--------|--------|------|--------|---------|------|`
    );

    for (let i = 0; i < variantNames.length; i++) {
      for (let j = i + 1; j < variantNames.length; j++) {
        const a = variantGrouped.get(variantNames[i])!;
        const b = variantGrouped.get(variantNames[j])!;
        const scoresA = a.map((r) => r.finalScore);
        const scoresB = b.map((r) => r.finalScore);
        const meanA = avg(scoresA);
        const meanB = avg(scoresB);
        const diff = meanA - meanB;
        const pooledStd = pooledStdDev(scoresA, scoresB);
        const effect = pooledStd > 0 ? (diff / pooledStd).toFixed(2) : "—";

        const tResult = welchTTest(scoresA, scoresB);
        const pStr = tResult ? formatPValue(tResult.p) : "n/a";
        const sig = tResult ? significanceLabel(tResult.p) : "n/a";

        lines.push(
          `| ${variantNames[i]} | ${variantNames[j]} | ${meanA.toFixed(1)} | ${meanB.toFixed(1)} | ${signedNum(diff)} | d=${effect} | ${pStr} | ${sig} |`
        );
      }
    }
  }

  return lines.join("\n");
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function groupBy<T>(items: T[], keyFn: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  return map;
}

export function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function stdDev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = avg(nums);
  const variance = nums.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (nums.length - 1);
  return Math.sqrt(variance);
}

function pooledStdDev(a: number[], b: number[]): number {
  if (a.length < 2 || b.length < 2) return 0;
  const varA = a.reduce((sum, n) => sum + (n - avg(a)) ** 2, 0) / (a.length - 1);
  const varB = b.reduce((sum, n) => sum + (n - avg(b)) ** 2, 0) / (b.length - 1);
  return Math.sqrt(((a.length - 1) * varA + (b.length - 1) * varB) / (a.length + b.length - 2));
}

function distStr(nums: number[]): string {
  if (nums.length === 0) return "—";
  const mn = Math.min(...nums);
  const md = median(nums);
  const mx = Math.max(...nums);
  if (nums.length === 1) return `${mn.toFixed(1)}`;
  return `${mn.toFixed(1)}/${md.toFixed(1)}/${mx.toFixed(1)}`;
}

function signedNum(n: number): string {
  const s = n.toFixed(1);
  return n >= 0 ? `+${s}` : s;
}

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(0)}%`;
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

// ── Welch's t-test ──────────────────────────────────────────────────────────

export interface WelchResult {
  t: number;
  df: number;
  p: number;
}

/**
 * Perform Welch's t-test (two-tailed) for unequal variances.
 * Returns null if either group has fewer than 2 elements or zero variance in both.
 */
export function welchTTest(a: number[], b: number[]): WelchResult | null {
  if (a.length < 2 || b.length < 2) return null;

  const meanA = avg(a);
  const meanB = avg(b);
  const varA = a.reduce((sum, x) => sum + (x - meanA) ** 2, 0) / (a.length - 1);
  const varB = b.reduce((sum, x) => sum + (x - meanB) ** 2, 0) / (b.length - 1);

  const seA = varA / a.length;
  const seB = varB / b.length;
  const seDiff = seA + seB;

  if (seDiff === 0) return null; // both groups have zero variance

  const t = (meanA - meanB) / Math.sqrt(seDiff);

  // Welch-Satterthwaite degrees of freedom
  const df = seDiff ** 2 / (seA ** 2 / (a.length - 1) + seB ** 2 / (b.length - 1));

  // Two-tailed p-value from t-distribution
  const p = 2 * tDistCDF(-Math.abs(t), df);

  return { t, df, p };
}

/**
 * CDF of Student's t-distribution using the regularized incomplete beta function.
 * P(T <= t) where T ~ t(df)
 */
export function tDistCDF(t: number, df: number): number {
  if (df <= 0) return NaN;
  const x = df / (df + t * t);
  const prob = 0.5 * regularizedIncompleteBeta(x, df / 2, 0.5);
  return t < 0 ? prob : 1 - prob;
}

/**
 * Regularized incomplete beta function I_x(a, b) using continued fraction
 * expansion (DLMF 8.17.22). Accurate to ~10^-10 for typical inputs.
 */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x < 0 || x > 1) return NaN;
  if (x === 0) return 0;
  if (x === 1) return 1;

  // Use symmetry relation for better convergence when x > (a+1)/(a+b+2)
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(1 - x, b, a);
  }

  // ln(Beta(a, b))
  const lnBeta = lnGamma(a) + lnGamma(b) - lnGamma(a + b);

  // Front factor: x^a * (1-x)^b / (a * Beta(a, b))
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lnBeta);

  // Evaluate continued fraction using modified Lentz's method
  // The CF is: 1/(1+ d1/(1+ d2/(1+ ...)))
  // where d_{2m+1} = -(a+m)(a+b+m)x / ((a+2m)(a+2m+1))
  // and   d_{2m}   = m(b-m)x / ((a+2m-1)(a+2m))
  const cf = betaCF(x, a, b);

  return (front * cf) / a;
}

/**
 * Continued fraction for the incomplete beta function.
 * Uses the modified Lentz algorithm.
 */
function betaCF(x: number, a: number, b: number): number {
  const maxIter = 200;
  const eps = 1e-10;
  const tiny = 1e-30;

  let C = 1;
  let D = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(D) < tiny) D = tiny;
  D = 1 / D;
  let f = D;

  for (let m = 1; m <= maxIter; m++) {
    // Even step: d_{2m} = m(b-m)x / ((a+2m-1)(a+2m))
    let numerator = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));

    D = 1 + numerator * D;
    if (Math.abs(D) < tiny) D = tiny;
    C = 1 + numerator / C;
    if (Math.abs(C) < tiny) C = tiny;
    D = 1 / D;
    f *= C * D;

    // Odd step: d_{2m+1} = -(a+m)(a+b+m)x / ((a+2m)(a+2m+1))
    numerator = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));

    D = 1 + numerator * D;
    if (Math.abs(D) < tiny) D = tiny;
    C = 1 + numerator / C;
    if (Math.abs(C) < tiny) C = tiny;
    D = 1 / D;
    const delta = C * D;
    f *= delta;

    if (Math.abs(delta - 1) < eps) break;
  }

  return f;
}

/**
 * Lanczos approximation of ln(Gamma(z)) for z > 0.
 */
export function lnGamma(z: number): number {
  if (z <= 0) return Infinity;

  // Lanczos coefficients (g=7, n=9)
  const g = 7;
  const coef = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];

  if (z < 0.5) {
    // Reflection formula: Gamma(z) * Gamma(1-z) = pi / sin(pi*z)
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  }

  z -= 1;
  let x = coef[0];
  for (let i = 1; i < coef.length; i++) {
    x += coef[i] / (z + i);
  }

  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

// ── Formatting helpers for significance ─────────────────────────────────────

export function formatPValue(p: number): string {
  if (p < 0.001) return "<.001";
  if (p < 0.01) return p.toFixed(3);
  return p.toFixed(2);
}

export function significanceLabel(p: number): string {
  if (p < 0.001) return "***";
  if (p < 0.01) return "**";
  if (p < 0.05) return "*";
  return "ns";
}
