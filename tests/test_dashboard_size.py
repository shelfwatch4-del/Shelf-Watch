"""scripts/dashboard_size.py measures the dashboard as NFR-12 describes, and the real dashboard is within it."""

import gzip
import importlib.util
import random
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    "index.html": b"<p>shelf</p>\n<p>watch</p>\n",  # 26 bytes
    "config.js": b"var mock = true;\n",             # 17 bytes
    "css/base.css": b"body {\n  margin: 0;\n}\n",   # 22 bytes
    "js/ui.js": b"var a = 1;\nvar b = 2;\n",        # 22 bytes
}


def _load():
    spec = importlib.util.spec_from_file_location("dashboard_size", ROOT / "scripts" / "dashboard_size.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


size = _load()


def _write(folder, files):
    for name, data in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return folder


def _gzip_size(data):
    return len(gzip.compress(data, compresslevel=9, mtime=0))


def test_a_small_folder_gives_known_results(tmp_path, capsys):
    rows = size.measure(_write(tmp_path, FILES))
    assert [(name, raw) for name, raw, _ in rows] == [
        ("config.js", 17), ("css/base.css", 22), ("index.html", 26), ("js/ui.js", 22)]
    assert [packed for _, _, packed in rows] == [_gzip_size(FILES[name]) for name, _, _ in rows]
    raw, packed = size.totals(rows)
    assert raw == 87
    assert packed == sum(map(_gzip_size, FILES.values()))
    assert packed != _gzip_size(b"".join(FILES.values())), "files are compressed one by one"

    assert size.main([str(tmp_path)]) == 0
    out = capsys.readouterr().out
    assert all(name in out for name in FILES)
    assert f"headroom {size.RAW_LIMIT - raw:,}" in out
    assert f"headroom {size.GZIP_LIMIT - packed:,}" in out
    assert "OVER" not in out


def test_crlf_and_lf_give_the_same_numbers(tmp_path):
    lf = _write(tmp_path / "lf", FILES)
    crlf = _write(tmp_path / "crlf", {name: data.replace(b"\n", b"\r\n") for name, data in FILES.items()})
    assert size.measure(crlf) == size.measure(lf)


def test_what_the_product_does_not_ship_is_ignored(tmp_path):
    folder = _write(tmp_path, FILES)
    expected = size.measure(folder)
    _write(folder, {name: b"x\n" for name in [
        "design-kit.html", "tests/smoke.html", "tests/smoke.js", "prototype/old.html", "fonts/fonts.css",
        "mock/data.js", "mock/deep/er.js", "DESIGN.md", "js/.gitkeep",
    ]})
    assert size.measure(folder) == expected


@pytest.mark.parametrize("extra, code", [(0, 0), (1, 1)])
def test_the_raw_limit_is_inclusive(tmp_path, capsys, extra, code):
    _write(tmp_path, {"big.js": b"a" * (size.RAW_LIMIT + extra)})
    assert size.main([str(tmp_path)]) == code
    assert ("OVER" in capsys.readouterr().out) == bool(code)


def test_the_gzip_limit_alone_fails(tmp_path, capsys):
    data = random.Random(12).randbytes(size.GZIP_LIMIT + 5_000).replace(b"\r", b"a")  # does not compress
    assert len(data) < size.RAW_LIMIT and _gzip_size(data) > size.GZIP_LIMIT
    _write(tmp_path, {"big.js": data})
    assert size.main([str(tmp_path)]) == 1
    over = [line for line in capsys.readouterr().out.split("\n") if line.endswith("OVER")]
    assert len(over) == 1 and over[0].startswith("Gzip:")


def test_nothing_to_measure_does_not_pass(tmp_path):
    assert size.main([str(tmp_path)]) == 2
    assert size.main([str(tmp_path / "missing")]) == 2


@pytest.mark.parametrize("version, zlib_version, warned", [
    ((3, 11, 9), "1.3.1", False),
    ((3, 14, 3), "1.3.1", True),
    ((3, 10, 0), "1.3.1", True),
    ((3, 11, 9), "1.3.1.zlib-ng", True),
    ((3, 11, 9), "1.3.1.Zlib-NG", True),
])
def test_warning_for_a_python_that_may_compress_differently(
        tmp_path, capsys, monkeypatch, version, zlib_version, warned):
    _write(tmp_path, FILES)
    monkeypatch.setattr(size.sys, "version_info", version)
    monkeypatch.setattr(size.zlib, "ZLIB_VERSION", zlib_version)
    assert size.main([str(tmp_path)]) == 0
    err = capsys.readouterr().err
    assert ("WARNING" in err) == warned
    assert ("gzip size can differ from the project's figures" in err) == warned


def test_the_real_dashboard_is_within_the_limits():
    rows = size.measure(ROOT / "dashboard")
    assert rows, "no dashboard files found"
    raw, packed = size.totals(rows)
    assert raw <= size.RAW_LIMIT and packed <= size.GZIP_LIMIT, (
        f"dashboard is {raw:,} raw (limit {size.RAW_LIMIT:,}) and {packed:,} gzip (limit {size.GZIP_LIMIT:,})")
