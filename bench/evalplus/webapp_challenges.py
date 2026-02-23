"""
Webapp challenge benchmark: 7 self-contained HTML app challenges with automated evaluation.

Each challenge is evaluated by static analysis of the HTML/CSS/JS output using
Python's stdlib html.parser — no browser or external deps needed.

Usage (via run_benchmarks.py):
  python run_benchmarks.py -b webapp --oneshot --model sonnet
  python run_benchmarks.py -b webapp --model sonnet
  python run_benchmarks.py -b webapp --compare
"""

import re
from html.parser import HTMLParser
from benchmarks import Benchmark


# ── HTML Analyzer ────────────────────────────────────────────────────────────


class HtmlAnalyzer:
    """Static analyzer for self-contained HTML files. Extracts elements, CSS, and JS."""

    def __init__(self, html_source: str):
        self.raw = html_source
        self.elements: list[dict] = []  # {tag, attrs: dict, text: str}
        self.css = ""
        self.js = ""
        self._parse()

    def _parse(self):
        analyzer = self

        class _Parser(HTMLParser):
            def __init__(self):
                super().__init__()
                self._tag_stack = []
                self._current_text = []
                self._in_style = False
                self._in_script = False

            def handle_starttag(self, tag, attrs):
                attrs_dict = {k: (v or "") for k, v in attrs}
                elem = {"tag": tag.lower(), "attrs": attrs_dict, "text": ""}
                analyzer.elements.append(elem)
                self._tag_stack.append(elem)
                if tag.lower() == "style":
                    self._in_style = True
                elif tag.lower() == "script":
                    self._in_script = True

            def handle_endtag(self, tag):
                if tag.lower() == "style":
                    self._in_style = False
                elif tag.lower() == "script":
                    self._in_script = False
                if self._tag_stack:
                    self._tag_stack.pop()

            def handle_data(self, data):
                if self._in_style:
                    analyzer.css += data
                elif self._in_script:
                    analyzer.js += data
                elif self._tag_stack:
                    self._tag_stack[-1]["text"] += data

        try:
            parser = _Parser()
            parser.feed(self.raw)
        except Exception:
            pass  # Best-effort parsing

    def has_element(self, tag: str, **attr_filters) -> bool:
        """Check if element with given tag (and optional attr patterns) exists."""
        tag = tag.lower()
        for el in self.elements:
            if el["tag"] != tag:
                continue
            if not attr_filters:
                return True
            match = True
            for key, val in attr_filters.items():
                el_val = el["attrs"].get(key, "")
                if isinstance(val, bool):
                    match = match and (key in el["attrs"]) == val
                elif not re.search(val, el_val, re.IGNORECASE):
                    match = False
            if match:
                return True
        return False

    def has_element_with_text(self, tag: str, pattern: str) -> bool:
        """Check if element contains text matching regex pattern."""
        tag = tag.lower()
        for el in self.elements:
            if el["tag"] == tag and re.search(pattern, el["text"], re.IGNORECASE):
                return True
        return False

    def count_elements(self, tag: str, **attr_filters) -> int:
        """Count matching elements."""
        tag = tag.lower()
        count = 0
        for el in self.elements:
            if el["tag"] != tag:
                continue
            if not attr_filters:
                count += 1
                continue
            match = True
            for key, val in attr_filters.items():
                el_val = el["attrs"].get(key, "")
                if not re.search(str(val), el_val, re.IGNORECASE):
                    match = False
            if match:
                count += 1
        return count

    def css_contains(self, pattern: str) -> bool:
        """Regex search in all CSS."""
        return bool(re.search(pattern, self.css, re.IGNORECASE))

    def js_contains(self, pattern: str) -> bool:
        """Regex search in all JS."""
        return bool(re.search(pattern, self.js, re.IGNORECASE))

    def has_external_deps(self) -> bool:
        """Check for external script/link tags."""
        for el in self.elements:
            if el["tag"] == "script" and re.search(r"https?://", el["attrs"].get("src", "")):
                return True
            if el["tag"] == "link" and re.search(r"https?://", el["attrs"].get("href", "")):
                return True
        return False

    def get_all_text(self) -> str:
        """Get all visible text content."""
        return " ".join(el["text"] for el in self.elements if el["text"].strip())


# ── Challenge Definitions ────────────────────────────────────────────────────


WEBAPP_CHALLENGES = {
    "todo-app": {
        "id": "todo-app",
        "name": "Todo App with Persistence",
        "difficulty": "easy",
        "description": (
            "Build a Todo application with localStorage persistence.\n\n"
            "Required features:\n"
            "- Text input field to type new todos\n"
            "- Add button (or Enter key) to add todos to the list\n"
            "- Each todo has a checkbox to toggle complete/incomplete\n"
            "- Each todo has a delete button to remove it\n"
            "- Completed todos show strikethrough text\n"
            "- Filter buttons: All, Active, Completed\n"
            "- Counter showing number of active (incomplete) items\n"
            "- All todos persist to localStorage (survive page refresh)\n"
            "- Empty/whitespace-only input should not create a todo\n"
            "- Clean, modern UI with good spacing and colors\n"
            "- Responsive layout that works on mobile"
        ),
    },
    "calculator": {
        "id": "calculator",
        "name": "Calculator with Operator Precedence",
        "difficulty": "medium",
        "description": (
            "Build a calculator with proper operator precedence.\n\n"
            "Required features:\n"
            "- Digit buttons 0-9\n"
            "- Operator buttons: +, -, *, /\n"
            "- Equals button to compute result\n"
            "- Clear/AC button to reset\n"
            "- Decimal point button\n"
            "- Display showing the current expression and result\n"
            "- Proper operator precedence: 2+3*4 = 14, not 20\n"
            "- Handle division by zero gracefully (show error, not crash)\n"
            "- Support chained calculations (result becomes next operand)\n"
            "- Keyboard support for digits and operators\n"
            "- Grid layout for buttons like a real calculator\n"
            "- Prevent multiple decimal points in one number"
        ),
    },
    "stopwatch": {
        "id": "stopwatch",
        "name": "Stopwatch with Lap Times",
        "difficulty": "easy-medium",
        "description": (
            "Build a stopwatch/timer with lap time recording.\n\n"
            "Required features:\n"
            "- Large time display in MM:SS.ms format (or MM:SS.cc)\n"
            "- Start/Stop toggle button\n"
            "- Reset button (resets time to 00:00.00 and clears laps)\n"
            "- Lap button to record current split time\n"
            "- List of recorded lap times with lap number\n"
            "- Timer updates at least every 100ms for smooth display\n"
            "- Lap button only active when timer is running\n"
            "- Reset button only active when timer is stopped and time > 0\n"
            "- Use monospace font for time display\n"
            "- Clean, centered layout"
        ),
    },
    "form-validator": {
        "id": "form-validator",
        "name": "Registration Form with Validation",
        "difficulty": "medium-hard",
        "description": (
            "Build a registration form with real-time validation.\n\n"
            "Required fields and rules:\n"
            "- Name: required, minimum 2 characters\n"
            "- Email: required, must be valid email format\n"
            "- Password: minimum 8 characters, must contain uppercase, lowercase, number, special character\n"
            "- Confirm Password: must match password field\n"
            "- Phone: optional, but if filled must be valid format\n\n"
            "Required features:\n"
            "- Show validation errors in real-time as user types (on input event)\n"
            "- Password strength indicator (weak/medium/strong) with color coding\n"
            "- Error messages appear below each field in red\n"
            "- Valid fields show green border or checkmark\n"
            "- Submit button disabled until all required fields are valid\n"
            "- Use proper <form> element with <label> tags\n"
            "- Prevent form submission with invalid data (preventDefault)\n"
            "- Responsive layout, centered on page"
        ),
    },
    "quiz-app": {
        "id": "quiz-app",
        "name": "Quiz App with Scoring",
        "difficulty": "medium",
        "description": (
            "Build a quiz application with scoring and navigation.\n\n"
            "Include at least 5 multiple-choice questions (you choose the topic).\n\n"
            "Required features:\n"
            "- One question displayed at a time with 4 answer options\n"
            "- Radio buttons or clickable cards for answer selection\n"
            "- Next and Previous navigation buttons\n"
            "- Progress bar or indicator showing current question / total\n"
            "- Highlight the selected answer\n"
            "- Results screen at the end showing:\n"
            "  - Total score (X out of Y correct)\n"
            "  - Percentage score\n"
            "  - Which questions were right/wrong\n"
            "- Restart/retry button on results screen\n"
            "- Cannot navigate past last question without submitting\n"
            "- Clean card-based UI with transitions"
        ),
    },
    "markdown-previewer": {
        "id": "markdown-previewer",
        "name": "Live Markdown Previewer",
        "difficulty": "medium-hard",
        "description": (
            "Build a live markdown previewer with side-by-side editing.\n\n"
            "Required features:\n"
            "- Textarea on the left for markdown input\n"
            "- Rendered HTML preview on the right\n"
            "- Live update as user types (no submit button needed)\n"
            "- Side-by-side layout (50/50 split)\n"
            "- Start with sample markdown content demonstrating all features\n\n"
            "Must support these markdown elements:\n"
            "- Headings: # through ###### (h1-h6)\n"
            "- Bold: **text** or __text__\n"
            "- Italic: *text* or _text_\n"
            "- Links: [text](url)\n"
            "- Inline code: `code`\n"
            "- Code blocks: ```code```\n"
            "- Unordered lists: - item or * item\n"
            "- Ordered lists: 1. item\n"
            "- Blockquotes: > text\n"
            "- Horizontal rules: --- or ***\n\n"
            "Additional requirements:\n"
            "- Sanitize output to prevent XSS (don't allow raw HTML injection)\n"
            "- Style code blocks with background color and monospace font\n"
            "- Style blockquotes with left border\n"
            "- Responsive: stack vertically on narrow screens"
        ),
    },
    "kanban-board": {
        "id": "kanban-board",
        "name": "Kanban Board with Drag-and-Drop",
        "difficulty": "hard",
        "description": (
            "Build a Kanban board with drag-and-drop functionality.\n\n"
            "Required columns: 'To Do', 'In Progress', 'Done'\n\n"
            "Required features:\n"
            "- Add new cards with a title to any column via input + add button\n"
            "- Drag cards between columns using HTML5 drag-and-drop API\n"
            "- Delete cards with a delete/X button on each card\n"
            "- Edit card titles by clicking on them (inline editing)\n"
            "- Each card shows a creation timestamp\n"
            "- Persist entire board state to localStorage\n"
            "- Load saved state on page refresh\n"
            "- Visual feedback during drag (opacity change, drop zone highlight)\n"
            "- Cards use draggable='true' attribute\n"
            "- Proper dragstart, dragover (with preventDefault), and drop handlers\n"
            "- Column layout using flexbox or CSS grid\n"
            "- Cards styled with shadow/border and hover effects\n"
            "- Responsive layout"
        ),
    },
}


def get_checks(challenge_id: str) -> list[dict]:
    """Return the check list for a challenge."""
    checks = _CHECK_REGISTRY.get(challenge_id, [])
    return checks


# ── Check definitions per challenge ──────────────────────────────────────────


def _todo_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "input-field", "cat": "structure", "w": 2, "desc": "Has text input for new todos",
         "fn": lambda a: a.has_element("input", type="text") or (a.has_element("input") and not a.has_element("input", type="hidden"))},
        {"id": "add-mechanism", "cat": "structure", "w": 2, "desc": "Has add button or form submit",
         "fn": lambda a: a.has_element_with_text("button", r"add|create|\+") or a.js_contains(r"submit|keydown|keypress|keyup.*enter")},
        {"id": "todo-list", "cat": "structure", "w": 1, "desc": "Has list container",
         "fn": lambda a: a.has_element("ul") or a.has_element("ol") or a.count_elements("div") >= 3},
        {"id": "delete-btn", "cat": "structure", "w": 2, "desc": "Has delete mechanism per todo",
         "fn": lambda a: a.js_contains(r"delete|remove|splice") and (a.js_contains(r"button|click") or a.raw.lower().count("button") >= 2)},
        {"id": "filter-buttons", "cat": "structure", "w": 2, "desc": "Has All/Active/Completed filters",
         "fn": lambda a: (a.js_contains(r"(?i)all|active|completed|filter") and
                          (a.has_element_with_text("button", r"all") or a.raw.lower().count("filter") >= 1))},
        {"id": "counter", "cat": "structure", "w": 1, "desc": "Shows active item count",
         "fn": lambda a: a.js_contains(r"(?:count|length|items?\s*left|remaining)")},
        {"id": "strikethrough", "cat": "style", "w": 2, "desc": "Completed todos have strikethrough",
         "fn": lambda a: a.css_contains(r"line-through") or a.js_contains(r"line-through")},
        {"id": "css-layout", "cat": "style", "w": 1, "desc": "Uses flex or grid layout",
         "fn": lambda a: a.css_contains(r"(?:display\s*:\s*(?:flex|grid))")},
        {"id": "responsive", "cat": "style", "w": 1, "desc": "Has responsive design",
         "fn": lambda a: a.css_contains(r"@media|max-width.*px") or a.css_contains(r"min-width.*px")},
        {"id": "localstorage-set", "cat": "behavior", "w": 3, "desc": "Saves to localStorage",
         "fn": lambda a: a.js_contains(r"localStorage\s*\.\s*setItem")},
        {"id": "localstorage-get", "cat": "behavior", "w": 3, "desc": "Loads from localStorage",
         "fn": lambda a: a.js_contains(r"localStorage\s*\.\s*getItem")},
        {"id": "event-handler", "cat": "behavior", "w": 2, "desc": "Has click/submit event handling",
         "fn": lambda a: a.js_contains(r"addEventListener|onclick|onsubmit")},
        {"id": "toggle-complete", "cat": "behavior", "w": 2, "desc": "Toggles todo completion state",
         "fn": lambda a: a.js_contains(r"(?:completed|done|checked|toggle|complete)")},
        {"id": "filter-logic", "cat": "behavior", "w": 2, "desc": "Has filter/show-hide logic",
         "fn": lambda a: a.js_contains(r"filter|display.*none|hidden|visibility")},
        {"id": "empty-guard", "cat": "behavior", "w": 1, "desc": "Guards against empty input",
         "fn": lambda a: a.js_contains(r"\.trim\(\)|\.length\s*[=><!]|!.*value")},
        {"id": "a11y-labels", "cat": "a11y", "w": 1, "desc": "Has labels or aria attributes",
         "fn": lambda a: a.has_element("label") or a.raw.lower().count("aria-") >= 1 or a.has_element("input", placeholder=".+")},
        {"id": "semantic-html", "cat": "a11y", "w": 1, "desc": "Uses semantic HTML tags",
         "fn": lambda a: a.has_element("main") or a.has_element("header") or a.has_element("section") or a.has_element("h1")},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained (no CDN)",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _calculator_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "digit-buttons", "cat": "structure", "w": 2, "desc": "Has buttons for digits 0-9",
         "fn": lambda a: a.count_elements("button") >= 10 or a.js_contains(r"[0-9].*button|button.*[0-9]")},
        {"id": "operator-buttons", "cat": "structure", "w": 2, "desc": "Has +, -, *, / buttons",
         "fn": lambda a: all(a.js_contains(re.escape(op)) for op in ["+", "-", "*", "/"])},
        {"id": "equals-button", "cat": "structure", "w": 2, "desc": "Has equals button",
         "fn": lambda a: a.has_element_with_text("button", r"=") or a.js_contains(r"['\"]=['\"]|equals|calculate")},
        {"id": "clear-button", "cat": "structure", "w": 1, "desc": "Has clear/AC button",
         "fn": lambda a: a.has_element_with_text("button", r"(?i)^C$|AC|clear|reset") or a.js_contains(r"clear|reset")},
        {"id": "decimal-button", "cat": "structure", "w": 1, "desc": "Has decimal point button",
         "fn": lambda a: a.has_element_with_text("button", r"\.") or a.js_contains(r"decimal|\.\"|'\.'")},
        {"id": "display", "cat": "structure", "w": 2, "desc": "Has display/output element",
         "fn": lambda a: a.js_contains(r"display|result|output|screen") and a.js_contains(r"(?:innerHTML|textContent|innerText|value)")},
        {"id": "grid-layout", "cat": "style", "w": 2, "desc": "Uses grid for button layout",
         "fn": lambda a: a.css_contains(r"grid-template|display\s*:\s*grid")},
        {"id": "button-style", "cat": "style", "w": 1, "desc": "Buttons have custom styling",
         "fn": lambda a: a.css_contains(r"button.*\{|\.(?:btn|key|digit|operator)") and a.css_contains(r"background")},
        {"id": "precedence", "cat": "behavior", "w": 3, "desc": "Handles operator precedence",
         "fn": lambda a: (a.js_contains(r"(?:new\s+Function|eval)\s*\(") or
                          a.js_contains(r"(?:precedence|priority|order|parseFloat|parseTerm|parseFactor)") or
                          a.js_contains(r"(?:Math\.|pow|stack|\*.*before|\*.*higher)"))},
        {"id": "divide-zero", "cat": "behavior", "w": 2, "desc": "Handles division by zero",
         "fn": lambda a: a.js_contains(r"(?:Infinity|divide.*zero|\/\s*0|isFinite|Error|NaN|cannot\s*divide)")},
        {"id": "click-handlers", "cat": "behavior", "w": 2, "desc": "Has click event handling",
         "fn": lambda a: a.js_contains(r"addEventListener.*click|onclick|click")},
        {"id": "display-update", "cat": "behavior", "w": 2, "desc": "Updates display",
         "fn": lambda a: a.js_contains(r"(?:innerHTML|textContent|innerText|value)\s*=")},
        {"id": "clear-logic", "cat": "behavior", "w": 1, "desc": "Has clear/reset logic",
         "fn": lambda a: a.js_contains(r"(?:clear|reset|=['\s]*['\"](?:0|)['\"]) ")or a.js_contains(r"=\s*['\"]['\"]|=\s*0")},
        {"id": "keyboard", "cat": "behavior", "w": 2, "desc": "Has keyboard support",
         "fn": lambda a: a.js_contains(r"keydown|keypress|keyup")},
        {"id": "no-multi-decimal", "cat": "behavior", "w": 1, "desc": "Prevents multiple decimals",
         "fn": lambda a: a.js_contains(r"includes\s*\(\s*['\"]\.['\"]\)|indexOf.*\.|decimal|already.*\.")},
        {"id": "a11y", "cat": "a11y", "w": 1, "desc": "Has accessible labels",
         "fn": lambda a: a.raw.lower().count("aria-") >= 1 or a.has_element("button")},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _stopwatch_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "time-display", "cat": "structure", "w": 2, "desc": "Has prominent time display",
         "fn": lambda a: a.js_contains(r"(?:display|timer|time|clock)") and a.js_contains(r"(?:innerHTML|textContent)")},
        {"id": "start-stop-btn", "cat": "structure", "w": 2, "desc": "Has start/stop button",
         "fn": lambda a: a.has_element_with_text("button", r"(?i)start|stop|pause|play") or a.js_contains(r"start|stop")},
        {"id": "reset-btn", "cat": "structure", "w": 2, "desc": "Has reset button",
         "fn": lambda a: a.has_element_with_text("button", r"(?i)reset|clear") or a.js_contains(r"reset")},
        {"id": "lap-btn", "cat": "structure", "w": 2, "desc": "Has lap button",
         "fn": lambda a: a.has_element_with_text("button", r"(?i)lap|split") or a.js_contains(r"lap")},
        {"id": "lap-list", "cat": "structure", "w": 2, "desc": "Has container for lap times",
         "fn": lambda a: a.has_element("ul") or a.has_element("ol") or a.has_element("table") or a.js_contains(r"laps|lapList|lap-list")},
        {"id": "monospace", "cat": "style", "w": 1, "desc": "Uses monospace font for time",
         "fn": lambda a: a.css_contains(r"monospace|Courier|tabular-nums")},
        {"id": "css-layout", "cat": "style", "w": 1, "desc": "Has flex or grid layout",
         "fn": lambda a: a.css_contains(r"(?:display\s*:\s*(?:flex|grid))")},
        {"id": "setinterval", "cat": "behavior", "w": 3, "desc": "Uses timer (setInterval/setTimeout/rAF)",
         "fn": lambda a: a.js_contains(r"setInterval|setTimeout|requestAnimationFrame")},
        {"id": "clearinterval", "cat": "behavior", "w": 2, "desc": "Cleans up timer properly",
         "fn": lambda a: a.js_contains(r"clearInterval|clearTimeout|cancelAnimationFrame")},
        {"id": "time-format", "cat": "behavior", "w": 2, "desc": "Formats time with colons/decimals",
         "fn": lambda a: a.js_contains(r"(?:padStart|pad|slice|toFixed|%\s*60|Math\.floor)")},
        {"id": "lap-record", "cat": "behavior", "w": 2, "desc": "Records lap times to array/list",
         "fn": lambda a: a.js_contains(r"(?:push|unshift)\s*\(") and a.js_contains(r"lap")},
        {"id": "toggle-state", "cat": "behavior", "w": 2, "desc": "Has running/stopped toggle",
         "fn": lambda a: a.js_contains(r"(?:running|isRunning|started|active|paused)\s*=")},
        {"id": "reset-logic", "cat": "behavior", "w": 1, "desc": "Resets time and clears laps",
         "fn": lambda a: a.js_contains(r"=\s*0") and a.js_contains(r"(?:laps|lapList|innerHTML)\s*=\s*(?:\[\]|['\"]['\"])")},
        {"id": "a11y", "cat": "a11y", "w": 1, "desc": "Has accessible button text",
         "fn": lambda a: a.has_element("button")},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _form_validator_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "form-tag", "cat": "structure", "w": 1, "desc": "Has <form> element",
         "fn": lambda a: a.has_element("form")},
        {"id": "name-input", "cat": "structure", "w": 2, "desc": "Has name input field",
         "fn": lambda a: a.has_element("input", name=".*name.*") or a.has_element("input", id=".*name.*") or a.js_contains(r"name")},
        {"id": "email-input", "cat": "structure", "w": 2, "desc": "Has email input",
         "fn": lambda a: a.has_element("input", type="email") or a.has_element("input", name=".*email.*") or a.js_contains(r"email")},
        {"id": "password-input", "cat": "structure", "w": 2, "desc": "Has password input",
         "fn": lambda a: a.has_element("input", type="password")},
        {"id": "confirm-input", "cat": "structure", "w": 2, "desc": "Has confirm password input",
         "fn": lambda a: a.count_elements("input", type="password") >= 2 or a.js_contains(r"confirm|repeat|match.*password")},
        {"id": "submit-btn", "cat": "structure", "w": 2, "desc": "Has submit button",
         "fn": lambda a: a.has_element("button", type="submit") or a.has_element_with_text("button", r"(?i)submit|register|sign.?up") or a.has_element("input", type="submit")},
        {"id": "error-display", "cat": "structure", "w": 1, "desc": "Has error message elements",
         "fn": lambda a: a.js_contains(r"error|invalid|message|warning") and a.js_contains(r"(?:innerHTML|textContent|innerText|display)")},
        {"id": "strength-indicator", "cat": "structure", "w": 2, "desc": "Has password strength display",
         "fn": lambda a: a.js_contains(r"(?:strength|strong|medium|weak)") and a.js_contains(r"(?:color|class|style|background)")},
        {"id": "error-style", "cat": "style", "w": 2, "desc": "Has red/error styling",
         "fn": lambda a: a.css_contains(r"(?:red|#[ef][0-9a-f]{1,5}|rgb.*255.*0.*0|error|invalid|danger)")},
        {"id": "success-style", "cat": "style", "w": 1, "desc": "Has green/success styling",
         "fn": lambda a: a.css_contains(r"(?:green|#[0-9a-f]{0,2}[89a-f][0-9a-f]{0,3}|success|valid)")},
        {"id": "responsive", "cat": "style", "w": 1, "desc": "Responsive layout",
         "fn": lambda a: a.css_contains(r"@media|max-width")},
        {"id": "email-regex", "cat": "behavior", "w": 3, "desc": "Has email validation regex",
         "fn": lambda a: a.js_contains(r"@.*\.|email.*(?:regex|pattern|test|match|valid)")},
        {"id": "password-length", "cat": "behavior", "w": 2, "desc": "Checks password length",
         "fn": lambda a: a.js_contains(r"(?:length\s*[<>=]+\s*8|\.{8,}|minlength|min.*8)")},
        {"id": "password-uppercase", "cat": "behavior", "w": 1, "desc": "Checks for uppercase",
         "fn": lambda a: a.js_contains(r"(?:[A-Z]|uppercase|upper)")},
        {"id": "password-number", "cat": "behavior", "w": 1, "desc": "Checks for digit",
         "fn": lambda a: a.js_contains(r"(?:\\d|\[0-9\]|digit|number)")},
        {"id": "password-special", "cat": "behavior", "w": 1, "desc": "Checks for special char",
         "fn": lambda a: a.js_contains(r"(?:special|[!@#$%^&*]|\\W|symbol|[^a-zA-Z0-9])")},
        {"id": "confirm-match", "cat": "behavior", "w": 2, "desc": "Compares password and confirm",
         "fn": lambda a: a.js_contains(r"(?:match|===|!==|confirm|repeat).*(?:password|pass)")},
        {"id": "realtime-validation", "cat": "behavior", "w": 2, "desc": "Validates on input/keyup",
         "fn": lambda a: a.js_contains(r"(?:addEventListener|oninput|onkeyup).*(?:input|keyup|change)") or a.js_contains(r"['\"](?:input|keyup|change)['\"]")},
        {"id": "submit-prevention", "cat": "behavior", "w": 2, "desc": "Prevents invalid submission",
         "fn": lambda a: a.js_contains(r"preventDefault|disabled")},
        {"id": "labels", "cat": "a11y", "w": 1, "desc": "Has labels for inputs",
         "fn": lambda a: a.has_element("label") or a.raw.lower().count("aria-") >= 2},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _quiz_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "question-display", "cat": "structure", "w": 2, "desc": "Has question text area",
         "fn": lambda a: a.js_contains(r"question") and a.js_contains(r"(?:innerHTML|textContent)")},
        {"id": "answer-options", "cat": "structure", "w": 2, "desc": "Has answer option elements",
         "fn": lambda a: a.has_element("input", type="radio") or a.js_contains(r"option|choice|answer") and a.count_elements("button") >= 4 or a.count_elements("div") >= 6},
        {"id": "nav-buttons", "cat": "structure", "w": 2, "desc": "Has next/previous buttons",
         "fn": lambda a: a.js_contains(r"next|prev") and a.has_element("button")},
        {"id": "progress-bar", "cat": "structure", "w": 2, "desc": "Has progress indicator",
         "fn": lambda a: a.js_contains(r"progress|step|current.*of|question.*\d") and (a.css_contains(r"width|progress") or a.has_element("progress"))},
        {"id": "score-display", "cat": "structure", "w": 2, "desc": "Has score/result area",
         "fn": lambda a: a.js_contains(r"score|result|correct")},
        {"id": "restart-btn", "cat": "structure", "w": 1, "desc": "Has restart mechanism",
         "fn": lambda a: a.js_contains(r"restart|retry|reset|play.*again|start.*over")},
        {"id": "selected-highlight", "cat": "style", "w": 2, "desc": "Highlights selected answer",
         "fn": lambda a: a.css_contains(r"(?:selected|active|checked|chosen)") or a.js_contains(r"(?:selected|active|classList|className).*(?:add|toggle)")},
        {"id": "progress-style", "cat": "style", "w": 1, "desc": "Styled progress indicator",
         "fn": lambda a: a.css_contains(r"(?:progress|width.*%|bar)")},
        {"id": "card-layout", "cat": "style", "w": 1, "desc": "Clean card-based UI",
         "fn": lambda a: a.css_contains(r"(?:border-radius|box-shadow|card)")},
        {"id": "question-data", "cat": "behavior", "w": 3, "desc": "Has 5+ questions defined",
         "fn": lambda a: a.js_contains(r"\{.*question.*\}.*\{.*question.*\}.*\{.*question.*\}.*\{.*question.*\}.*\{.*question") or a.raw.count("question") >= 10},
        {"id": "score-tracking", "cat": "behavior", "w": 2, "desc": "Tracks score",
         "fn": lambda a: a.js_contains(r"score\s*[+=]|correct\s*[+=]|(?:score|correct)\s*=\s*(?:score|correct)\s*\+")},
        {"id": "navigation", "cat": "behavior", "w": 2, "desc": "Has question index navigation",
         "fn": lambda a: a.js_contains(r"(?:current|index|questionIndex|questionNum)\s*[+=]")},
        {"id": "answer-selection", "cat": "behavior", "w": 2, "desc": "Has answer selection handler",
         "fn": lambda a: a.js_contains(r"(?:selected|answer|choice)\s*=|addEventListener.*click")},
        {"id": "results-logic", "cat": "behavior", "w": 2, "desc": "Has end/results screen",
         "fn": lambda a: a.js_contains(r"(?:show.*result|display.*score|result.*screen|quiz.*end|finish)")},
        {"id": "restart-logic", "cat": "behavior", "w": 1, "desc": "Has restart function",
         "fn": lambda a: a.js_contains(r"(?:restart|reset|init|start)\s*\(")},
        {"id": "a11y", "cat": "a11y", "w": 1, "desc": "Has accessible controls",
         "fn": lambda a: a.has_element("button") or a.has_element("input", type="radio")},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _markdown_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "textarea", "cat": "structure", "w": 2, "desc": "Has textarea for markdown input",
         "fn": lambda a: a.has_element("textarea")},
        {"id": "preview-pane", "cat": "structure", "w": 2, "desc": "Has preview output container",
         "fn": lambda a: a.js_contains(r"preview|output|rendered|result") and a.js_contains(r"innerHTML")},
        {"id": "side-by-side", "cat": "structure", "w": 2, "desc": "Two-column layout",
         "fn": lambda a: a.css_contains(r"grid-template-columns|(?:flex.*50%|flex.*1\s+1|width.*50%)")},
        {"id": "sample-content", "cat": "structure", "w": 1, "desc": "Has sample markdown content",
         "fn": lambda a: a.raw.count("#") >= 3 and ("**" in a.raw or "__" in a.raw)},
        {"id": "two-column-css", "cat": "style", "w": 2, "desc": "CSS side-by-side split",
         "fn": lambda a: a.css_contains(r"(?:grid|flex)") and a.css_contains(r"(?:50%|1fr\s+1fr|flex:\s*1)")},
        {"id": "code-style", "cat": "style", "w": 1, "desc": "Styled code blocks",
         "fn": lambda a: a.css_contains(r"(?:code|pre).*(?:background|monospace|font-family)") or a.css_contains(r"monospace")},
        {"id": "blockquote-style", "cat": "style", "w": 1, "desc": "Styled blockquotes",
         "fn": lambda a: a.css_contains(r"blockquote.*(?:border|background|padding)") or a.css_contains(r"border-left")},
        {"id": "responsive", "cat": "style", "w": 1, "desc": "Stacks on small screens",
         "fn": lambda a: a.css_contains(r"@media")},
        {"id": "heading-parse", "cat": "behavior", "w": 2, "desc": "Converts # to headings",
         "fn": lambda a: a.js_contains(r"(?:<h[1-6]|replace.*#|heading)")},
        {"id": "bold-parse", "cat": "behavior", "w": 2, "desc": "Converts **text** to bold",
         "fn": lambda a: a.js_contains(r"(?:<(?:strong|b)>|\*\*|__)")},
        {"id": "italic-parse", "cat": "behavior", "w": 2, "desc": "Converts *text* to italic",
         "fn": lambda a: a.js_contains(r"(?:<(?:em|i)>|\*[^*]|_[^_])")},
        {"id": "link-parse", "cat": "behavior", "w": 2, "desc": "Converts [text](url) to links",
         "fn": lambda a: a.js_contains(r"(?:<a\s|href|\[.*\]\(.*\))")},
        {"id": "code-parse", "cat": "behavior", "w": 2, "desc": "Handles backtick code",
         "fn": lambda a: a.js_contains(r"(?:<code|<pre|`|backtick|code\s*block)")},
        {"id": "list-parse", "cat": "behavior", "w": 2, "desc": "Converts - or 1. to lists",
         "fn": lambda a: a.js_contains(r"(?:<[uo]l>|<li>|(?:unordered|ordered).*list)")},
        {"id": "live-update", "cat": "behavior", "w": 2, "desc": "Updates preview on input",
         "fn": lambda a: a.js_contains(r"(?:addEventListener|oninput|onkeyup)") and a.js_contains(r"(?:input|keyup)")},
        {"id": "xss-prevention", "cat": "behavior", "w": 2, "desc": "Sanitizes HTML output",
         "fn": lambda a: (a.js_contains(r"(?:sanitize|escape|encodeURI|textContent|createTextNode)") or
                          a.js_contains(r"replace.*<|&lt;|&gt;|DOMPurify"))},
        {"id": "blockquote-parse", "cat": "behavior", "w": 1, "desc": "Converts > to blockquote",
         "fn": lambda a: a.js_contains(r"(?:<blockquote|>.*blockquote)")},
        {"id": "a11y", "cat": "a11y", "w": 1, "desc": "Has labels or aria attributes",
         "fn": lambda a: a.has_element("label") or a.raw.lower().count("aria-") >= 1},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


def _kanban_checks() -> list[dict]:
    return [
        {"id": "html-valid", "cat": "structure", "w": 1, "desc": "Valid HTML document",
         "fn": lambda a: "<html" in a.raw.lower() or "<!doctype" in a.raw.lower()},
        {"id": "three-columns", "cat": "structure", "w": 3, "desc": "Has 3 columns (To Do/In Progress/Done)",
         "fn": lambda a: (a.raw.lower().count("to do") + a.raw.lower().count("todo") >= 1 and
                          "in progress" in a.raw.lower() and
                          "done" in a.raw.lower())},
        {"id": "card-elements", "cat": "structure", "w": 2, "desc": "Has draggable card elements",
         "fn": lambda a: a.js_contains(r"draggable|card") or a.has_element("div", draggable="true")},
        {"id": "add-input", "cat": "structure", "w": 2, "desc": "Has input for new card titles",
         "fn": lambda a: a.has_element("input") and a.js_contains(r"add|create|new.*card|new.*task")},
        {"id": "add-button", "cat": "structure", "w": 1, "desc": "Has add button",
         "fn": lambda a: a.has_element("button") and a.js_contains(r"add|create")},
        {"id": "delete-btn", "cat": "structure", "w": 2, "desc": "Has delete button on cards",
         "fn": lambda a: a.js_contains(r"delete|remove") and (a.js_contains(r"button|click|\u00d7|&times;|x") or a.raw.count("button") >= 3)},
        {"id": "column-layout", "cat": "style", "w": 2, "desc": "Flexbox/grid column layout",
         "fn": lambda a: a.css_contains(r"(?:display\s*:\s*flex|display\s*:\s*grid)") and a.css_contains(r"(?:column|row|gap|grid-template)")},
        {"id": "card-style", "cat": "style", "w": 1, "desc": "Cards have shadow/border/padding",
         "fn": lambda a: a.css_contains(r"(?:box-shadow|border.*solid|border-radius)") and a.css_contains(r"padding")},
        {"id": "drag-feedback", "cat": "style", "w": 2, "desc": "Visual feedback during drag",
         "fn": lambda a: a.css_contains(r"(?:opacity|transform|border.*dashed|drag)") or a.js_contains(r"opacity|dragover.*class|classList.*drag")},
        {"id": "responsive", "cat": "style", "w": 1, "desc": "Responsive layout",
         "fn": lambda a: a.css_contains(r"@media|min-width|max-width")},
        {"id": "draggable-attr", "cat": "behavior", "w": 2, "desc": "Sets draggable=true",
         "fn": lambda a: a.js_contains(r"draggable\s*=\s*['\"]?true|draggable.*true") or 'draggable="true"' in a.raw or "draggable='true'" in a.raw},
        {"id": "dragstart", "cat": "behavior", "w": 2, "desc": "Has dragstart handler",
         "fn": lambda a: a.js_contains(r"dragstart")},
        {"id": "dragover", "cat": "behavior", "w": 2, "desc": "Has dragover with preventDefault",
         "fn": lambda a: a.js_contains(r"dragover") and a.js_contains(r"preventDefault")},
        {"id": "drop", "cat": "behavior", "w": 2, "desc": "Has drop handler",
         "fn": lambda a: a.js_contains(r"['\"]drop['\"]|ondrop|addEventListener.*drop")},
        {"id": "localstorage-set", "cat": "behavior", "w": 3, "desc": "Saves to localStorage",
         "fn": lambda a: a.js_contains(r"localStorage\s*\.\s*setItem")},
        {"id": "localstorage-get", "cat": "behavior", "w": 3, "desc": "Loads from localStorage",
         "fn": lambda a: a.js_contains(r"localStorage\s*\.\s*getItem")},
        {"id": "add-card", "cat": "behavior", "w": 2, "desc": "Creates new cards",
         "fn": lambda a: a.js_contains(r"(?:add|create|new).*(?:card|task|item)") or a.js_contains(r"(?:push|append|createElement)")},
        {"id": "delete-card", "cat": "behavior", "w": 2, "desc": "Removes cards",
         "fn": lambda a: a.js_contains(r"(?:delete|remove).*(?:card|task|item)") or a.js_contains(r"(?:splice|removeChild|remove\(\))")},
        {"id": "timestamp", "cat": "behavior", "w": 1, "desc": "Cards have timestamps",
         "fn": lambda a: a.js_contains(r"(?:new\s+Date|Date\.now|timestamp|created)")},
        {"id": "inline-edit", "cat": "behavior", "w": 1, "desc": "Supports inline editing",
         "fn": lambda a: a.js_contains(r"(?:contentEditable|contenteditable|edit|dblclick|doubleclick)")},
        {"id": "a11y", "cat": "a11y", "w": 1, "desc": "Has semantic structure",
         "fn": lambda a: a.has_element("h2") or a.has_element("h3") or a.raw.lower().count("aria-") >= 1},
        {"id": "no-external", "cat": "quality", "w": 1, "desc": "Self-contained",
         "fn": lambda a: not a.has_external_deps()},
    ]


_CHECK_REGISTRY = {
    "todo-app": _todo_checks(),
    "calculator": _calculator_checks(),
    "stopwatch": _stopwatch_checks(),
    "form-validator": _form_validator_checks(),
    "quiz-app": _quiz_checks(),
    "markdown-previewer": _markdown_checks(),
    "kanban-board": _kanban_checks(),
}


# ── WebappBenchmark class ───────────────────────────────────────────────────


class WebappBenchmark(Benchmark):
    """Webapp challenges evaluated by static HTML/CSS/JS analysis."""

    def name(self) -> str:
        return "webapp"

    def load_problems(self, start: int = 0, end: int | None = None) -> dict:
        ids = list(WEBAPP_CHALLENGES.keys())
        end = end or len(ids)
        return {k: WEBAPP_CHALLENGES[k] for k in ids[start:end]}

    def format_build_prompt(self, problem: dict) -> str:
        return (
            "You are a SENIOR FRONTEND DEVELOPER. Build a complete, production-quality web application.\n"
            "Output a SINGLE self-contained HTML file with ALL CSS in <style> tags and ALL JavaScript\n"
            "in <script> tags. Do NOT use any external libraries, CDNs, or frameworks.\n"
            "The file must work when opened directly in a browser.\n\n"
            "Output ONLY the HTML code in a ```html code fence. No explanations.\n\n"
            f"APPLICATION: {problem['name']}\n\n"
            f"REQUIREMENTS:\n{problem['description']}\n\n"
            "IMPORTANT:\n"
            "- Include ALL features listed above\n"
            "- Use semantic HTML and ARIA attributes for accessibility\n"
            "- Make the UI responsive (works on mobile and desktop)\n"
            "- Handle edge cases (empty inputs, invalid data, rapid clicks)\n"
            "- Use modern CSS (flexbox/grid) for layout\n"
            "- Write clean, well-organized JavaScript"
        )

    def extract_solution(self, response: str, problem: dict) -> str:
        if not response:
            return ""
        # Try ```html fence
        match = re.search(r"```(?:html)?\s*\n(.*?)```", response, re.DOTALL)
        if match:
            return match.group(1).strip()
        # Try to find full HTML document
        match = re.search(r"(<!DOCTYPE\s+html[\s\S]*</html>)", response, re.IGNORECASE)
        if match:
            return match.group(1).strip()
        match = re.search(r"(<html[\s\S]*</html>)", response, re.IGNORECASE)
        if match:
            return match.group(1).strip()
        # If it starts with <, assume HTML
        stripped = response.strip()
        if stripped.startswith("<"):
            return stripped
        return stripped

    def evaluate_solution(self, problem: dict, code: str) -> tuple[bool, str]:
        if not code or len(code) < 50:
            return False, "empty or too short"

        analyzer = HtmlAnalyzer(code)
        checks = get_checks(problem["id"])

        if not checks:
            return False, "no checks defined"

        total_weight = 0
        passed_weight = 0
        passed_ids = []
        failed_ids = []

        for check in checks:
            w = check["w"]
            total_weight += w
            try:
                result = check["fn"](analyzer)
            except Exception:
                result = False

            if result:
                passed_weight += w
                passed_ids.append(check["id"])
            else:
                failed_ids.append(check["id"])

        score = passed_weight / total_weight if total_weight > 0 else 0
        passed = score >= 0.60  # 60% weighted threshold

        n_passed = len(passed_ids)
        n_total = len(checks)
        detail = f"{n_passed}/{n_total} checks ({score:.0%})"
        if failed_ids:
            detail += f" | missing: {', '.join(failed_ids[:5])}"
            if len(failed_ids) > 5:
                detail += f" +{len(failed_ids)-5} more"

        return passed, detail

    def format_review_prompt(self, problem: dict, code: str) -> str:
        checks = get_checks(problem["id"])
        checks_list = "\n".join(f"  - [{c['cat']}] {c['desc']}" for c in checks)

        return (
            "You are a STRICT FRONTEND CODE REVIEWER. Review this self-contained HTML webapp.\n"
            "Check EVERY criterion below. Be harsh - 8+ means ALL features work correctly.\n\n"
            f"APPLICATION: {problem['name']}\n\n"
            f"REQUIREMENTS:\n{problem['description']}\n\n"
            f"EVALUATION CRITERIA (check each one):\n{checks_list}\n\n"
            "Focus on:\n"
            "1. FUNCTIONALITY: Does every required feature actually work?\n"
            "2. UI/UX: Is the layout clean, responsive, well-spaced?\n"
            "3. EDGE CASES: Empty inputs, rapid clicks, error states?\n"
            "4. ACCESSIBILITY: ARIA labels, semantic HTML, keyboard support?\n"
            "5. CODE QUALITY: Clean JS, organized CSS, no inline styles?\n\n"
            "Respond with ONLY this JSON (no markdown fences, no extra text):\n"
            '{"score": N, "issues": ["issue1", "issue2"], "summary": "brief assessment"}\n\n'
            f"Code to review:\n{code}"
        )

    def format_fix_prompt(self, problem: dict, code: str, score: int, issues: list[str]) -> str:
        issues_text = "\n".join(f"  - {issue}" for issue in issues)
        return (
            "You are a FRONTEND CODE FIXER. The webapp below was reviewed and needs fixes.\n"
            "Fix ALL listed issues. Output the COMPLETE self-contained HTML file.\n"
            "Output ONLY the full HTML in a ```html code fence. No explanations.\n"
            "Do NOT remove any working features while fixing issues.\n\n"
            f"APPLICATION: {problem['name']}\n\n"
            f"REQUIREMENTS:\n{problem['description']}\n\n"
            f"Score: {score}/10\n"
            f"Issues to fix:\n{issues_text}\n\n"
            f"Current code to fix:\n{code}"
        )

    def _get_problem_text(self, problem: dict) -> str:
        return problem.get("description", "")
