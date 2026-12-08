# Start Spotlight for local use on native Windows: API (:8001) + React dashboard (:5173).
# Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
# Press Enter in this window to stop both servers.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "-> API:       http://localhost:8001"
$api = Start-Process -PassThru python -ArgumentList "-m","uvicorn","api:app","--host","127.0.0.1","--port","8001"

if (Test-Path "frontend/node_modules") {
    Write-Host "-> Dashboard: http://localhost:5173  (React)"
    $web = Start-Process -PassThru -WorkingDirectory "frontend" npm -ArgumentList "run","dev"
} else {
    Write-Host "frontend/node_modules not found - run 'cd frontend; npm install' for the React UI. Using Streamlit instead."
    Write-Host "-> Dashboard: http://localhost:8501  (Streamlit fallback)"
    $web = Start-Process -PassThru python -ArgumentList "-m","streamlit","run","app.py","--server.port","8501"
}

Write-Host ""
Write-Host "Press Enter to stop both servers..."
[void](Read-Host)
foreach ($p in @($api, $web)) {
    if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
}
