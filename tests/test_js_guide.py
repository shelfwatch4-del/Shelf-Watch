"""Task F12: every excerpt in docs/JS_GUIDE.md still appears word for word in the file it cites."""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "docs" / "JS_GUIDE.md"
CONCEPTS = 17
MAX_LINES = 10
CODE_LANGS = {"js", "html"}      # checked against the cited file
OTHER_LANGS = {"bash", "text"}   # searches, not excerpts
CITATION = re.compile(
    r"^\*\*Code:\*\* \[(?P<label>[^\]]+)\]\(\.\./(?P<path>[^)]+)\), "
    r"(?:function `(?P<function>\w+)`|inline script in `<head>`)$"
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


FENCES = _fences(_read(GUIDE)) if GUIDE.exists() else []
EXCERPTS = [f for f in FENCES if f[0] in CODE_LANGS]


def test_every_concept_section_has_an_excerpt():
    text = _read(GUIDE)
    numbers = [int(n) for n in re.findall(r"^## (\d+)\. ", text, re.M)]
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
