#!/usr/bin/env bash
# scripts/setup.sh - first-time setup on macOS, Linux (or Git Bash on Windows).
#
# Usage, from any folder:
#   bash scripts/setup.sh
#
# Finds Python 3.11, creates venv/, installs requirements.txt, prints library versions
# and runs the tests. Set SHELFWATCH_PYTHON to the path of a python to choose one.
# An existing venv/ is reused and never deleted.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

REQUIRED="3.11"
WHY="Shelfwatch supports Python 3.11 only: the pinned shap==0.51.0 and holidays==0.109 need 3.11 or newer, and the project is not tested on any other version."

fail() {
    echo "[FAIL] $1" >&2
    exit 1
}

# Prints "major.minor", or nothing when the command is missing or broken.
python_version() {
    "$@" -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>/dev/null | tr -d '\r' || true
}

find_venv_python() {
    if [ -x venv/bin/python ]; then
        echo venv/bin/python
    elif [ -x venv/Scripts/python.exe ] && [[ "${OSTYPE:-}" == msys* || "${OSTYPE:-}" == cygwin* ]]; then
        echo venv/Scripts/python.exe
    fi
}

if [ -e venv ]; then
    VENV_PYTHON="$(find_venv_python)"
    [ -n "$VENV_PYTHON" ] || fail "venv/ exists but has no usable python (broken, or made on another OS). Rename or delete the venv folder, then run this script again."
    HAVE="$(python_version "$VENV_PYTHON")"
    [ "$HAVE" = "$REQUIRED" ] || fail "venv/ uses Python ${HAVE:-unknown (it does not start)}; install Python $REQUIRED, rename or delete the venv folder, then run this script again. $WHY"
    echo "Using the existing venv/ (Python $HAVE)."
else
    if [ -n "${SHELFWATCH_PYTHON:-}" ]; then
        CANDIDATES=("$SHELFWATCH_PYTHON")
    else
        CANDIDATES=(python3.11 python3 python)
    fi
    PYTHON=()
    FOUND=""
    for candidate in "${CANDIDATES[@]}"; do
        version="$(python_version "$candidate")"
        if [ "$version" = "$REQUIRED" ]; then
            PYTHON=("$candidate")
            break
        fi
        [ -z "$version" ] || FOUND="${FOUND:+$FOUND, }$candidate is $version"
    done
    # Git Bash on Windows: the py launcher knows where 3.11 is.
    if [ "${#PYTHON[@]}" -eq 0 ] && [ -z "${SHELFWATCH_PYTHON:-}" ] && [ "$(python_version py -3.11)" = "$REQUIRED" ]; then
        PYTHON=(py -3.11)
    fi
    [ "${#PYTHON[@]}" -gt 0 ] || fail "Python $REQUIRED is required (${FOUND:-no working Python was found}). Install Python $REQUIRED (python.org, brew install python@3.11, or your package manager) and run this script again. $WHY"
    echo "Creating venv/ with Python $REQUIRED ..."
    "${PYTHON[@]}" -m venv venv || fail "Creating the virtual environment failed (Debian/Ubuntu: install python3.11-venv)."
    VENV_PYTHON="$(find_venv_python)"
    [ -n "$VENV_PYTHON" ] || fail "venv/ was created but its python was not found."
fi

echo "Installing requirements.txt ..."
"$VENV_PYTHON" -m pip install -r requirements.txt || fail "pip install failed (see README, Troubleshooting)."

echo
"$VENV_PYTHON" scripts/doctor.py --versions-only || fail "The version check failed."

echo
echo "Running the tests ..."
"$VENV_PYTHON" -m pytest -q || fail "pytest failed."

echo
echo "Setup finished. Next: $VENV_PYTHON scripts/doctor.py"
