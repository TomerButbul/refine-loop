# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2025-02-21

### Added

- **MCP Server** with 8 tools:
  - `refine_start` — Start a code refinement session
  - `refine_submit` — Submit code/review/fix to advance session
  - `refine_status` — Check session status
  - `refine_cancel` — Cancel a running session
  - `refine_metrics` — Operational metrics (session count, phase breakdown, age distribution)
  - `refine_bench` — Start benchmark session from task catalog
  - `refine_oneshot` — One-shot benchmark (no fix loop)
  - `refine_report` — Generate markdown report from benchmark results
- **State machine** with 5 phases: building, reviewing, fixing, complete, cancelled
- **5 prompt variants** for benchmarking: baseline, rubric-reviewer, cot-fixer, strict-first-pass, issue-prioritized-fixer
- **10 benchmark tasks** spanning parsers, data structures, algorithms, and systems code
- **Bug-catalog-driven simulation** for realistic benchmark distributions (45 bugs across 10 tasks, probabilistic first-pass/review/fix)
- **Statistical analysis** in reports: Welch's t-test with p-values, Cohen's d effect sizes, pairwise comparisons
- **Robust review parsing** with string-aware brace matching (handles escaped quotes, nested objects)
- **Input validation** with configurable max lengths for task, context, and code submissions; issue cap at 50
- **Standardized error codes** across all tool handlers (session_not_found, unknown_task, unknown_variant, etc.)
- **Benchmark resume** via `--resume` flag (skips completed task/variant cells)
- **Session persistence** via file-backed JSON store with configurable TTL and automatic cleanup
- **CI** with GitHub Actions on Node 20 and 22
- **269 tests** across 11 test files (unit + integration)
