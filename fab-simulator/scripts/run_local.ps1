# VF-1 fab digital twin - local start script for Windows 11 (Windows PowerShell 5.1 or PowerShell 7+).
# Creates a virtual environment, installs the simulation core, builds the web client
# (if Node.js is available) and starts the server on http://127.0.0.1:8000
#   .\scripts\run_local.ps1 [-Port 8000] [-Speed 600] [-Db "postgresql://user:pass@localhost:5432/fabsim"]
param(
    [int]$Port = 8000,
    [double]$Speed = 600,
    [string]$Db = ""
)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Test-Path ".venv")) {
    Write-Host "Creating Python virtual environment (.venv)..."
    if (Get-Command py -ErrorAction SilentlyContinue) { py -3 -m venv .venv } else { python -m venv .venv }
}
$python = Join-Path ".venv" "Scripts\python.exe"
& $python -m pip install --upgrade pip | Out-Null
& $python -m pip install -e ".[postgres]"

if (-not (Test-Path "web\dist\index.html")) {
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        Write-Host "Building the web client..."
        Push-Location web
        try { npm install; npm run build } finally { Pop-Location }
    } else {
        Write-Warning "Node.js/npm not found - the API will run, but the 3D web UI needs 'npm install; npm run build' in web\"
    }
}

$serveArgs = @("-m", "fabsim", "serve", "--port", "$Port", "--speed", "$Speed")
if ($Db -ne "") { $serveArgs += @("--db", $Db) }
Write-Host "Starting simulation (about 10 s warm-up) - then open http://127.0.0.1:$Port"
& $python @serveArgs
