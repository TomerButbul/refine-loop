#!/usr/bin/env python3
"""
Multi-benchmark runner for refine-loop.

Supported benchmarks:
  humaneval      HumanEval+ (164 problems, easy, function completion)
  codecontests   CodeContests (165 problems, hard, competitive programming)
  bigcodebench   BigCodeBench (1140 problems, medium, real-world library tasks)
  webapp         Webapp challenges (7 problems, visual, self-contained HTML apps)

Supported LLM backends:
  claude         Claude Code Max via 'claude -p' (default — free with Max plan)
  gemini         Google Gemini free tier (needs GOOGLE_API_KEY)
  anthropic      Anthropic API (needs ANTHROPIC_API_KEY)
  ollama         Local Ollama (free, needs ollama running)

IMPORTANT: Run this from a regular terminal, NOT inside Claude Code.

Usage:
  python run_benchmarks.py -b codecontests --end 20
  python run_benchmarks.py -b codecontests --end 20 --oneshot
  python run_benchmarks.py -b humaneval codecontests --end 20
  python run_benchmarks.py --evaluate -b codecontests
  python run_benchmarks.py --compare -b codecontests
"""

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
SOLUTIONS_DIR = SCRIPT_DIR / "solutions"

CONFIG = {"max_iterations": 3, "threshold": 8}


# ── LLM Backends ─────────────────────────────────────────────────────────────


class LLMBackend:
    """Abstract LLM backend."""
    def call(self, prompt: str) -> str:
        raise NotImplementedError
    def name(self) -> str:
        raise NotImplementedError


class AnthropicBackend(LLMBackend):
    def __init__(self, model: str = "claude-sonnet-4-20250514"):
        import anthropic
        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            print("[FATAL] ANTHROPIC_API_KEY not set.")
            sys.exit(1)
        self.client = anthropic.Anthropic(api_key=api_key)
        self.model = model

    def call(self, prompt: str) -> str:
        try:
            r = self.client.messages.create(model=self.model, max_tokens=4096,
                                            messages=[{"role": "user", "content": prompt}])
            return r.content[0].text
        except Exception as e:
            print(f"    [ERROR] Anthropic: {e}")
            return ""

    def name(self) -> str:
        return f"anthropic/{self.model}"


class GeminiBackend(LLMBackend):
    def __init__(self, model: str = "gemini-2.0-flash"):
        api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
        if not api_key:
            print("[FATAL] GOOGLE_API_KEY not set. Get free key: https://aistudio.google.com/apikey")
            sys.exit(1)
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        self.model = genai.GenerativeModel(model)
        self.model_name = model
        self._last_call = 0

    def call(self, prompt: str) -> str:
        # Rate limit: 15 RPM for free tier
        elapsed = time.time() - self._last_call
        if elapsed < 4.5:
            time.sleep(4.5 - elapsed)
        try:
            r = self.model.generate_content(prompt)
            self._last_call = time.time()
            return r.text
        except Exception as e:
            print(f"    [ERROR] Gemini: {e}")
            self._last_call = time.time()
            return ""

    def name(self) -> str:
        return f"gemini/{self.model_name}"


class OllamaBackend(LLMBackend):
    def __init__(self, model: str = "qwen2.5-coder:7b"):
        self.model = model
        import urllib.request
        try:
            urllib.request.urlopen("http://localhost:11434/api/tags", timeout=5)
        except Exception:
            print(f"[FATAL] Ollama not running. Start: ollama serve && ollama pull {model}")
            sys.exit(1)

    def call(self, prompt: str) -> str:
        import urllib.request
        try:
            data = json.dumps({"model": self.model, "prompt": prompt, "stream": False,
                               "options": {"num_predict": 4096}}).encode()
            req = urllib.request.Request("http://localhost:11434/api/generate", data=data,
                                        headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=300) as resp:
                return json.loads(resp.read()).get("response", "")
        except Exception as e:
            print(f"    [ERROR] Ollama: {e}")
            return ""

    def name(self) -> str:
        return f"ollama/{self.model}"


class ClaudeCliBackend(LLMBackend):
    """Uses 'claude -p' CLI (works with Claude Code Max plan). Must run outside Claude Code."""

    def __init__(self, model: str | None = None):
        import shutil
        self.cmd = shutil.which("claude")
        if not self.cmd:
            # Check common Windows npm location
            candidate = os.path.expanduser("~/AppData/Roaming/npm/claude.cmd")
            if os.path.isfile(candidate):
                self.cmd = candidate
        if not self.cmd:
            print("[FATAL] 'claude' CLI not found. Install: npm install -g @anthropic-ai/claude-code")
            sys.exit(1)

        # Check we're not inside a Claude Code session
        if os.environ.get("CLAUDECODE"):
            print("[FATAL] Cannot use 'claude' backend inside a Claude Code session.")
            print("  Run this script from a regular terminal instead.")
            sys.exit(1)

        self.model = model  # e.g. "sonnet", "haiku", "opus"

    def call(self, prompt: str) -> str:
        import subprocess
        import threading
        TIMEOUT = 600  # 10 minutes max — claude -p buffers all output, hard problems need time
        try:
            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            prompt_bytes = prompt.encode("utf-8")
            t0 = time.time()

            cmd = [self.cmd, "-p"]
            if self.model:
                cmd += ["--model", self.model]

            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
            )

            # Use threads to read stdout/stderr to avoid pipe buffer deadlock
            stdout_chunks = []
            stderr_chunks = []

            def read_stdout():
                while True:
                    chunk = proc.stdout.read(4096)
                    if not chunk:
                        break
                    stdout_chunks.append(chunk)

            def read_stderr():
                while True:
                    chunk = proc.stderr.read(4096)
                    if not chunk:
                        break
                    stderr_chunks.append(chunk)

            t_out = threading.Thread(target=read_stdout, daemon=True)
            t_err = threading.Thread(target=read_stderr, daemon=True)
            t_out.start()
            t_err.start()

            # Write prompt and close stdin
            proc.stdin.write(prompt_bytes)
            proc.stdin.close()
            print(f"    [sent] {len(prompt_bytes)} bytes to claude -p", flush=True)

            # Poll with progress updates
            while proc.poll() is None:
                time.sleep(2)
                elapsed = time.time() - t0
                got_out = sum(len(c) for c in stdout_chunks)
                got_err = sum(len(c) for c in stderr_chunks)
                if int(elapsed) % 10 < 2:
                    status = f"stdout={got_out}b stderr={got_err}b"
                    print(f"    ... waiting ({elapsed:.0f}s, {status})", flush=True)
                if elapsed > TIMEOUT:
                    proc.kill()
                    proc.wait()
                    err_text = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
                    out_text = b"".join(stdout_chunks).decode("utf-8", errors="replace").strip()
                    print(f"    [TIMEOUT] killed after {TIMEOUT}s")
                    if err_text:
                        print(f"    [STDERR] {err_text[:300]}")
                    if out_text:
                        print(f"    [PARTIAL STDOUT] {out_text[:200]}")
                    return out_text  # Return whatever we got instead of empty

            # Wait for reader threads to finish
            t_out.join(timeout=5)
            t_err.join(timeout=5)

            elapsed = time.time() - t0
            stdout = b"".join(stdout_chunks).decode("utf-8", errors="replace").strip()
            stderr = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()

            if proc.returncode != 0 and stderr:
                print(f"    [WARN] exit {proc.returncode} ({elapsed:.0f}s): {stderr[:200]}")
            else:
                print(f"    [OK] response ({elapsed:.0f}s, {len(stdout)} chars)")

            return stdout
        except Exception as e:
            print(f"    [ERROR] claude: {e}")
            return ""

    def name(self) -> str:
        return f"claude-max ({self.model or 'default'})"


def create_backend(name: str, model: str | None) -> LLMBackend:
    if name == "claude": return ClaudeCliBackend(model)
    if name == "anthropic": return AnthropicBackend(model or "claude-sonnet-4-20250514")
    if name == "gemini": return GeminiBackend(model or "gemini-2.0-flash")
    if name == "ollama": return OllamaBackend(model or "qwen2.5-coder:7b")
    print(f"[FATAL] Unknown backend: {name}. Options: claude, anthropic, gemini, ollama")
    sys.exit(1)


# ── Review parsing ────────────────────────────────────────────────────────────


def parse_review(response: str) -> dict | None:
    if not response:
        return None
    try:
        data = json.loads(response)
        if "score" in data and isinstance(data["score"], (int, float)):
            return data
    except (json.JSONDecodeError, TypeError):
        pass
    match = re.search(r"```(?:json)?\s*\n(.*?)```", response, re.DOTALL)
    if match:
        try:
            data = json.loads(match.group(1))
            if "score" in data:
                return data
        except (json.JSONDecodeError, TypeError):
            pass
    for m in re.finditer(r"\{[^{}]*\"score\"\s*:\s*\d+[^{}]*\}", response):
        try:
            data = json.loads(m.group())
            if "score" in data:
                return data
        except (json.JSONDecodeError, TypeError):
            continue
    return None


# ── Core runner ───────────────────────────────────────────────────────────────


def run_oneshot(benchmark, problem: dict, llm: LLMBackend) -> dict:
    """Run a single problem without refinement."""
    t0 = time.time()
    prompt = benchmark.format_build_prompt(problem)

    print(f"  Generating code (oneshot)...")
    response = llm.call(prompt)
    code = benchmark.extract_solution(response, problem)
    elapsed = time.time() - t0

    # Evaluate
    passed, detail = benchmark.evaluate_solution(problem, code)
    status = "PASS" if passed else "FAIL"
    print(f"  {status} in {elapsed:.1f}s — {detail[:60]}")

    return {
        "task_id": problem.get("task_id", problem.get("id", problem.get("name", "?"))),
        "mode": "oneshot",
        "passed": passed,
        "detail": detail,
        "code": code,
        "elapsed_s": round(elapsed, 1),
    }


def _build_eval_aware_fix_prompt(benchmark, problem: dict, code: str, score: int,
                                  issues: list[str]) -> str:
    """Build a targeted fix prompt using structured evaluation results."""
    from webapp_challenges import get_checks, HtmlAnalyzer

    checks = get_checks(problem.get("id", ""))
    if not checks:
        return benchmark.format_fix_prompt(problem, code, score, issues)

    analyzer = HtmlAnalyzer(code)
    passing = []
    failing = []

    for check in checks:
        try:
            result = check["fn"](analyzer)
        except Exception:
            result = False

        entry = {"name": check["id"], "weight": check["w"], "desc": check["desc"]}
        if result:
            passing.append(entry)
        else:
            failing.append(entry)

    total_weight = sum(c["w"] for c in checks)
    passed_weight = sum(e["weight"] for e in passing)

    lines = [
        f"You are a FRONTEND CODE FIXER. The webapp below scored {score}/10.",
        f"Evaluation: {passed_weight}/{total_weight} weighted checks passing.",
        "",
    ]

    if passing:
        lines.append("── DO NOT BREAK (passing checks) ──")
        for e in passing:
            lines.append(f"  ✓ [w={e['weight']}] {e['name']} — {e['desc']}")
        lines.append("")

    if failing:
        lines.append("── MUST FIX (failing checks) ──")
        for e in failing:
            lines.append(f"  ✗ [w={e['weight']}] {e['name']} — {e['desc']}")
        lines.append("")

    if issues:
        lines.append("── Reviewer Issues ──")
        lines.extend(f"  - {issue}" for issue in issues)
        lines.append("")

    lines.extend([
        f"APPLICATION: {problem.get('name', '')}",
        "",
        f"REQUIREMENTS:\n{problem.get('description', '')}",
        "",
        "Fix the failing checks while preserving all passing behavior.",
        "Output the COMPLETE self-contained HTML file in a ```html code fence. No explanations.",
        "",
        f"Code to fix:\n{code}",
    ])

    return "\n".join(lines)


def run_refine(benchmark, problem: dict, llm: LLMBackend, eval_aware: bool = False) -> dict:
    """Run a single problem with iterative refinement."""
    t0 = time.time()
    max_iter = CONFIG["max_iterations"]
    thresh = CONFIG["threshold"]

    # BUILD
    print(f"  [iter 1] Generating code...")
    response = llm.call(benchmark.format_build_prompt(problem))
    code = benchmark.extract_solution(response, problem)
    print(f"  [iter 1] Got {len(code)} chars")

    history = []

    for iteration in range(1, max_iter + 1):
        # REVIEW
        print(f"  [iter {iteration}] Reviewing...")
        review_prompt = benchmark.format_review_prompt(problem, code)
        review_response = llm.call(review_prompt)
        review = parse_review(review_response)

        if review is None:
            print(f"  [iter {iteration}] Review parse failed, assuming score=5")
            review = {"score": 5, "issues": ["review parse error"], "summary": "parse error"}

        score = max(1, min(10, int(review.get("score", 5))))
        issues = review.get("issues", [])
        summary = review.get("summary", "")

        history.append({"iteration": iteration, "score": score, "issues": issues,
                        "summary": summary, "code_length": len(code)})

        print(f"  [iter {iteration}] Score: {score}/10 — {summary[:60]}")

        if score >= thresh:
            print(f"  PASS threshold at iteration {iteration}")
            break

        if iteration >= max_iter:
            print(f"  MAX ITERATIONS reached")
            break

        # FIX — use eval-aware prompt if enabled and benchmark supports it
        print(f"  [iter {iteration}] Fixing {len(issues)} issues...")
        if eval_aware and hasattr(benchmark, 'evaluate_solution'):
            fix_prompt = _build_eval_aware_fix_prompt(benchmark, problem, code, score, issues)
            print(f"  [iter {iteration}] Using eval-aware fix prompt")
        else:
            fix_prompt = benchmark.format_fix_prompt(problem, code, score, issues)
        fix_response = llm.call(fix_prompt)
        code = benchmark.extract_solution(fix_response, problem)
        print(f"  [iter {iteration}] Got {len(code)} chars fixed code")

    elapsed = time.time() - t0

    # Evaluate
    passed, detail = benchmark.evaluate_solution(problem, code)
    status = "PASS" if passed else "FAIL"
    print(f"  {status} — {detail[:60]}")

    return {
        "task_id": problem.get("task_id", problem.get("id", problem.get("name", "?"))),
        "mode": "refine",
        "passed": passed,
        "detail": detail,
        "code": code,
        "iterations": len(history),
        "final_score": history[-1]["score"] if history else 0,
        "history": history,
        "elapsed_s": round(elapsed, 1),
        "eval_aware": eval_aware,
    }


# ── Save / report ────────────────────────────────────────────────────────────


def save_results(results: list[dict], bench_name: str, mode: str):
    out_dir = SOLUTIONS_DIR / bench_name
    out_dir.mkdir(parents=True, exist_ok=True)

    detail_file = out_dir / f"details_{mode}.json"
    detail_file.write_text(json.dumps(results, indent=2))

    passed = sum(1 for r in results if r.get("passed"))
    total = len(results)
    rate = (passed / total * 100) if total > 0 else 0
    print(f"\nSaved {total} results to {detail_file}")
    print(f"Pass rate: {passed}/{total} ({rate:.1f}%)")
    return detail_file


def print_summary(results: list[dict], bench_name: str, mode: str, backend_name: str):
    passed = sum(1 for r in results if r.get("passed"))
    total = len(results)
    rate = (passed / total * 100) if total > 0 else 0
    total_time = sum(r.get("elapsed_s", 0) for r in results)

    print(f"\n{'='*55}")
    print(f"RESULTS: {bench_name} ({mode})")
    print(f"{'='*55}")
    print(f"Backend:   {backend_name}")
    print(f"Problems:  {total}")
    print(f"Passed:    {passed}/{total} ({rate:.1f}%)")
    print(f"Time:      {total_time:.0f}s ({total_time/60:.1f}m)")
    if total > 0:
        print(f"Avg time:  {total_time/total:.1f}s per problem")
    if mode == "refine" and results:
        multi = sum(1 for r in results if r.get("iterations", 1) > 1)
        scores = [r.get("final_score", 0) for r in results if r.get("final_score")]
        if scores:
            print(f"Avg score: {sum(scores)/len(scores):.1f}/10")
        print(f"Multi-iter: {multi}/{total}")
    print()


def run_comparison(bench_name: str):
    out_dir = SOLUTIONS_DIR / bench_name
    oneshot_file = out_dir / "details_oneshot.json"
    refine_file = out_dir / "details_refine.json"

    if not oneshot_file.exists() or not refine_file.exists():
        print(f"Need both oneshot and refine results in {out_dir}")
        if not oneshot_file.exists(): print(f"  MISSING: {oneshot_file}")
        if not refine_file.exists(): print(f"  MISSING: {refine_file}")
        return

    oneshot = json.loads(oneshot_file.read_text())
    refine = json.loads(refine_file.read_text())

    o_pass = sum(1 for r in oneshot if r.get("passed"))
    r_pass = sum(1 for r in refine if r.get("passed"))
    o_total = len(oneshot)
    r_total = len(refine)
    o_rate = (o_pass / o_total * 100) if o_total > 0 else 0
    r_rate = (r_pass / r_total * 100) if r_total > 0 else 0

    print(f"\n{'='*55}")
    print(f"COMPARISON: {bench_name}")
    print(f"{'='*55}")
    print(f"  Oneshot:  {o_pass}/{o_total} ({o_rate:.1f}%)")
    print(f"  Refine:   {r_pass}/{r_total} ({r_rate:.1f}%)")
    delta = r_rate - o_rate
    print(f"  Delta:    {'+' if delta >= 0 else ''}{delta:.1f}%")
    if delta > 0:
        print(f"\n  Refinement improved pass rate by {delta:.1f} percentage points")

    # Show problems that flipped
    o_map = {r["task_id"]: r["passed"] for r in oneshot}
    r_map = {r["task_id"]: r["passed"] for r in refine}
    common = set(o_map.keys()) & set(r_map.keys())

    fixed = [tid for tid in common if not o_map[tid] and r_map[tid]]
    broken = [tid for tid in common if o_map[tid] and not r_map[tid]]

    if fixed:
        print(f"\n  Fixed by refinement ({len(fixed)}):")
        for tid in sorted(fixed)[:10]:
            print(f"    + {tid}")
        if len(fixed) > 10:
            print(f"    ... and {len(fixed) - 10} more")

    if broken:
        print(f"\n  Broken by refinement ({len(broken)}):")
        for tid in sorted(broken)[:10]:
            print(f"    - {tid}")
    print()


# ── Main ──────────────────────────────────────────────────────────────────────


def main():
    parser = argparse.ArgumentParser(
        description="Multi-benchmark runner for refine-loop",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Benchmarks:
  humaneval      164 function-completion problems (easy, baseline)
  codecontests   165 competitive programming problems (hard, best for refinement)
  bigcodebench   1140 real-world library tasks (medium-hard)
  webapp         7 webapp challenges with automated HTML/CSS/JS evaluation

Backends:
  claude         Claude Code Max plan via 'claude -p' (default, free with Max plan)
  gemini         Google Gemini free tier (needs GOOGLE_API_KEY)
  ollama         Local Ollama (free, needs ollama running)
  anthropic      Anthropic API (needs ANTHROPIC_API_KEY)

Examples:
  # Run from a REGULAR TERMINAL (not inside Claude Code):

  # Run CodeContests with refinement (the money benchmark)
  python run_benchmarks.py -b codecontests --end 20

  # Run baseline (no refinement) for comparison
  python run_benchmarks.py -b codecontests --end 20 --oneshot

  # Compare results
  python run_benchmarks.py -b codecontests --compare

  # Run multiple benchmarks
  python run_benchmarks.py -b humaneval codecontests --end 20

  # Use a different backend
  python run_benchmarks.py -b codecontests --backend gemini --end 20
""",
    )
    parser.add_argument("-b", "--benchmark", nargs="+", default=["codecontests"],
                        choices=["humaneval", "codecontests", "bigcodebench", "webapp"],
                        help="Benchmark(s) to run (default: codecontests)")
    parser.add_argument("--backend", default="claude", choices=["claude", "anthropic", "gemini", "ollama"])
    parser.add_argument("--model", type=str, default=None, help="Override model name")
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--end", type=int, default=None, help="End index (default: all)")
    parser.add_argument("--oneshot", action="store_true", help="No refinement (baseline)")
    parser.add_argument("--resume", action="store_true", help="Skip already-solved problems")
    parser.add_argument("--retry-failed", action="store_true", help="Resume but re-run failed/timed-out problems")
    parser.add_argument("--evaluate", action="store_true", help="Re-evaluate saved solutions")
    parser.add_argument("--compare", action="store_true", help="Compare oneshot vs refine")
    parser.add_argument("--max-iterations", type=int, default=3)
    parser.add_argument("--threshold", type=int, default=8)
    parser.add_argument("--eval-aware", action="store_true",
                        help="Use eval-aware fix prompts (feeds passing/failing checks to fixer)")
    args = parser.parse_args()

    # Compare mode
    if args.compare:
        for b in args.benchmark:
            run_comparison(b)
        return

    # Evaluate mode (re-run evaluation on saved code)
    if args.evaluate:
        from benchmarks import get_benchmark
        for bench_name in args.benchmark:
            benchmark = get_benchmark(bench_name)
            mode = "oneshot" if args.oneshot else "refine"
            detail_file = SOLUTIONS_DIR / bench_name / f"details_{mode}.json"
            if not detail_file.exists():
                print(f"No saved results for {bench_name}/{mode}")
                continue
            results = json.loads(detail_file.read_text())
            problems = benchmark.load_problems()
            print(f"\nRe-evaluating {len(results)} solutions for {bench_name}...")
            for r in results:
                pid = r["task_id"]
                if pid in problems:
                    passed, detail = benchmark.evaluate_solution(problems[pid], r["code"])
                    r["passed"] = passed
                    r["detail"] = detail
            save_results(results, bench_name, mode)
            print_summary(results, bench_name, mode, "re-evaluation")
        return

    # Import benchmarks
    from benchmarks import get_benchmark

    # Initialize LLM
    llm = create_backend(args.backend, args.model)

    CONFIG["max_iterations"] = args.max_iterations
    CONFIG["threshold"] = args.threshold
    mode = "oneshot" if args.oneshot else "refine"

    for bench_name in args.benchmark:
        benchmark = get_benchmark(bench_name)
        end = args.end or (20 if bench_name == "codecontests" else
                          7 if bench_name == "webapp" else None)

        print(f"\n{'='*55}")
        print(f"Benchmark: {bench_name} | Mode: {mode} | Backend: {llm.name()}")
        print(f"{'='*55}")

        problems = benchmark.load_problems(args.start, end)
        print(f"Loaded {len(problems)} problems\n")

        # Resume support
        existing = set()
        results = []
        if args.resume or args.retry_failed:
            detail_file = SOLUTIONS_DIR / bench_name / f"details_{mode}.json"
            if detail_file.exists():
                results = json.loads(detail_file.read_text())
                if args.retry_failed:
                    # Keep only passed results, retry failed ones
                    passed = [r for r in results if r.get("passed")]
                    retrying = len(results) - len(passed)
                    results = passed
                    existing = {r["task_id"] for r in results}
                    print(f"Resume: keeping {len(passed)} passed, retrying {retrying} failed\n")
                else:
                    existing = {r["task_id"] for r in results}
                    print(f"Resume: found {len(existing)} existing results\n")

        failed_ids = []

        for i, (pid, problem) in enumerate(problems.items()):
            task_id = problem.get("task_id", problem.get("id", problem.get("name", pid)))
            if task_id in existing:
                print(f"[{i+1}/{len(problems)}] {task_id} - skipped")
                continue

            print(f"[{i+1}/{len(problems)}] {task_id}")

            try:
                if mode == "oneshot":
                    result = run_oneshot(benchmark, problem, llm)
                else:
                    result = run_refine(benchmark, problem, llm, eval_aware=args.eval_aware)

                results.append(result)
                # Save after each (crash recovery)
                save_results(results, bench_name, mode)
                print()

            except KeyboardInterrupt:
                print("\n\nInterrupted! Saving progress...")
                save_results(results, bench_name, mode)
                sys.exit(0)
            except Exception as e:
                print(f"  [ERROR] {e}")
                failed_ids.append(task_id)
                print()

        print_summary(results, bench_name, mode, llm.name())
        if failed_ids:
            print(f"Failed: {', '.join(failed_ids[:10])}")

        # Save HTML files for webapp benchmark (side-by-side browser comparison)
        if bench_name == "webapp":
            html_dir = SOLUTIONS_DIR / bench_name / "html"
            html_dir.mkdir(parents=True, exist_ok=True)
            for r in results:
                if r.get("code") and len(r["code"]) > 50:
                    fname = f"{r['task_id']}_{mode}.html"
                    (html_dir / fname).write_text(r["code"], encoding="utf-8")
            print(f"HTML files saved to {html_dir}")
            print("Open oneshot vs refine HTML files in browser to compare visually.")


if __name__ == "__main__":
    main()
