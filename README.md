# refine-loop

An MCP server that orchestrates **build→review→fix** loops for iterative code refinement. An AI writes code, a strict reviewer scores it, and a fixer addresses issues — repeating until the code meets a quality threshold or max iterations are exhausted.

## How it works

```
[building] ──code──▶ [reviewing] ──score──┐
                                          │
                               score ≥ threshold?
                                ╱            ╲
                             YES              NO
                              │                │
                         [complete]       [fixing] ──fixed──▶ [reviewing]
```

1. **Build** — the LLM writes code for a given task description
2. **Review** — a strict reviewer scores the code (1-10) and lists issues
3. **Fix** — the fixer addresses all issues and resubmits
4. Repeat 2-3 until score >= threshold or max iterations reached

## Installation

```bash
npm install refine-loop
```

Or clone and build from source:

```bash
git clone https://github.com/clawback-labs/refine-loop.git
cd refine-loop
npm install
npm run build
```

## MCP Configuration

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "refine-loop": {
      "command": "npx",
      "args": ["refine-loop"]
    }
  }
}
```

Or if installed from source:

```json
{
  "mcpServers": {
    "refine-loop": {
      "command": "node",
      "args": ["/path/to/refine-loop/build/src/index.js"],
      "env": {
        "REFINE_SESSION_TTL_HOURS": "24"
      }
    }
  }
}
```

## MCP Tools

| Tool | Description |
|------|-------------|
| `refine_start` | Start a refinement session with task, optional context, max iterations (1-10), and score threshold (1-10) |
| `refine_submit` | Submit code, review JSON, or fixed code to advance the session through phases |
| `refine_status` | Check status of one or all active sessions (phase, iteration, score history) |
| `refine_cancel` | Cancel a running session (moves to `cancelled` state, rejects further submissions) |
| `refine_metrics` | Operational metrics: session count, phase breakdown, age distribution |
| `refine_bench` | Start a benchmark session using a task from the built-in catalog with a prompt variant |
| `refine_oneshot` | One-shot benchmark (no fix loop) — write once, review once. For loop vs no-loop comparison |
| `refine_report` | Generate a markdown report from all benchmark result JSONs with distributions and statistics |

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `REFINE_SESSION_TTL_HOURS` | `24` | Hours before inactive sessions are expired and cleaned up |

## Project structure

```
src/
  index.ts              MCP server entry point, 8 tool handlers
  state-machine.ts      Core build→review→fix state machine (5 phases)
  types.ts              Session, Review, Phase types
  prompts.ts            Default builder/reviewer/fixer prompt templates
  prompt-variants.ts    5 benchmarking strategies (baseline, rubric-reviewer, cot-fixer, etc.)
  parse-review.ts       Robust JSON extraction with string-aware brace matching
  session-store.ts      Type-safe session persistence wrapper
  json-store.ts         Generic file-backed JSON key-value store with TTL expiry
  strip-code-fences.ts  Markdown code fence extraction
  report.ts             Benchmark report generation with Welch's t-test statistics

bench/
  tasks.ts              10 benchmark tasks (cron parser, LRU cache, Myers diff, etc.)
  simulation.ts         Bug-catalog-driven probabilistic simulation engine
  code-templates.ts     First-pass and fixed code generation per task
  run-benchmark.ts      Benchmark runner — simulates all task x variant combinations
  generate-report.ts    CLI to generate markdown report from results

tests/
  unit/                 9 test files for individual modules
  integration/          2 test files for tool handler logic and end-to-end benchmarks
```

## Getting started

```bash
npm install
npm run build
npm start          # starts the MCP server on stdio
```

### Running tests

```bash
npm test           # run all tests once (vitest)
npm run test:watch # watch mode
```

### Running benchmarks

```bash
# Single trial (default): 10 tasks x 5 variants = 50 loop + 10 one-shot = 60 results
npm run bench:run

# Multi-trial for statistical distributions:
npm run bench:run -- --trials 5    # 300 loop + 50 one-shot = 350 results

# Resume after a crash (skips completed cells):
npm run bench:run -- --trials 5 --resume

# Generate a markdown report from results
npm run bench:report
```

The `--trials N` flag runs each task x variant combination N times with different (but reproducible) RNG seeds, giving real min/median/max distributions and meaningful Cohen's d effect sizes.

The `--resume` flag scans the results directory and skips any task x variant cell that already has enough result files, allowing crash recovery on long multi-trial runs.

## Prompt variants

The benchmark system tests 5 different review/fix strategies:

| Variant | Strategy |
|---------|----------|
| `baseline` | Standard review/fix with no special instructions |
| `rubric-reviewer` | Explicit scoring rubric (Correctness 0-3, Edge cases 0-2, Security 0-1, etc.) |
| `cot-fixer` | Chain-of-thought fixer — analyzes root cause before each fix |
| `strict-first-pass` | Caps first review at 6/10 to force at least one fix iteration |
| `issue-prioritized-fixer` | Fixer re-orders issues by severity before fixing |

## Benchmark tasks

10 tasks spanning parsers, data structures, algorithms, and systems code:

| Task | Category | Difficulty |
|------|----------|------------|
| cron-parser | Parser | Hard |
| lru-cache-ttl | Data Structure | Hard |
| typed-event-emitter | Types | Hard |
| weighted-intervals | Algorithm | Medium |
| token-bucket | Systems | Hard |
| expression-parser | Parser | Very Hard |
| migration-engine | Multi-concern | Very Hard |
| http-retry-client | Systems | Very Hard |
| myers-diff | Algorithm | Very Hard |
| state-machine-dsl | Types | Very Hard |

## Benchmark simulation

The benchmark uses a **bug-catalog-driven probabilistic simulation** rather than calling an external LLM. Each task has 3-6 defined bugs with:

- **Presence probability** (0.50-0.95) — rolled per trial to determine which bugs are active
- **Severity** (critical, major, minor) — affects score impact and fix priority
- **Fix difficulty** (0.0-1.0) — harder bugs are less likely to be fixed per iteration
- **Score impact** — how much each undetected/unfixed bug penalizes the review score

Each variant has different detection rates, score biases, fix rate multipliers, and regression probabilities, producing meaningfully varied outcomes across trials.

## Benchmark findings

Key observations from simulated benchmarks:

- **Looping helps significantly** — loop variants average ~8.5 final score vs ~4.5 for one-shot across all tasks. The review/fix loop catches edge cases, missing features, and bugs that first-pass code misses.
- **`cot-fixer` and `issue-prioritized-fixer`** tend to produce the highest final scores by focusing fixes on root causes and severity ordering.
- **`strict-first-pass`** forces more iterations (lower initial score) but doesn't consistently improve final outcomes.
- **`rubric-reviewer`** produces more granular first-pass scores, which can help identify specific weaknesses.
- **Convergence rates** range from 60-100% across variants, with most tasks reaching threshold within 2 iterations.

## CI

GitHub Actions runs on every push/PR to main/master, testing on Node 20 and 22:

1. `npm ci` — clean install from lockfile
2. `npm run build` — TypeScript compilation
3. `npm test` — all vitest tests

## License

ISC
