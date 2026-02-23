#!/usr/bin/env python3
"""
EvalPlus benchmark runner for refine-loop.

Runs HumanEval+ problems through iterative refinement using an LLM backend.

Supported backends:
  --backend anthropic    Uses Anthropic API (needs ANTHROPIC_API_KEY)
  --backend gemini       Uses Google Gemini free tier (needs GOOGLE_API_KEY)
  --backend ollama       Uses local Ollama (needs ollama running)

Usage:
  python run_evalplus.py --backend gemini                        # Run all 164, refine mode, Gemini free tier
  python run_evalplus.py --backend gemini --start 0 --end 10     # Run problems 0-9
  python run_evalplus.py --backend gemini --oneshot               # No refinement (baseline)
  python run_evalplus.py --resume                                 # Skip already-solved problems
  python run_evalplus.py --evaluate                               # Evaluate saved solutions
  python run_evalplus.py --compare                                # Compare oneshot vs refine
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
from abc import ABC, abstractmethod
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
PROBLEMS_FILE = SCRIPT_DIR / "humaneval_plus.json"
SOLUTIONS_DIR = SCRIPT_DIR / "solutions"

CONFIG = {"max_iterations": 3, "threshold": 8}


# ── LLM Backends ─────────────────────────────────────────────────────────────


class LLMBackend(ABC):
    """Abstract base class for LLM backends."""

    @abstractmethod
    def call(self, prompt: str) -> str:
        """Send a prompt and return the response text."""
        ...

    @abstractmethod
    def name(self) -> str:
        ...


class AnthropicBackend(LLMBackend):
    """Uses Anthropic API directly (requires ANTHROPIC_API_KEY)."""

    def __init__(self, model: str = "claude-sonnet-4-20250514"):
        try:
            import anthropic
        except ImportError:
            print("[FATAL] anthropic package not installed. Run: pip install anthropic")
            sys.exit(1)

        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            print("[FATAL] ANTHROPIC_API_KEY not set. Export it or use a different backend.")
            print("  export ANTHROPIC_API_KEY=sk-ant-...")
            sys.exit(1)

        self.client = anthropic.Anthropic(api_key=api_key)
        self.model = model

    def call(self, prompt: str) -> str:
        try:
            response = self.client.messages.create(
                model=self.model,
                max_tokens=2048,
                messages=[{"role": "user", "content": prompt}],
            )
            return response.content[0].text
        except Exception as e:
            print(f"    [ERROR] Anthropic API: {e}")
            return ""

    def name(self) -> str:
        return f"anthropic/{self.model}"


class GeminiBackend(LLMBackend):
    """Uses Google Gemini API (free tier: 15 RPM, 1M tokens/day)."""

    def __init__(self, model: str = "gemini-2.0-flash"):
        api_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
        if not api_key:
            print("[FATAL] GOOGLE_API_KEY not set. Get a free key at https://aistudio.google.com/apikey")
            print("  export GOOGLE_API_KEY=AI...")
            sys.exit(1)

        try:
            import google.generativeai as genai
            genai.configure(api_key=api_key)
            self.model = genai.GenerativeModel(model)
            self.model_name = model
        except ImportError:
            print("[FATAL] google-generativeai not installed. Run: pip install google-generativeai")
            sys.exit(1)

        self._last_call = 0
        self._min_interval = 4.5  # respect 15 RPM free tier

    def call(self, prompt: str) -> str:
        # Rate limiting for free tier
        elapsed = time.time() - self._last_call
        if elapsed < self._min_interval:
            wait = self._min_interval - elapsed
            time.sleep(wait)

        try:
            response = self.model.generate_content(prompt)
            self._last_call = time.time()
            return response.text
        except Exception as e:
            print(f"    [ERROR] Gemini API: {e}")
            self._last_call = time.time()
            return ""

    def name(self) -> str:
        return f"gemini/{self.model_name}"


class OllamaBackend(LLMBackend):
    """Uses local Ollama for completely free inference."""

    def __init__(self, model: str = "qwen2.5-coder:7b"):
        self.model = model
        # Check if ollama is running
        try:
            import urllib.request
            urllib.request.urlopen("http://localhost:11434/api/tags", timeout=5)
        except Exception:
            print("[FATAL] Ollama not running. Start it with: ollama serve")
            print(f"  Then pull a model: ollama pull {model}")
            sys.exit(1)

    def call(self, prompt: str) -> str:
        try:
            import urllib.request
            data = json.dumps({
                "model": self.model,
                "prompt": prompt,
                "stream": False,
                "options": {"num_predict": 2048},
            }).encode()

            req = urllib.request.Request(
                "http://localhost:11434/api/generate",
                data=data,
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=300) as resp:
                result = json.loads(resp.read())
                return result.get("response", "")
        except Exception as e:
            print(f"    [ERROR] Ollama: {e}")
            return ""

    def name(self) -> str:
        return f"ollama/{self.model}"


def create_backend(backend_name: str, model: str | None) -> LLMBackend:
    """Factory function to create the appropriate LLM backend."""
    if backend_name == "anthropic":
        return AnthropicBackend(model or "claude-sonnet-4-20250514")
    elif backend_name == "gemini":
        return GeminiBackend(model or "gemini-2.0-flash")
    elif backend_name == "ollama":
        return OllamaBackend(model or "qwen2.5-coder:7b")
    else:
        print(f"[FATAL] Unknown backend: {backend_name}")
        print("Available: anthropic, gemini, ollama")
        sys.exit(1)


# Global backend (set in main)
llm: LLMBackend | None = None


def call_llm(prompt: str) -> str:
    """Call the configured LLM backend."""
    assert llm is not None, "LLM backend not initialized"
    return llm.call(prompt)


# ── Code extraction ───────────────────────────────────────────────────────────


def extract_code(response: str, entry_point: str) -> str:
    """Extract Python code from LLM response, stripping markdown fences."""
    if not response:
        return ""

    # Try to extract from code fences
    fence_pattern = re.compile(r"```(?:python|py)?\s*\n(.*?)```", re.DOTALL)
    match = fence_pattern.search(response)
    if match:
        return match.group(1).strip()

    # No fences — try to find the function definition
    lines = response.split("\n")
    for i, line in enumerate(lines):
        if f"def {entry_point}" in line:
            return "\n".join(lines[i:]).strip()

    # Last resort: return everything
    return response.strip()


def extract_completion(full_code: str, prompt: str, entry_point: str) -> str:
    """
    Extract just the completion (function body) from full code.
    EvalPlus expects: prompt + completion = working code.
    """
    # Find the function body in full_code
    lines = full_code.split("\n")
    found_def = False
    body_start = 0

    for i, line in enumerate(lines):
        if f"def {entry_point}" in line:
            found_def = True
            continue
        if found_def:
            stripped = line.strip()
            if stripped.startswith('"""') or stripped.startswith("'''"):
                if stripped.count('"""') >= 2 or stripped.count("'''") >= 2:
                    continue  # one-line docstring
                # Multi-line docstring: skip until closing
                for j in range(i + 1, len(lines)):
                    if '"""' in lines[j] or "'''" in lines[j]:
                        body_start = j + 1
                        break
                break
            else:
                body_start = i
                break

    if 0 < body_start < len(lines):
        return "\n".join(lines[body_start:])

    # Fallback: extract body after def line, skipping docstring
    body_lines = []
    in_body = False
    for line in lines:
        if in_body:
            body_lines.append(line)
        elif f"def {entry_point}" in line:
            in_body = True

    if body_lines:
        result = []
        skip_docstring = False
        for line in body_lines:
            stripped = line.strip()
            if not skip_docstring and (stripped.startswith('"""') or stripped.startswith("'''")):
                if stripped.count('"""') >= 2 or stripped.count("'''") >= 2:
                    continue
                skip_docstring = True
                continue
            if skip_docstring:
                if '"""' in stripped or "'''" in stripped:
                    skip_docstring = False
                continue
            result.append(line)
        return "\n".join(result)

    return full_code


# ── Review parsing ────────────────────────────────────────────────────────────


def parse_review(response: str) -> dict | None:
    """Parse review JSON from LLM response."""
    if not response:
        return None

    # Try direct JSON parse
    try:
        data = json.loads(response)
        if "score" in data and isinstance(data["score"], (int, float)):
            return data
    except (json.JSONDecodeError, TypeError):
        pass

    # Try markdown fence
    fence_match = re.search(r"```(?:json)?\s*\n(.*?)```", response, re.DOTALL)
    if fence_match:
        try:
            data = json.loads(fence_match.group(1))
            if "score" in data and isinstance(data["score"], (int, float)):
                return data
        except (json.JSONDecodeError, TypeError):
            pass

    # Try regex extraction
    for match in re.finditer(r"\{[^{}]*\"score\"\s*:\s*\d+[^{}]*\}", response):
        try:
            data = json.loads(match.group())
            if "score" in data and isinstance(data["score"], (int, float)):
                return data
        except (json.JSONDecodeError, TypeError):
            continue

    return None


# ── Problem runners ───────────────────────────────────────────────────────────


def run_oneshot(task_id: str, problem: dict) -> dict:
    """Run a single problem without refinement (baseline)."""
    prompt = problem["prompt"]
    entry_point = problem["entry_point"]

    build_prompt = (
        "You are a SENIOR PYTHON DEVELOPER. Write clean, correct Python code.\n"
        "Output ONLY the complete function implementation in a ```python code fence.\n"
        "Include the function signature. Do NOT include test code or explanations.\n\n"
        f"Complete this function:\n\n{prompt}"
    )

    print(f"  Generating code (oneshot)...")
    t0 = time.time()
    response = call_llm(build_prompt)
    elapsed = time.time() - t0
    code = extract_code(response, entry_point)
    completion = extract_completion(code, prompt, entry_point)

    print(f"  Done in {elapsed:.1f}s ({len(code)} chars)")

    return {
        "task_id": task_id,
        "mode": "oneshot",
        "completion": completion,
        "full_code": code,
        "iterations": 1,
        "elapsed_s": round(elapsed, 1),
    }


def run_refine(task_id: str, problem: dict) -> dict:
    """Run a single problem with iterative refinement."""
    prompt = problem["prompt"]
    entry_point = problem["entry_point"]
    t0 = time.time()

    # BUILD phase
    build_prompt = (
        "You are a SENIOR PYTHON DEVELOPER. Write clean, correct Python code.\n"
        "Output ONLY the complete function implementation in a ```python code fence.\n"
        "Include the function signature. Do NOT include test code or explanations.\n\n"
        f"Complete this function:\n\n{prompt}"
    )

    print(f"  [iter 1] Generating code...")
    response = call_llm(build_prompt)
    code = extract_code(response, entry_point)
    print(f"  [iter 1] Got {len(code)} chars of code")

    history = []
    max_iter = CONFIG["max_iterations"]
    thresh = CONFIG["threshold"]

    for iteration in range(1, max_iter + 1):
        # REVIEW phase
        review_prompt = (
            "You are a STRICT CODE REVIEWER for Python.\n"
            "Review the following function implementation against its specification.\n"
            "Check for: correctness against ALL docstring examples and edge cases,\n"
            "off-by-one errors, type handling, empty input handling.\n"
            "Be harsh — 8+ means it handles ALL edge cases correctly.\n\n"
            "Respond with ONLY this JSON (no markdown fences, no extra text):\n"
            '{"score": N, "issues": ["issue1", "issue2"], "summary": "brief assessment"}\n\n'
            f"Function specification:\n{prompt}\n\n"
            f"Implementation to review:\n{code}"
        )

        print(f"  [iter {iteration}] Reviewing...")
        review_response = call_llm(review_prompt)
        review = parse_review(review_response)

        if review is None:
            print(f"  [iter {iteration}] Failed to parse review, assuming score=5")
            review = {"score": 5, "issues": ["review parse error"], "summary": "parse error"}

        score = max(1, min(10, int(review.get("score", 5))))
        issues = review.get("issues", [])
        summary = review.get("summary", "")

        history.append({
            "iteration": iteration,
            "score": score,
            "issues": issues,
            "summary": summary,
            "code_length": len(code),
        })

        print(f"  [iter {iteration}] Score: {score}/10 — {summary[:80]}")

        if score >= thresh:
            print(f"  PASS at iteration {iteration} (score {score} >= threshold {thresh})")
            break

        if iteration >= max_iter:
            print(f"  MAX ITERATIONS reached. Final score: {score}")
            break

        # FIX phase
        issues_text = "\n".join(f"- {issue}" for issue in issues)
        fix_prompt = (
            "You are a CODE FIXER for Python. The code below was reviewed and needs fixes.\n"
            "Fix ALL of the listed issues. Output ONLY the corrected function in a ```python code fence.\n"
            "Include the function signature. Do NOT include test code or explanations.\n\n"
            f"Score: {score}/10\n"
            f"Issues to fix:\n{issues_text}\n\n"
            f"Original specification:\n{prompt}\n\n"
            f"Code to fix:\n{code}"
        )

        print(f"  [iter {iteration}] Fixing {len(issues)} issues...")
        fix_response = call_llm(fix_prompt)
        code = extract_code(fix_response, entry_point)
        print(f"  [iter {iteration}] Got {len(code)} chars of fixed code")

    elapsed = time.time() - t0
    completion = extract_completion(code, prompt, entry_point)

    return {
        "task_id": task_id,
        "mode": "refine",
        "completion": completion,
        "full_code": code,
        "iterations": len(history),
        "final_score": history[-1]["score"] if history else 0,
        "history": history,
        "elapsed_s": round(elapsed, 1),
    }


# ── Solution saving ──────────────────────────────────────────────────────────


def save_solutions(results: list[dict], mode: str):
    """Save solutions in EvalPlus-compatible JSONL format."""
    SOLUTIONS_DIR.mkdir(parents=True, exist_ok=True)
    out_file = SOLUTIONS_DIR / f"solutions_{mode}.jsonl"

    with open(out_file, "w") as f:
        for r in results:
            entry = {"task_id": r["task_id"], "completion": r["completion"]}
            f.write(json.dumps(entry) + "\n")

    print(f"\nSaved {len(results)} solutions to {out_file}")

    detail_file = SOLUTIONS_DIR / f"details_{mode}.json"
    with open(detail_file, "w") as f:
        json.dump(results, f, indent=2)
    print(f"Saved detailed results to {detail_file}")

    return out_file


# ── Evaluation ────────────────────────────────────────────────────────────────


def run_evaluation(solutions_file: Path, verbose: bool = False):
    """Run evaluation using the custom Windows-compatible evaluator."""
    python = sys.executable
    evaluator = str(SCRIPT_DIR / "evaluate.py")
    cmd = [python, evaluator, "-f", str(solutions_file)]
    if verbose:
        cmd.append("-v")

    print(f"\nRunning evaluation...\n")

    try:
        result = subprocess.run(cmd, capture_output=False, text=True, timeout=600)
        return result.returncode == 0
    except subprocess.TimeoutExpired:
        print("[ERROR] Evaluation timed out after 10 minutes")
        return False


def run_comparison():
    """Compare oneshot vs refine results if both exist."""
    oneshot_details = SOLUTIONS_DIR / "details_oneshot.json"
    refine_details = SOLUTIONS_DIR / "details_refine.json"

    files = {}
    if oneshot_details.exists():
        files["oneshot"] = json.loads(oneshot_details.read_text())
    if refine_details.exists():
        files["refine"] = json.loads(refine_details.read_text())

    if len(files) < 2:
        print("Need both oneshot and refine results to compare.")
        print(f"  oneshot: {'found' if 'oneshot' in files else 'MISSING'}")
        print(f"  refine:  {'found' if 'refine' in files else 'MISSING'}")
        return

    print(f"\n{'='*60}")
    print("COMPARISON: oneshot vs refine")
    print(f"{'='*60}\n")

    oneshot = {r["task_id"]: r for r in files["oneshot"]}
    refine = {r["task_id"]: r for r in files["refine"]}

    common_ids = sorted(set(oneshot.keys()) & set(refine.keys()))
    print(f"Problems compared: {len(common_ids)}")

    refine_scores = [refine[tid].get("final_score", 0) for tid in common_ids]
    oneshot_elapsed = sum(oneshot[tid].get("elapsed_s", 0) for tid in common_ids)
    refine_elapsed = sum(refine[tid].get("elapsed_s", 0) for tid in common_ids)

    multi_iter = sum(1 for tid in common_ids if refine[tid].get("iterations", 1) > 1)

    print(f"Problems needing fix iterations: {multi_iter}/{len(common_ids)}")
    if refine_scores:
        print(f"Average refine score: {sum(refine_scores)/len(refine_scores):.1f}/10")
    print(f"Total time - oneshot: {oneshot_elapsed:.0f}s, refine: {refine_elapsed:.0f}s")
    overhead = (refine_elapsed / max(oneshot_elapsed, 1) - 1) * 100
    print(f"Time overhead: {refine_elapsed - oneshot_elapsed:.0f}s ({overhead:.0f}% more)")

    if multi_iter > 0:
        print(f"\nProblems where refinement iterated (score progression):")
        for tid in common_ids:
            r = refine[tid]
            if r.get("iterations", 1) > 1:
                scores = [h["score"] for h in r.get("history", [])]
                arrow = " -> ".join(str(s) for s in scores)
                print(f"  {tid}: {arrow}")


# ── Main ──────────────────────────────────────────────────────────────────────


def main():
    parser = argparse.ArgumentParser(
        description="EvalPlus benchmark for refine-loop",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Backends:
  anthropic   Anthropic API (needs ANTHROPIC_API_KEY env var)
  gemini      Google Gemini free tier (needs GOOGLE_API_KEY env var)
  ollama      Local Ollama (needs ollama running, free)

Examples:
  # Free: use Gemini flash (get key at https://aistudio.google.com/apikey)
  export GOOGLE_API_KEY=AI...
  python run_evalplus.py --backend gemini --start 0 --end 10

  # Free: use local Ollama
  ollama pull qwen2.5-coder:7b
  python run_evalplus.py --backend ollama

  # Paid: use Anthropic API
  export ANTHROPIC_API_KEY=sk-ant-...
  python run_evalplus.py --backend anthropic
""",
    )
    parser.add_argument("--backend", default="gemini", choices=["anthropic", "gemini", "ollama"],
                        help="LLM backend to use (default: gemini)")
    parser.add_argument("--model", type=str, default=None, help="Override model name for the backend")
    parser.add_argument("--start", type=int, default=0, help="Start problem index (default: 0)")
    parser.add_argument("--end", type=int, default=164, help="End problem index exclusive (default: 164)")
    parser.add_argument("--oneshot", action="store_true", help="Run without refinement (baseline)")
    parser.add_argument("--resume", action="store_true", help="Skip already-solved problems")
    parser.add_argument("--evaluate", action="store_true", help="Run EvalPlus evaluation on saved solutions")
    parser.add_argument("--compare", action="store_true", help="Compare oneshot vs refine results")
    parser.add_argument("--max-iterations", type=int, default=3, help="Max fix iterations (default: 3)")
    parser.add_argument("--threshold", type=int, default=8, help="Score threshold (default: 8)")
    args = parser.parse_args()

    # Evaluate mode (no LLM needed)
    if args.evaluate:
        mode = "oneshot" if args.oneshot else "refine"
        solutions_file = SOLUTIONS_DIR / f"solutions_{mode}.jsonl"
        if not solutions_file.exists():
            print(f"Solutions file not found: {solutions_file}")
            print("Run the benchmark first, then evaluate.")
            sys.exit(1)
        run_evaluation(solutions_file)
        if args.compare:
            run_comparison()
        return

    if args.compare:
        run_comparison()
        return

    # Load problems
    if not PROBLEMS_FILE.exists():
        print(f"Problems file not found: {PROBLEMS_FILE}")
        print("Download it first:")
        print('  python -c "from evalplus.data import get_human_eval_plus; import json, pathlib; '
              f"pathlib.Path('{PROBLEMS_FILE}').write_text(json.dumps({{k: {{'prompt': v['prompt'], "
              "'entry_point': v['entry_point']} for k, v in get_human_eval_plus().items()}}, indent=2))\"")
        sys.exit(1)

    # Initialize LLM backend
    global llm
    llm = create_backend(args.backend, args.model)

    problems = json.loads(PROBLEMS_FILE.read_text())
    task_ids = sorted(problems.keys(), key=lambda x: int(x.split("/")[1]))
    task_ids = task_ids[args.start:args.end]

    mode = "oneshot" if args.oneshot else "refine"
    CONFIG["max_iterations"] = args.max_iterations
    CONFIG["threshold"] = args.threshold

    max_i = CONFIG["max_iterations"]
    thresh = CONFIG["threshold"]

    print(f"EvalPlus Benchmark Runner - refine-loop")
    print(f"{'='*50}")
    print(f"Backend: {llm.name()}")
    print(f"Mode: {mode}")
    print(f"Problems: {args.start}-{args.end - 1} ({len(task_ids)} total)")
    if mode == "refine":
        print(f"Max iterations: {max_i} | Threshold: {thresh}/10")
    print(f"{'='*50}\n")

    # Resume support
    existing = set()
    results = []
    if args.resume:
        detail_file = SOLUTIONS_DIR / f"details_{mode}.json"
        if detail_file.exists():
            results = json.loads(detail_file.read_text())
            existing = {r["task_id"] for r in results}
            print(f"Resume: found {len(existing)} existing solutions\n")

    failed = []
    total_time = 0

    for i, task_id in enumerate(task_ids):
        if task_id in existing:
            print(f"[{i+1}/{len(task_ids)}] {task_id} - skipped (already solved)")
            continue

        print(f"[{i+1}/{len(task_ids)}] {task_id}")
        problem = problems[task_id]

        try:
            if mode == "oneshot":
                result = run_oneshot(task_id, problem)
            else:
                result = run_refine(task_id, problem)

            results.append(result)
            total_time += result.get("elapsed_s", 0)

            # Save after each problem (crash recovery)
            save_solutions(results, mode)
            print()

        except KeyboardInterrupt:
            print("\n\nInterrupted! Saving progress...")
            save_solutions(results, mode)
            sys.exit(0)
        except Exception as e:
            print(f"  [ERROR] {e}")
            failed.append(task_id)
            print()

    # Final summary
    print(f"\n{'='*50}")
    print(f"SUMMARY")
    print(f"{'='*50}")
    print(f"Backend: {llm.name()}")
    print(f"Completed: {len(results)}/{len(task_ids)}")
    print(f"Failed: {len(failed)}")
    print(f"Total time: {total_time:.0f}s ({total_time/60:.1f}m)")
    if results:
        avg_time = total_time / len([r for r in results if r["task_id"] not in existing])
        print(f"Avg time per problem: {avg_time:.1f}s")
    if mode == "refine" and results:
        scores = [r.get("final_score", 0) for r in results if r.get("final_score")]
        multi = sum(1 for r in results if r.get("iterations", 1) > 1)
        if scores:
            print(f"Avg final score: {sum(scores)/len(scores):.1f}/10")
        print(f"Multi-iteration solves: {multi}/{len(results)}")
    if failed:
        print(f"Failed problems: {', '.join(failed)}")

    solutions_file = SOLUTIONS_DIR / f"solutions_{mode}.jsonl"
    if solutions_file.exists():
        print(f"\nTo evaluate: python {Path(__file__).name} --evaluate" + (" --oneshot" if mode == "oneshot" else ""))
        print(f"To compare:  python {Path(__file__).name} --compare")


if __name__ == "__main__":
    main()
