"""Tests for dashboard/tests/run_smoke.py. No browser is started here."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "dashboard" / "tests" / "run_smoke.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("run_smoke", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["run_smoke"] = module  # dataclasses look the module up by name
    spec.loader.exec_module(module)
    return module


rs = _load()


def _dom(*results: str, verdict: str = "done") -> str:
    items = "".join(
        f'<li class="anything" data-test="result" data-result="{r}">check <b>{i}</b></li>'
        for i, r in enumerate(results)
    )
    return f'<html><body><h1 data-test="verdict">{verdict}</h1><ul>{items}</ul></body></html>'


def _run(dom: str, code: int | None = 0) -> "rs.BrowserRun":
    return rs.BrowserRun(dom, code, 1.0)


def test_all_passed_page_is_ok() -> None:
    result = rs.evaluate("p", _run(_dom("pass", "pass")))
    assert (result.passed, result.failed, result.status, result.ok) == (2, 0, "ok", True)


def test_failed_check_is_counted_and_named() -> None:
    result = rs.evaluate("p", _run(_dom("pass", "fail")))
    assert (result.passed, result.failed, result.status, result.ok) == (1, 1, "failed", False)
    assert result.failures == ["check 1"]


def test_result_without_a_known_value_counts_as_failed() -> None:
    assert rs.evaluate("p", _run(_dom("pass", ""))).failed == 1


@pytest.mark.parametrize(
    ("run", "status"),
    [
        (_run(_dom("pass"), None), "timeout"),
        (_run(_dom("pass"), 3), "browser exit 3"),
        (_run(_dom("pass", verdict="Running...")), "did not finish"),
        (_run(""), "did not finish"),
        (_run(_dom()), "no checks"),
    ],
)
def test_unfinished_pages_are_not_ok(run: "rs.BrowserRun", status: str) -> None:
    result = rs.evaluate("p", run)
    assert result.status == status
    assert not result.ok


def test_class_names_are_ignored() -> None:
    dom = '<h1 data-test="verdict">done</h1><li class="pass">PASS a</li><li class="fail">FAIL b</li>'
    assert rs.evaluate("p", _run(dom)).status == "no checks"


def test_table_row_results_and_void_tags_are_parsed() -> None:
    dom = (
        '<h1 data-test="verdict">All 1 checks PASS</h1><table><tr data-test="result" data-result="pass">'
        "<td>name<br>x</td><td>PASS</td></tr></table>"
    )
    parser = rs.SmokeParser()
    parser.feed(dom)
    assert parser.checks == [("pass", "name x PASS")]


def test_find_pages_is_sorted_and_filtered(tmp_path: Path) -> None:
    for name in ("b_smoke.html", "a_smoke.html", "api_smoke.js", "notes.html"):
        (tmp_path / name).write_text("")
    assert [p.name for p in rs.find_pages(tmp_path)] == ["a_smoke.html", "b_smoke.html"]
    assert [p.name for p in rs.find_pages(tmp_path, ["b"])] == ["b_smoke.html"]
    with pytest.raises(ValueError, match="zzz"):
        rs.find_pages(tmp_path, ["zzz"])


def test_every_repo_smoke_page_is_found() -> None:
    names = {p.stem for p in rs.find_pages()}
    assert {"analysis_smoke", "api_smoke", "common_smoke", "intelligence_smoke", "inventory_smoke", "ui_smoke", "charts_smoke", "home_smoke", "predict_smoke"} <= names


def test_edge_is_preferred_then_chrome_then_none() -> None:
    env = {"ProgramFiles": "C:/PF"}
    assert rs.find_browser(env, lambda p: True).name == "msedge.exe"
    assert rs.find_browser(env, lambda p: p.name == "chrome.exe").name == "chrome.exe"
    assert rs.find_browser(env, lambda p: False) is None


def test_command_opens_the_file_headless(tmp_path: Path) -> None:
    cmd = rs.browser_command(Path("edge.exe"), tmp_path / "a_smoke.html", tmp_path / "profile")
    assert "--allow-file-access-from-files" in cmd
    assert cmd[-1].startswith("file:///") and cmd[-1].endswith("a_smoke.html#virtual-time")
    assert rs.TIMEOUT_SECONDS == 60


def test_table_lists_every_page_and_the_total() -> None:
    table = rs.format_table([rs.PageResult("a", 2, 0), rs.PageResult("b", 1, 1, "failed")])
    assert table.splitlines()[0].split() == ["page", "passed", "failed", "exit", "status", "seconds"]
    assert table.splitlines()[-1].split()[:4] == ["total", "3", "1", "FAILED"]


@pytest.mark.parametrize(("second", "code"), [("pass", 0), ("fail", 1)])
def test_main_exit_code(
    second: str, code: int, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "a_smoke.html").write_text("")
    (tmp_path / "b_smoke.html").write_text("")
    monkeypatch.setattr(rs, "find_browser", lambda: Path("edge.exe"))
    doms = {"a_smoke": _dom("pass"), "b_smoke": _dom(second)}
    assert rs.main([], tmp_path, lambda browser, page: _run(doms[page.stem])) == code
    assert "b_smoke" in capsys.readouterr().out


def test_main_without_a_browser_or_pages_fails(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rs, "find_browser", lambda: Path("edge.exe"))
    assert rs.main([], tmp_path) == 1
    monkeypatch.setattr(rs, "find_browser", lambda: None)
    assert rs.main([]) == 1
