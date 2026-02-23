#!/usr/bin/env python3
"""
Windows-compatible HumanEval+ evaluator.

Runs the official test assertions without the Unix-only sandbox.
Supports partial evaluation (doesn't require all 164 solutions).

Usage:
  python evaluate.py                                     # Evaluate refine solutions
  python evaluate.py --oneshot                            # Evaluate oneshot solutions
  python evaluate.py -f solutions.jsonl                   # Evaluate specific file
  python evaluate.py -f oneshot.jsonl -f refine.jsonl     # Compare two files
  python evaluate.py -v                                   # Verbose per-problem output
"""

import argparse
import json
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
SOLUTIONS_DIR = SCRIPT_DIR / "solutions"
EXEC_TIMEOUT = 10  # seconds per test execution


def load_problems():
    """Load HumanEval+ problem set."""
    from evalplus.data import get_human_eval_plus
    return get_human_eval_plus()


def execute_with_timeout(code: str, namespace: dict, timeout: float = EXEC_TIMEOUT):
    """Execute code with a timeout. Returns (success, error_message)."""
    import threading

    result = {"ok": True, "error": None}

    def target():
        try:
            exec(code, namespace)
        except Exception as e:
            result["ok"] = False
            result["error"] = f"{type(e).__name__}: {str(e)[:200]}"

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join(timeout=timeout)

    if thread.is_alive():
        return False, "timeout"

    return result["ok"], result["error"]


def run_base_tests(func, test_code: str) -> tuple[bool, str]:
    """
    Run the base HumanEval tests using the check(candidate) function.
    Returns (passed, error_detail).
    """
    namespace = {"candidate": func}
    # The test_code defines check(candidate), we call it directly
    try:
        exec(test_code, namespace)
        if "check" in namespace:
            namespace["check"](func)
            return True, ""
        else:
            return False, "no check() function in test code"
    except AssertionError as e:
        return False, f"assertion: {str(e)[:200]}"
    except Exception as e:
        return False, f"{type(e).__name__}: {str(e)[:200]}"


def run_plus_tests(func, plus_inputs: list, canonical_func, atol: float = 0) -> tuple[bool, str]:
    """
    Run HumanEval+ additional tests by comparing against canonical solution.
    Returns (passed, error_detail).
    """
    for i, inp in enumerate(plus_inputs):
        try:
            actual = func(*inp)
            expected = canonical_func(*inp)

            # Compare with tolerance
            if atol > 0:
                try:
                    if abs(actual - expected) > atol:
                        return False, f"plus test {i}: got {actual}, expected {expected} (atol={atol})"
                except TypeError:
                    if actual != expected:
                        return False, f"plus test {i}: got {actual!r}, expected {expected!r}"
            else:
                if actual != expected:
                    return False, f"plus test {i}: got {actual!r}, expected {expected!r}"
        except Exception as e:
            return False, f"plus test {i}: {type(e).__name__}: {str(e)[:100]}"

    return True, ""


def evaluate_file(solutions_file: Path, verbose: bool = False) -> dict:
    """
    Evaluate a JSONL solutions file against HumanEval+ tests.
    Returns results dict with base and plus pass rates.
    """
    print(f"Loading HumanEval+ problems...")
    problems = load_problems()

    print(f"Loading solutions from {solutions_file.name}...")
    solutions = {}
    with open(solutions_file) as f:
        for line in f:
            if line.strip():
                entry = json.loads(line)
                solutions[entry["task_id"]] = entry["completion"]

    print(f"Evaluating {len(solutions)} solutions against {len(problems)} problems\n")

    total = 0
    base_passed = 0
    plus_passed = 0
    compile_errors = 0
    base_failures = []
    plus_failures = []

    t0 = time.time()

    for task_id in sorted(problems.keys(), key=lambda x: int(x.split("/")[1])):
        if task_id not in solutions:
            continue

        total += 1
        problem = problems[task_id]
        prompt = problem["prompt"]
        completion = solutions[task_id]
        entry_point = problem["entry_point"]
        full_code = prompt + completion
        test_code = problem.get("test", "")
        plus_inputs = problem.get("plus_input", [])
        atol = problem.get("atol", 0)

        # Step 1: Compile the solution
        try:
            solution_ns = {}
            exec(full_code, solution_ns)

            if entry_point not in solution_ns:
                compile_errors += 1
                if verbose:
                    print(f"  FAIL {task_id}: '{entry_point}' not defined")
                continue
        except Exception as e:
            compile_errors += 1
            if verbose:
                print(f"  FAIL {task_id}: compile - {type(e).__name__}: {str(e)[:80]}")
            continue

        func = solution_ns[entry_point]

        # Step 2: Run base tests (original HumanEval assertions)
        base_ok, base_err = run_base_tests(func, test_code)

        if base_ok:
            base_passed += 1
        else:
            base_failures.append((task_id, base_err))
            if verbose:
                print(f"  FAIL {task_id} (base): {base_err[:80]}")

        # Step 3: Run plus tests (compare against canonical solution)
        if base_ok and plus_inputs:
            # Compile canonical solution for comparison
            canonical_code = prompt + problem["canonical_solution"]
            try:
                canonical_ns = {}
                exec(canonical_code, canonical_ns)
                canonical_func = canonical_ns[entry_point]

                plus_ok, plus_err = run_plus_tests(func, plus_inputs, canonical_func, atol)

                if plus_ok:
                    plus_passed += 1
                else:
                    plus_failures.append((task_id, plus_err))
                    if verbose:
                        print(f"  FAIL {task_id} (plus): {plus_err[:80]}")
            except Exception as e:
                plus_failures.append((task_id, f"canonical compile: {e}"))
                if verbose:
                    print(f"  FAIL {task_id} (plus): canonical solution error")
        elif base_ok:
            # No plus tests, but base passed
            plus_passed += 1

        if base_ok and (task_id, "") not in [(f[0], "") for f in plus_failures]:
            if verbose:
                print(f"  PASS {task_id}")

    elapsed = time.time() - t0
    base_rate = (base_passed / total * 100) if total > 0 else 0
    plus_rate = (plus_passed / total * 100) if total > 0 else 0

    print(f"{'='*55}")
    print(f"RESULTS: {solutions_file.name}")
    print(f"{'='*55}")
    print(f"Evaluated:      {total} / {len(problems)}")
    print(f"Base pass@1:    {base_passed}/{total} ({base_rate:.1f}%)")
    print(f"Plus pass@1:    {plus_passed}/{total} ({plus_rate:.1f}%)")
    print(f"Compile errors: {compile_errors}")
    print(f"Time:           {elapsed:.1f}s")
    print()

    return {
        "file": solutions_file.name,
        "total": total,
        "base_passed": base_passed,
        "base_rate": round(base_rate, 1),
        "plus_passed": plus_passed,
        "plus_rate": round(plus_rate, 1),
        "compile_errors": compile_errors,
        "elapsed_s": round(elapsed, 1),
    }


def main():
    parser = argparse.ArgumentParser(description="HumanEval+ evaluator (Windows-compatible)")
    parser.add_argument("-f", "--file", type=Path, action="append",
                        help="Solution JSONL file(s) to evaluate")
    parser.add_argument("--oneshot", action="store_true",
                        help="Evaluate oneshot solutions (default: refine)")
    parser.add_argument("-v", "--verbose", action="store_true",
                        help="Show per-problem pass/fail")
    args = parser.parse_args()

    files = args.file or []
    if not files:
        if args.oneshot:
            files = [SOLUTIONS_DIR / "solutions_oneshot.jsonl"]
        else:
            files = [SOLUTIONS_DIR / "solutions_refine.jsonl"]

    for f in files:
        if not f.exists():
            print(f"[ERROR] File not found: {f}")
            sys.exit(1)

    results = []
    for f in files:
        r = evaluate_file(f, verbose=args.verbose)
        results.append(r)

    # Comparison if multiple files
    if len(results) >= 2:
        print(f"{'='*55}")
        print("COMPARISON")
        print(f"{'='*55}")
        for r in results:
            print(f"  {r['file']:30s}  base={r['base_rate']:5.1f}%  plus={r['plus_rate']:5.1f}%")

        if len(results) == 2:
            d_base = results[1]["base_rate"] - results[0]["base_rate"]
            d_plus = results[1]["plus_rate"] - results[0]["plus_rate"]
            print()
            print(f"  Delta ({results[1]['file']} - {results[0]['file']}):")
            print(f"    base: {'+' if d_base >= 0 else ''}{d_base:.1f}%")
            print(f"    plus: {'+' if d_plus >= 0 else ''}{d_plus:.1f}%")
            if d_base > 0:
                print(f"\n  Refinement improved base pass@1 by {d_base:.1f} percentage points")
        print()


if __name__ == "__main__":
    main()
