"""Run every dashboard smoke page in headless Edge or Chrome and print a result table.

Usage (from the project root):

    venv\\Scripts\\python.exe dashboard\\tests\\run_smoke.py [name ...]

With no names, every ``*_smoke.html`` next to this file is run. Pages are opened from ``file://`` in
mock mode, so no server is needed. Results are read from the ``data-test`` hooks of each page, never
from class names. The exit code is 1 if any check failed or any page timed out or did not finish.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Mapping, Sequence

TESTS_DIR = Path(__file__).resolve().parent
TIMEOUT_SECONDS = 60
VIRTUAL_TIME_BUDGET_MS = 40_000  # the page's own timers are fast-forwarded up to this long
# Added to each page address, so a page knows that frames are not promised (see motion_smoke.html).
VIRTUAL_TIME_MARK = "#virtual-time"
RUNNING_TEXT = "Running..."
VOID_TAGS = frozenset(
    "area base br col embed hr img input link meta source track wbr".split()
)


@dataclass
class BrowserRun:
    """What one browser launch produced."""

    dom: str
    exit_code: int | None  # None when the browser was stopped at the time limit
    seconds: float


@dataclass
class PageResult:
    """Outcome of one smoke page."""

    page: str
    passed: int = 0
    failed: int = 0
    status: str = "ok"
    seconds: float = 0.0
    failures: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        """True only when the page finished, ran at least one check and none failed."""
        return self.status == "ok"


class SmokeParser(HTMLParser):
    """Collects the verdict text and the checks of a smoke page from its data-test hooks."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.checks: list[tuple[str, str]] = []  # (pass or fail, text)
        self.verdict: str | None = None
        self._kind: str | None = None
        self._result = ""
        self._depth = 0
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        """Start capturing at a hooked element and track nesting inside it."""
        if self._kind:
            if tag not in VOID_TAGS:
                self._depth += 1
            return
        values = dict(attrs)
        hook = values.get("data-test")
        if hook in ("verdict", "result"):
            self._kind, self._depth, self._text = hook, 1, []
            self._result = values.get("data-result") or ""

    def handle_endtag(self, tag: str) -> None:
        """Store the captured element when it closes."""
        if not self._kind or tag in VOID_TAGS:
            return
        self._depth -= 1
        if self._depth:
            return
        text = " ".join(" ".join(self._text).split())
        if self._kind == "verdict":
            self.verdict = text
        else:
            self.checks.append((self._result, text))
        self._kind = None

    def handle_data(self, data: str) -> None:
        """Collect text inside a captured element."""
        if self._kind:
            self._text.append(data)


def find_browser(
    env: Mapping[str, str] = os.environ, exists: Callable[[Path], bool] = Path.is_file
) -> Path | None:
    """Return the installed Edge, else Chrome, else None."""
    roots = [env.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for relative in (
        "Microsoft/Edge/Application/msedge.exe",
        "Google/Chrome/Application/chrome.exe",
    ):
        for root in roots:
            if root and exists(Path(root) / relative):
                return Path(root) / relative
    return None


def find_pages(folder: Path = TESTS_DIR, names: Sequence[str] = ()) -> list[Path]:
    """Return the smoke pages in ``folder``, sorted; ``names`` ("api") limits them."""
    pages = sorted(folder.glob("*_smoke.html"))
    if not names:
        return pages
    known = {p.name.removesuffix("_smoke.html"): p for p in pages}
    unknown = [n for n in names if n not in known]
    if unknown:
        raise ValueError(
            f"Unknown smoke page: {', '.join(unknown)}. Known: {', '.join(known)}"
        )
    return [known[n] for n in names]


def browser_command(browser: Path, page: Path, profile: Path) -> list[str]:
    """Build the headless command line for one page."""
    return [
        str(browser),
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--allow-file-access-from-files",
        f"--user-data-dir={profile}",
        f"--virtual-time-budget={VIRTUAL_TIME_BUDGET_MS}",
        "--window-size=1200,900",
        "--dump-dom",
        page.resolve().as_uri() + VIRTUAL_TIME_MARK,
    ]


def stop_tree(process: subprocess.Popen[bytes]) -> None:
    """Stop the browser this script started, with its child processes."""
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(process.pid)],
            capture_output=True,
            check=False,
        )
    else:
        process.kill()
    process.wait()


def run_browser(browser: Path, page: Path, timeout: float = TIMEOUT_SECONDS) -> BrowserRun:
    """Open one page and return its final DOM; the browser is stopped at ``timeout``."""
    # The DOM goes to a file, not a pipe: a child process holding a pipe open would block past the limit.
    with tempfile.TemporaryDirectory(
        prefix="shelfwatch-smoke-", ignore_cleanup_errors=True
    ) as tmp:
        dom_file = Path(tmp) / "dom.html"
        start = time.monotonic()
        with dom_file.open("wb") as out:
            process = subprocess.Popen(
                browser_command(browser, page, Path(tmp) / "profile"),
                stdout=out,
                stderr=subprocess.DEVNULL,
            )
            try:
                code: int | None = process.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                stop_tree(process)
                code = None
            except BaseException:
                stop_tree(process)
                raise
        seconds = time.monotonic() - start
        return BrowserRun(dom_file.read_text("utf-8", errors="replace"), code, seconds)


def evaluate(page: str, run: BrowserRun) -> PageResult:
    """Turn a browser run into a page result."""
    parser = SmokeParser()
    parser.feed(run.dom)
    parser.close()
    # Anything that is not an explicit pass counts as a failure.
    failures = [text for result, text in parser.checks if result != "pass"]
    result = PageResult(
        page, len(parser.checks) - len(failures), len(failures), "ok", run.seconds, failures
    )
    if run.exit_code is None:
        result.status = "timeout"
    elif run.exit_code != 0:
        result.status = f"browser exit {run.exit_code}"
    elif parser.verdict in (None, "", RUNNING_TEXT):
        result.status = "did not finish"
    elif failures:
        result.status = "failed"
    elif not parser.checks:
        result.status = "no checks"
    return result


def format_table(results: Sequence[PageResult]) -> str:
    """Format the results as a plain text table with a total row."""
    rows = [("page", "passed", "failed", "exit status", "seconds")]
    rows += [
        (r.page, str(r.passed), str(r.failed), r.status, f"{r.seconds:.1f}") for r in results
    ]
    rows.append(
        (
            "total",
            str(sum(r.passed for r in results)),
            str(sum(r.failed for r in results)),
            "ok" if results and all(r.ok for r in results) else "FAILED",
            f"{sum(r.seconds for r in results):.1f}",
        )
    )
    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]))]
    right = {1, 2, 4}
    lines = [
        "  ".join(c.rjust(w) if i in right else c.ljust(w) for i, (c, w) in enumerate(zip(row, widths)))
        for row in rows
    ]
    rule = "  ".join("-" * w for w in widths)
    return "\n".join([lines[0], rule, *lines[1:-1], rule, lines[-1]])


def main(
    argv: Sequence[str] | None = None,
    folder: Path = TESTS_DIR,
    run: Callable[[Path, Path], BrowserRun] = run_browser,
) -> int:
    """Run the pages, print the report and return the exit code."""
    names = list(sys.argv[1:] if argv is None else argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    browser = find_browser()
    if browser is None:
        print("Neither Edge nor Chrome was found in the standard install folders.")
        return 1
    try:
        pages = find_pages(folder, names)
    except ValueError as error:
        print(error)
        return 1
    if not pages:
        print(f"No *_smoke.html pages in {folder}.")
        return 1
    print(f"Browser: {browser}")
    results: list[PageResult] = []
    for page in pages:
        result = evaluate(page.stem, run(browser, page))
        results.append(result)
        for text in result.failures:
            print(f"  {result.page}: {text}", flush=True)
    print(format_table(results), flush=True)
    return 0 if all(r.ok for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
