"""Task M19 (CR-022): config.js picks mock or live from how the page is opened, and the docs say so."""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.main import app

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "dashboard" / "config.js"
DOCS = ["README.md", "docs/DEPLOY_LOCAL_NGROK.md", "docs/TEAM_MESSAGE.md", "docs/JS_GUIDE.md"]


def _config() -> str:
    return CONFIG.read_text(encoding="utf-8")


def test_config_has_only_the_placeholder_key():
    text = _config()
    assert 'apiKey: "YOUR_API_KEY"' in text
    assert not re.search(r"apiKey:\s*\"(?!YOUR_API_KEY\")[^\"]+\"", text)


def test_config_does_not_hard_code_the_mode():
    """The committed file no longer says apiBase: "mock" as a fixed value."""
    assert not re.search(r"apiBase:\s*\"mock\"\s*,\s*apiKey", _config())
    assert "SHELFWATCH_PICK" in _config()


def test_config_decides_by_protocol_not_by_file_only():
    """srcdoc frames of the smoke pages are about:, so http(s) must be the only live case."""
    text = _config()
    assert re.search(r"https\?", text) or ("http:" in text and "https:" in text)
    assert "sessionStorage" in text and "api" in text


def test_config_is_served_by_the_api():
    with TestClient(app) as client:
        r = client.get("/config.js")
    assert r.status_code == 200 and "YOUR_API_KEY" in r.text


@pytest.mark.parametrize("doc", DOCS)
def test_docs_do_not_say_config_is_fixed_to_mock(doc):
    text = (ROOT / doc).read_text(encoding="utf-8")
    assert "currently sets `apiBase: \"mock\"`" not in text
    assert "Check that [dashboard/config.js](../dashboard/config.js) says `apiBase: \"mock\"`" not in text


def test_readme_and_deploy_guide_explain_the_modes():
    for doc in ("README.md", "docs/DEPLOY_LOCAL_NGROK.md"):
        text = (ROOT / doc).read_text(encoding="utf-8")
        assert "?api=mock" in text, doc
        assert "http://127.0.0.1:8000/" in text, doc
    assert "ALLOWED_ORIGINS" in (ROOT / "docs/DEPLOY_LOCAL_NGROK.md").read_text(encoding="utf-8")


def test_js_guide_and_team_message_explain_the_modes():
    assert "?api=mock" in (ROOT / "docs/JS_GUIDE.md").read_text(encoding="utf-8")
    team = (ROOT / "docs/TEAM_MESSAGE.md").read_text(encoding="utf-8")
    assert "?api=mock" in team and "same address" in team


def test_change_request_022_exists():
    assert re.search(r"^## CR-022:", (ROOT / "CHANGE_REQUESTS.md").read_text(encoding="utf-8"), re.M)
