# scripts/setup.ps1 - first-time setup on Windows (PowerShell 5.1 or newer).
#
# Usage, from any folder:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
#
# Finds Python 3.11, creates venv\, installs requirements.txt, prints library versions
# and runs the tests. Set SHELFWATCH_PYTHON to the full path of a python.exe to choose one.
# An existing venv\ is reused and never deleted.

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

$Required = "3.11"
$Why = "Shelfwatch supports Python 3.11 only: the pinned shap==0.51.0 and holidays==0.109 " +
       "need 3.11 or newer, and the project is not tested on any other version."

function Get-PythonVersion {
    param([string]$Exe, [string[]]$PreArgs = @())
    # A missing command or the Microsoft Store placeholder must not stop the script.
    $ErrorActionPreference = "Continue"
    if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $null }
    $out = & $Exe @PreArgs -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return "$out".Trim()
}

function Stop-Setup {
    param([string]$Message)
    Write-Host "[FAIL] $Message" -ForegroundColor Red
    exit 1
}

function Assert-LastExit {
    param([string]$Step)
    if ($LASTEXITCODE -ne 0) { Stop-Setup "$Step failed (exit code $LASTEXITCODE)." }
}

$venvPython = Join-Path "venv" (Join-Path "Scripts" "python.exe")

if (Test-Path -LiteralPath "venv") {
    if (-not (Test-Path -LiteralPath $venvPython)) {
        Stop-Setup ("venv\ exists but has no Scripts\python.exe (broken, or made on another OS). " +
                    "Rename or delete the venv folder, then run this script again.")
    }
    $have = Get-PythonVersion $venvPython
    if ($have -ne $Required) {
        if (-not $have) { $have = "unknown (it does not start)" }
        Stop-Setup ("venv\ uses Python $have; install Python $Required, rename or delete the venv " +
                    "folder, then run this script again. $Why")
    }
    Write-Host "Using the existing venv\ (Python $have)."
} else {
    if ($env:SHELFWATCH_PYTHON) {
        $candidates = @(, @($env:SHELFWATCH_PYTHON))
    } else {
        $candidates = @(@("py", "-3.11"), @("python"), @("python3"))
    }
    $python = $null
    $found = @()
    foreach ($c in $candidates) {
        $exe = $c[0]
        $preArgs = @($c | Select-Object -Skip 1)
        $version = Get-PythonVersion $exe $preArgs
        if ($version -eq $Required) {
            $python = $exe
            $pythonArgs = $preArgs
            break
        }
        if ($version) { $found += "$exe is $version" }
    }
    if (-not $python) {
        $seen = "no working Python was found"
        if ($found.Count -gt 0) { $seen = $found -join ", " }
        Stop-Setup ("Python $Required is required ($seen). Install Python $Required from " +
                    "https://www.python.org/downloads/ and run this script again. $Why")
    }
    Write-Host "Creating venv\ with Python $Required ..."
    & $python @pythonArgs -m venv venv
    Assert-LastExit "Creating the virtual environment"
}

Write-Host "Installing requirements.txt ..."
& $venvPython -m pip install -r requirements.txt
Assert-LastExit "pip install (see README, Troubleshooting)"

Write-Host ""
& $venvPython (Join-Path "scripts" "doctor.py") --versions-only
Assert-LastExit "The version check"

Write-Host ""
Write-Host "Running the tests ..."
& $venvPython -m pytest -q
Assert-LastExit "pytest"

Write-Host ""
Write-Host "Setup finished. Next: venv\Scripts\python.exe scripts\doctor.py"
exit 0
