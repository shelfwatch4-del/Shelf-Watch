"""Tasks F12 and F12b: docs/JS_GUIDE.md still agrees with the code it describes.

Excerpts appear word for word in the files they cite, every cited function exists, and the lists in the guide
(files, script order, concepts, presenters, viva questions) are complete.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "docs" / "JS_GUIDE.md"
CONCEPTS = 17
MAX_LINES = 10
FIND_TASKS = 8
PRESENTERS = 4
TRACES = ["#trace-one-click", "#trace-one-hover", "#trace-one-write"]
CODE_LANGS = {"js", "html"}      # checked against the cited file
OTHER_LANGS = {"bash", "text"}   # searches, commands and diagrams, not excerpts
CITATION = re.compile(
    r"^\*\*Code:\*\* \[(?P<label>[^\]]+)\]\(\.\./(?P<path>[^)]+)\), "
    r"(?:function `(?P<function>\w+)`|inline script in `<head>`)$"
)
# "`one`, `two` in [path](link)": functions named in running text.
NAMED = re.compile(r"(?P<names>`\w+`(?:, `\w+`)*) in \[(?P<path>[\w/.-]+\.(?:js|py))\]\((?P<link>[^)]+)\)")
# What "no HTML-writing code" means. The guide's search command looks for the same things.
HTML_WRITING = re.compile(
    r"innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|DOMParser|srcdoc|\beval *\(|new Function|"
    r"document\.write|set(?:Timeout|Interval)\(\s*[\"'`]|<[a-zA-Z][\w-]*\s(?:[^<>]*\s)?on[a-z]+\s*=|setAttribute\(\s*[\"']on"
)
# Strings and regular expression literals are matched so that "//" inside them is not taken for a comment.
JS_TOKEN = re.compile(
    r"(?P<comment>//[^\n]*|/\*.*?\*/)"
    r"|(?P<string>\"(?:\\.|[^\"\\\n])*\"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)"
    r"|(?P<regex>(?:(?<=[(,=:\[!&|?{};])|(?<=\breturn))[ \t]*/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\[\n])+/)",
    re.S,
)


def _read(path):
    """Text with LF line endings, so a CRLF checkout compares equal."""
    return path.read_bytes().decode("utf-8").replace("\r\n", "\n")


def _fences(text):
    """(language, body, nearest non-blank line above, concept number or None) for every code fence."""
    found, above, concept, opened = [], "", None, None
    for line in text.split("\n"):
        if opened:
            if line == "```":
                found.append((opened[0], "\n".join(opened[1]), opened[2], concept))
                opened, above = None, line
            else:
                opened[1].append(line)
        elif line.lstrip().startswith(("```", "~~~")):
            opened = (line.lstrip()[3:].strip(), [], above)
        elif line.strip():
            above = line
            if line.startswith("## "):
                number = re.match(r"## (\d+)\. ", line)
                concept = int(number.group(1)) if number else None
    assert opened is None, "a code fence is never closed"
    return found


TEXT = _read(GUIDE) if GUIDE.exists() else ""
FENCES = _fences(TEXT)
EXCERPTS = [f for f in FENCES if f[0] in CODE_LANGS]


def _section(title):
    """The body of the "## title" section."""
    found = re.search(rf"^## {re.escape(title)}\n(.*?)(?=^## |\Z)", TEXT, re.M | re.S)
    assert found, f"no section called {title}"
    return found.group(1)


def _rows(body):
    """The cells of each table row, without the header and the rule under it."""
    return [[c.strip() for c in line.strip("|").split("|")] for line in body.split("\n") if line.startswith("|")][2:]


def _without_js_comments(source):
    return JS_TOKEN.sub(lambda m: " " if m["comment"] else m[0], source)


def _without_comments(path, source):
    """The file's code only. In a page, JavaScript comments are removed inside <script> and CSS ones inside <style>."""
    if path.suffix == ".js":
        return _without_js_comments(source)
    source = re.sub(r"<!--.*?-->", " ", source, flags=re.S)
    source = re.sub(r"(<script[^>]*>)(.*?)(</script>)", lambda m: m[1] + _without_js_comments(m[2]) + m[3], source, flags=re.S)
    return re.sub(r"(<style[^>]*>)(.*?)(</style>)", lambda m: m[1] + re.sub(r"/\*.*?\*/", " ", m[2], flags=re.S) + m[3], source, flags=re.S)


def _product_files(root):
    dashboard = root / "dashboard"
    return sorted(dashboard.glob("js/*.js")) + sorted(dashboard.glob("*.js")) + sorted(dashboard.glob("*.html"))


def _html_writes(root):
    """"file: match" for every piece of HTML-writing code in the product files under root."""
    return [
        f"{path.name}: {match.group(0)}"
        for path in _product_files(root)
        for match in HTML_WRITING.finditer(_without_comments(path, _read(path)))
    ]


def test_every_concept_section_has_an_excerpt():
    numbers = [int(n) for n in re.findall(r"^## (\d+)\. ", TEXT, re.M)]
    assert numbers == list(range(1, CONCEPTS + 1))
    with_code = {concept for lang, _, _, concept in EXCERPTS if lang == "js" and concept}
    assert with_code == set(numbers)


def test_no_fence_escapes_the_check():
    unknown = [lang for lang, *_ in FENCES if lang not in CODE_LANGS | OTHER_LANGS]
    assert not unknown, f"code fences in unchecked languages: {unknown}"


@pytest.mark.parametrize(
    "lang, body, above",
    [f[:3] for f in EXCERPTS],
    ids=[f"{i}-{f[0]}" for i, f in enumerate(EXCERPTS, 1)],
)
def test_excerpt_matches_the_cited_file(lang, body, above):
    cite = CITATION.match(above)
    assert cite, f"no citation line directly above this excerpt:\n{body}"
    path, function = cite["path"], cite["function"]
    assert cite["label"] == path, "the link text and the link target differ"
    if lang == "js":
        assert re.fullmatch(r"dashboard/js/[\w-]+\.js", path), f"not a product script: {path}"
        assert function, "a js citation names a function"
    else:
        assert re.fullmatch(r"dashboard/[\w-]+\.html", path), f"not a dashboard page: {path}"
        assert not function, "an html citation names no function"
    assert (ROOT / path).is_file(), f"cited file is missing: {path}"

    assert body.strip(), "empty excerpt"
    assert len(body.split("\n")) <= MAX_LINES, f"more than {MAX_LINES} lines:\n{body}"
    source = "\n" + _read(ROOT / path) + "\n"
    start = source.find("\n" + body + "\n")  # whole lines, indentation included
    assert start >= 0, f"excerpt is not in {path} word for word:\n{body}"
    if function:
        defined = re.search(rf"\bfunction\s+{function}\s*\(", source)
        assert defined, f"function {function} is not defined in {path}"
        assert defined.start() <= start + len(body) + 1, f"function {function} comes after the excerpt"


def test_every_function_named_with_a_file_is_defined_there():
    found = list(NAMED.finditer(TEXT))
    assert found, "no function citations found"
    wrong = []
    for cite in found:
        target = (GUIDE.parent / cite["link"]).resolve()
        if target != (ROOT / cite["path"]).resolve() or not target.is_file():
            wrong.append(f"bad link: {cite[0]}")
            continue
        keyword = "def" if target.suffix == ".py" else "function"
        source = _without_comments(target, _read(target)) if target.suffix == ".js" else _read(target)
        wrong += [
            f"{name} is not defined in {cite['path']}"
            for name in re.findall(r"`(\w+)`", cite["names"])
            if not re.search(rf"\b{keyword}\s+{name}\s*\(", source)
        ]
    assert not wrong, "\n".join(wrong)


def test_find_it_has_eight_tasks_each_answered_by_file_and_function():
    tasks = re.findall(r"^\d+\. (Find .*)$", _section("Find it in the code"), re.M)
    assert len(tasks) == FIND_TASKS
    for task in tasks:
        answer = task.partition("**Answer:** ")[2]
        cite = NAMED.fullmatch(answer)
        assert cite and cite["path"].startswith("dashboard/js/"), f"not a file and function: {task}"


@pytest.mark.parametrize("number", range(1, CONCEPTS + 1))
def test_each_concept_has_why_and_a_follow_up(number):
    found = re.search(rf"^## {number}\. .*?(?=^## )", TEXT, re.M | re.S)
    assert found, f"section {number} is missing"
    body = found.group(0)
    for label, times in [("Why we did it this way", 1), ("Viva question", 1), ("Follow-up question", 1),
                         ("Model answer", 2), ("Common wrong answer", 1)]:
        assert len(re.findall(rf"^\*\*{label}:\*\* \S", body, re.M)) == times, f"section {number}: {label}"


def test_the_file_list_covers_every_script():
    listed = re.findall(r"^\| \[([\w.]+\.js)\]\(\.\./dashboard/", _section("How the dashboard fits together"), re.M)
    real = ["config.js"] + [p.name for p in (ROOT / "dashboard" / "js").glob("*.js")]
    assert sorted(listed) == sorted(real)


def test_the_script_order_matches_every_page():
    order = re.search(r"```text\n(config\.js -> .*?) -> the page file\n```", _section("How the dashboard fits together"))
    assert order, "no script order diagram"
    shared = order.group(1).split(" -> ")
    for page in ["index", "predict", "intelligence", "inventory", "analysis"]:
        loaded = re.findall(r'<script src="([^"]+)"></script>', _read(ROOT / "dashboard" / f"{page}.html"))
        own = "js/home.js" if page == "index" else f"js/{page}.js"
        assert loaded == shared + [own], page


def test_the_cheat_sheet_has_one_line_per_concept():
    lines = re.findall(r"^(\d+)\. \*\*", _section("Cheat sheet"), re.M)
    assert [int(n) for n in lines] == list(range(1, CONCEPTS + 1))


def test_the_presenters_share_every_concept_and_trace():
    rows = _rows(_section("Who presents what"))
    assert len(rows) == PRESENTERS
    assert all(row[1] == "" for row in rows), "the name column is left blank"
    concepts = sorted(int(n) for row in rows for n in re.findall(r"\d+", row[3]))
    assert concepts == list(range(1, CONCEPTS + 1))
    parts = re.findall(r"\((#[\w-]+)\)", " ".join(row[2] for row in rows))
    assert sorted(parts) == sorted(TRACES + ["#five-minute-live-demo"])


def test_the_viva_list_repeats_every_viva_question():
    listed = re.findall(r"^\d+\. \[[^\]]+\]\(#[\w-]+\): (.+)$", _section("All viva questions"), re.M)
    asked = re.findall(r"^\*\*Viva question:\*\* (.+)$", TEXT, re.M)
    assert len(asked) == CONCEPTS + 1  # one per concept, and the write trace
    assert listed == asked


def test_links_inside_the_guide_lead_to_a_heading():
    headings = re.findall(r"^#{2,3} (.+)$", TEXT, re.M)
    anchors = {re.sub(r"[^\w\- ]", "", h.lower()).replace(" ", "-") for h in headings}
    missing = sorted(set(re.findall(r"\]\(#([^)]+)\)", TEXT)) - anchors)
    assert not missing, f"no heading for: {missing}"


def test_demo_breakpoints_are_lines_of_the_named_functions():
    demo = _section("Five-minute live demo")
    quoted = re.findall(r"function `(\w+)`\n```js\n", demo)
    assert quoted == ["buildWall", "start", "scanner"]  # the excerpt test checks the lines themselves


def test_the_product_has_no_html_writing_code():
    names = {p.name for p in _product_files(ROOT)}
    assert {"api.js", "config.js", "index.html"} <= names, "the product files were not found"
    assert not _html_writes(ROOT)


@pytest.mark.parametrize("name, source", [
    ("a.js", "// never use innerHTML here\n"),
    ("a.js", "/* innerHTML, eval( and\n   document.write are banned */\nvar x = 1;\n"),
    ("a.js", 'var u = "https://example.test"; // innerHTML\n'),
    ("a.html", "<!-- innerHTML --><script>\n// eval(\n</script><style>/* outerHTML */</style>\n"),
    ("a.js", "for (var i = 0; i<n; i++) {} var once = true;\n"),
])
def test_a_comment_is_not_html_writing_code(name, source):
    assert not HTML_WRITING.search(_without_comments(Path(name), source))


@pytest.mark.parametrize("name, source", [
    ("a.js", "node.innerHTML = data;\n"),
    ("a.js", 'var u = "https://example.test"; node.innerHTML = data;\n'),
    ("a.js", 'var re = /\\/*$/; node.outerHTML = data; /* end */\n'),
    ("a.js", 's.replace(/"/g, ""); eval(s); // "\n'),
    ("a.html", '<button onclick="go()">Go</button>\n'),
    ("a.html", "<script>\ndocument.write(x)\n</script>\n"),
    ("a.html", '<img src="a.png" alt="" onerror = "go()">\n'),
])
def test_real_html_writing_code_is_found(name, source):
    assert HTML_WRITING.search(_without_comments(Path(name), source))
