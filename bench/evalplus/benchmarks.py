"""
Benchmark definitions: problem loading, prompt formatting, and evaluation.

Each benchmark implements:
  - load_problems() -> dict of {id: problem}
  - format_build_prompt(problem) -> str
  - format_review_prompt(problem, code) -> str
  - format_fix_prompt(problem, code, score, issues) -> str
  - evaluate_solution(problem, code) -> (passed: bool, detail: str)
"""

import json
import re
import subprocess
import sys
import tempfile
from abc import ABC, abstractmethod
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent


class Benchmark(ABC):
    """Base class for all benchmarks."""

    @abstractmethod
    def name(self) -> str: ...

    @abstractmethod
    def load_problems(self, start: int = 0, end: int | None = None) -> dict: ...

    @abstractmethod
    def format_build_prompt(self, problem: dict) -> str: ...

    @abstractmethod
    def extract_solution(self, response: str, problem: dict) -> str: ...

    @abstractmethod
    def evaluate_solution(self, problem: dict, code: str) -> tuple[bool, str]: ...

    def format_review_prompt(self, problem: dict, code: str) -> str:
        """Default review prompt — works for most benchmarks."""
        return (
            "You are a STRICT CODE REVIEWER. Review the following code.\n"
            "Check for: correctness against ALL requirements and edge cases,\n"
            "off-by-one errors, type handling, empty input, boundary conditions.\n"
            "Be harsh — 8+ means it handles ALL edge cases correctly.\n\n"
            "Respond with ONLY this JSON (no markdown fences, no extra text):\n"
            '{"score": N, "issues": ["issue1", "issue2"], "summary": "brief assessment"}\n\n'
            f"Problem:\n{self._get_problem_text(problem)}\n\n"
            f"Code to review:\n{code}"
        )

    def format_fix_prompt(self, problem: dict, code: str, score: int, issues: list[str]) -> str:
        """Default fix prompt — works for most benchmarks."""
        issues_text = "\n".join(f"- {issue}" for issue in issues)
        return (
            "You are a CODE FIXER. The code below was reviewed and needs fixes.\n"
            "Fix ALL listed issues. Output ONLY the corrected code in a ```python code fence.\n"
            "Do NOT include test code or explanations.\n\n"
            f"Score: {score}/10\n"
            f"Issues to fix:\n{issues_text}\n\n"
            f"Problem:\n{self._get_problem_text(problem)}\n\n"
            f"Code to fix:\n{code}"
        )

    def _get_problem_text(self, problem: dict) -> str:
        """Extract human-readable problem description."""
        return problem.get("prompt", problem.get("description", ""))


# ── HumanEval+ ────────────────────────────────────────────────────────────────


class HumanEvalBenchmark(Benchmark):
    """HumanEval+ (164 function-completion problems, ~1000 tests each)."""

    def name(self) -> str:
        return "humaneval"

    def load_problems(self, start: int = 0, end: int | None = None) -> dict:
        cache_file = SCRIPT_DIR / "humaneval_plus.json"

        if cache_file.exists():
            all_problems = json.loads(cache_file.read_text())
        else:
            from evalplus.data import get_human_eval_plus
            raw = get_human_eval_plus()
            all_problems = {
                k: {"prompt": v["prompt"], "entry_point": v["entry_point"],
                     "canonical_solution": v["canonical_solution"],
                     "test": v.get("test", ""), "base_input": v.get("base_input", []),
                     "plus_input": v.get("plus_input", []), "atol": v.get("atol", 0)}
                for k, v in raw.items()
            }
            cache_file.write_text(json.dumps(all_problems, indent=2))

        ids = sorted(all_problems.keys(), key=lambda x: int(x.split("/")[1]))
        end = end or len(ids)
        selected = {k: all_problems[k] for k in ids[start:end]}
        return selected

    def format_build_prompt(self, problem: dict) -> str:
        return (
            "You are a SENIOR PYTHON DEVELOPER. Write clean, correct Python code.\n"
            "Output ONLY the complete function implementation in a ```python code fence.\n"
            "Include the function signature. Do NOT include test code or explanations.\n\n"
            f"Complete this function:\n\n{problem['prompt']}"
        )

    def extract_solution(self, response: str, problem: dict) -> str:
        entry = problem["entry_point"]
        if not response:
            return ""
        # Extract from code fences
        match = re.search(r"```(?:python|py)?\s*\n(.*?)```", response, re.DOTALL)
        if match:
            return match.group(1).strip()
        # Find function def
        lines = response.split("\n")
        for i, line in enumerate(lines):
            if f"def {entry}" in line:
                return "\n".join(lines[i:]).strip()
        return response.strip()

    def evaluate_solution(self, problem: dict, code: str) -> tuple[bool, str]:
        prompt = problem["prompt"]
        entry = problem["entry_point"]
        full_code = prompt + _extract_body(code, entry)
        test_code = problem.get("test", "")

        # Run base tests
        try:
            ns = {}
            exec(full_code, ns)
            if entry not in ns:
                return False, f"'{entry}' not defined"
            func = ns[entry]
        except Exception as e:
            return False, f"compile: {type(e).__name__}: {str(e)[:100]}"

        try:
            exec(test_code, ns)
            if "check" in ns:
                ns["check"](func)
        except AssertionError as e:
            return False, f"assertion: {str(e)[:100]}"
        except Exception as e:
            return False, f"test: {type(e).__name__}: {str(e)[:100]}"

        # Run plus tests against canonical
        plus_inputs = problem.get("plus_input", [])
        if plus_inputs:
            try:
                canon_ns = {}
                exec(prompt + problem["canonical_solution"], canon_ns)
                canon_func = canon_ns[entry]
                atol = problem.get("atol", 0)
                for i, inp in enumerate(plus_inputs):
                    actual = func(*inp)
                    expected = canon_func(*inp)
                    if atol > 0:
                        try:
                            if abs(actual - expected) > atol:
                                return False, f"plus[{i}]: {actual} != {expected}"
                        except TypeError:
                            if actual != expected:
                                return False, f"plus[{i}]: {actual!r} != {expected!r}"
                    elif actual != expected:
                        return False, f"plus[{i}]: {actual!r} != {expected!r}"
            except Exception as e:
                return False, f"plus: {type(e).__name__}: {str(e)[:100]}"

        return True, "all tests passed"


# ── CodeContests ──────────────────────────────────────────────────────────────


class CodeContestsBenchmark(Benchmark):
    """CodeContests (competitive programming, stdin/stdout, ~165 test problems)."""

    def name(self) -> str:
        return "codecontests"

    def load_problems(self, start: int = 0, end: int | None = None) -> dict:
        cache_file = SCRIPT_DIR / "codecontests_cache.json"

        if cache_file.exists():
            all_problems = json.loads(cache_file.read_text())
        else:
            print("  Downloading CodeContests from HuggingFace (first time only)...")
            from datasets import load_dataset
            ds = load_dataset("deepmind/code_contests", split="test", streaming=True)
            all_problems = {}
            for i, item in enumerate(ds):
                pid = f"CC/{i}"
                pub = item.get("public_tests", {})
                prv = item.get("private_tests", {})
                gen = item.get("generated_tests", {})
                # Combine all test cases
                inputs = (pub.get("input", []) + prv.get("input", []) + gen.get("input", []))
                outputs = (pub.get("output", []) + prv.get("output", []) + gen.get("output", []))
                all_problems[pid] = {
                    "id": pid,
                    "name": item.get("name", f"problem_{i}"),
                    "description": item.get("description", ""),
                    "difficulty": item.get("difficulty", 0),
                    "public_inputs": pub.get("input", []),
                    "public_outputs": pub.get("output", []),
                    "all_inputs": inputs,
                    "all_outputs": outputs,
                    "time_limit_s": (item.get("time_limit", {}).get("seconds", 5)
                                     if isinstance(item.get("time_limit"), dict)
                                     else 5),
                    "source": item.get("source", 0),
                    "cf_rating": item.get("cf_rating", 0),
                }
            cache_file.write_text(json.dumps(all_problems, indent=2))
            print(f"  Cached {len(all_problems)} problems")

        ids = sorted(all_problems.keys(), key=lambda x: int(x.split("/")[1]))
        end = end or len(ids)
        selected = {k: all_problems[k] for k in ids[start:end]}
        return selected

    def format_build_prompt(self, problem: dict) -> str:
        desc = problem["description"]
        pub_in = problem.get("public_inputs", [])
        pub_out = problem.get("public_outputs", [])

        examples = ""
        for i, (inp, out) in enumerate(zip(pub_in[:3], pub_out[:3])):
            examples += f"\nExample {i+1}:\nInput:\n{inp.strip()}\nOutput:\n{out.strip()}\n"

        return (
            "You are a competitive programmer. Solve the following problem.\n"
            "Write a COMPLETE Python program that reads from stdin and writes to stdout.\n"
            "Output ONLY the code in a ```python code fence. No explanations.\n\n"
            f"Problem: {problem['name']}\n\n"
            f"{desc}\n"
            f"{examples}\n"
            "Your solution must handle all edge cases and run within time limits."
        )

    def extract_solution(self, response: str, problem: dict) -> str:
        if not response:
            return ""
        match = re.search(r"```(?:python|py)?\s*\n(.*?)```", response, re.DOTALL)
        if match:
            return match.group(1).strip()
        # No fences — try to find import or main code
        lines = response.split("\n")
        code_lines = []
        in_code = False
        for line in lines:
            if (line.startswith("import ") or line.startswith("from ") or
                    line.startswith("def ") or line.startswith("n = ") or
                    line.startswith("t = ") or line.startswith("input")):
                in_code = True
            if in_code:
                code_lines.append(line)
        return "\n".join(code_lines) if code_lines else response.strip()

    def _get_problem_text(self, problem: dict) -> str:
        return problem.get("description", "")[:2000]

    def evaluate_solution(self, problem: dict, code: str) -> tuple[bool, str]:
        inputs = problem.get("all_inputs", [])
        outputs = problem.get("all_outputs", [])
        time_limit = problem.get("time_limit_s", 5)

        if not inputs:
            return False, "no test cases"

        passed = 0
        total = min(len(inputs), 50)  # Cap at 50 tests for speed

        for i in range(total):
            inp = inputs[i]
            expected = outputs[i].strip()
            try:
                result = subprocess.run(
                    [sys.executable, "-c", code],
                    input=inp,
                    capture_output=True,
                    text=True,
                    timeout=time_limit + 2,
                )
                actual = result.stdout.strip()
                if actual == expected:
                    passed += 1
                elif _fuzzy_match(actual, expected):
                    passed += 1
                else:
                    if passed == 0:
                        return False, f"test {i}: got '{actual[:80]}', expected '{expected[:80]}'"
            except subprocess.TimeoutExpired:
                return False, f"TLE on test {i} ({time_limit}s limit)"
            except Exception as e:
                return False, f"test {i}: {type(e).__name__}: {str(e)[:80]}"

        if passed == total:
            return True, f"all {total} tests passed"
        return False, f"{passed}/{total} tests passed"


# ── BigCodeBench ──────────────────────────────────────────────────────────────


class BigCodeBenchmark(Benchmark):
    """BigCodeBench Instruct (real-world library tasks, unittest-based evaluation)."""

    def name(self) -> str:
        return "bigcodebench"

    def load_problems(self, start: int = 0, end: int | None = None) -> dict:
        cache_file = SCRIPT_DIR / "bigcodebench_cache.json"

        if cache_file.exists():
            all_problems = json.loads(cache_file.read_text())
        else:
            print("  Downloading BigCodeBench from HuggingFace (first time only)...")
            from datasets import load_dataset
            ds = load_dataset("bigcode/bigcodebench", split="v0.1.2")
            all_problems = {}
            for item in ds:
                pid = item["task_id"]
                all_problems[pid] = {
                    "task_id": pid,
                    "instruct_prompt": item.get("instruct_prompt", ""),
                    "complete_prompt": item.get("complete_prompt", ""),
                    "code_prompt": item.get("code_prompt", ""),
                    "canonical_solution": item.get("canonical_solution", ""),
                    "test": item.get("test", ""),
                    "entry_point": item.get("entry_point", ""),
                    "libs": item.get("libs", []),
                }
            cache_file.write_text(json.dumps(all_problems, indent=2))
            print(f"  Cached {len(all_problems)} problems")

        ids = sorted(all_problems.keys(), key=lambda x: int(x.split("/")[1]))
        end = end or len(ids)
        selected = {k: all_problems[k] for k in ids[start:end]}
        return selected

    def format_build_prompt(self, problem: dict) -> str:
        instruct = problem.get("instruct_prompt", "")
        code_prompt = problem.get("code_prompt", "")
        return (
            "You are a SENIOR PYTHON DEVELOPER. Write clean, correct Python code.\n"
            "Output ONLY the complete implementation in a ```python code fence.\n"
            "Include all necessary imports. Do NOT include test code.\n\n"
            f"Task:\n{instruct}\n\n"
            + (f"Function signature:\n{code_prompt}\n" if code_prompt else "")
        )

    def extract_solution(self, response: str, problem: dict) -> str:
        if not response:
            return ""
        match = re.search(r"```(?:python|py)?\s*\n(.*?)```", response, re.DOTALL)
        if match:
            return match.group(1).strip()
        return response.strip()

    def _get_problem_text(self, problem: dict) -> str:
        return problem.get("instruct_prompt", "")[:2000]

    def evaluate_solution(self, problem: dict, code: str) -> tuple[bool, str]:
        test_code = problem.get("test", "")
        entry_point = problem.get("entry_point", "")

        if not test_code:
            return False, "no test code"

        # Build full test file: solution + test code + runner
        full_test = f"{code}\n\n{test_code}\n\nif __name__ == '__main__':\n    unittest.main(exit=False)\n"

        try:
            result = subprocess.run(
                [sys.executable, "-c", full_test],
                capture_output=True,
                text=True,
                timeout=30,
            )
            # Check if tests passed
            if result.returncode == 0 and ("OK" in result.stderr or "ok" in result.stderr.lower()):
                return True, "all tests passed"
            elif "FAILED" in result.stderr:
                # Extract failure count
                match = re.search(r"FAILED \(.*?failures=(\d+)", result.stderr)
                count = match.group(1) if match else "?"
                return False, f"{count} test(s) failed"
            elif result.returncode != 0:
                err = (result.stderr or result.stdout)[-200:]
                return False, f"exit code {result.returncode}: {err}"
            else:
                return False, f"unclear result: {result.stderr[-100:]}"
        except subprocess.TimeoutExpired:
            return False, "TLE (30s)"
        except Exception as e:
            return False, f"{type(e).__name__}: {str(e)[:100]}"


# ── Helpers ───────────────────────────────────────────────────────────────────


def _extract_body(full_code: str, entry_point: str) -> str:
    """Extract function body for HumanEval (prompt + body = full code)."""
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
                    continue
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
    return full_code


def _fuzzy_match(actual: str, expected: str) -> bool:
    """Fuzzy comparison for competitive programming output."""
    # Normalize whitespace
    a_lines = actual.split()
    e_lines = expected.split()
    if a_lines == e_lines:
        return True
    # Try float comparison
    try:
        a_floats = [float(x) for x in a_lines]
        e_floats = [float(x) for x in e_lines]
        if len(a_floats) == len(e_floats):
            return all(abs(a - e) < 1e-6 for a, e in zip(a_floats, e_floats))
    except ValueError:
        pass
    return False


# ── Registry ──────────────────────────────────────────────────────────────────


BENCHMARKS: dict[str, type[Benchmark]] = {
    "humaneval": HumanEvalBenchmark,
    "codecontests": CodeContestsBenchmark,
    "bigcodebench": BigCodeBenchmark,
    # "webapp" registered lazily to avoid circular import
}


def get_benchmark(name: str) -> Benchmark:
    # Lazy-register webapp to avoid circular import
    if "webapp" not in BENCHMARKS:
        from webapp_challenges import WebappBenchmark
        BENCHMARKS["webapp"] = WebappBenchmark

    cls = BENCHMARKS.get(name)
    if cls is None:
        available = ", ".join(BENCHMARKS.keys())
        print(f"[ERROR] Unknown benchmark: {name}. Available: {available}")
        sys.exit(1)
    return cls()
