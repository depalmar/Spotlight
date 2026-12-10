# Start Spotlight for local use on native Windows: API (:8001) + React dashboard (:5173).
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
# Press Enter in this window to stop both servers.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

# Pick a Python interpreter: the project venv first (uv or python -m venv),
# then the py launcher, then python on PATH.
$python = $null
$pyArgs = @()
if (Test-Path ".venv\Scripts\python.exe") {
    $python = (Resolve-Path ".venv\Scripts\python.exe").Path
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
    $python = "py"; $pyArgs = @("-3")
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    $python = "python"
} else {
    Write-Host "Python not found. Install Python 3.10+, then create a venv:" -ForegroundColor Red
    Write-Host "  uv venv; uv pip install -r requirements.txt   (or: python -m venv .venv; .venv\Scripts\pip install -r requirements.txt)"
    exit 1
}
Write-Host "Using Python: $python $($pyArgs -join ' ')"

# Fail early with a clear message if the dependencies are not installed.
& $python @pyArgs -c "import fastapi, uvicorn" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Python dependencies are missing. Run:  $python $($pyArgs -join ' ') -m pip install -r requirements.txt  (or uv pip install -r requirements.txt)" -ForegroundColor Red
    exit 1
}

Write-Host "-> API:       http://localhost:8001"
$api = Start-Process -PassThru $python -ArgumentList ($pyArgs + @("-m","uvicorn","api:app","--host","127.0.0.1","--port","8001","--no-proxy-headers"))

if (Test-Path "frontend/node_modules") {
    Write-Host "-> Dashboard: http://localhost:5173  (React)"
    # npm is a .cmd shim on Windows; start it through cmd so it resolves reliably.
    $web = Start-Process -PassThru -WorkingDirectory "frontend" "cmd.exe" -ArgumentList "/c","npm","run","dev"
} else {
    Write-Host "frontend/node_modules not found - run 'cd frontend; npm ci' for the React UI. Using Streamlit instead."
    Write-Host "-> Dashboard: http://localhost:8501  (Streamlit fallback)"
    # Loopback only unless STREAMLIT_HOST says otherwise (see SECURITY.md before changing it).
    $streamlitHost = if ($env:STREAMLIT_HOST) { $env:STREAMLIT_HOST } else { "127.0.0.1" }
    $web = Start-Process -PassThru $python -ArgumentList ($pyArgs + @("-m","streamlit","run","app.py","--server.port","8501","--server.address",$streamlitHost))
}

Write-Host ""
Write-Host "Press Enter to stop both servers..."
[void](Read-Host)
foreach ($p in @($api, $web)) {
    if ($p -and -not $p.HasExited) {
        # /T kills the whole tree (cmd -> npm -> node/vite), not just the parent.
        & taskkill.exe /PID $p.Id /T /F *> $null
    }
}
Write-Host "Stopped."
