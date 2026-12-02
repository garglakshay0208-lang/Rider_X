$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Ensure MSYS2 UCRT64 runtime DLLs are on PATH for riderx_server.exe
$env:PATH = "C:\msys64\ucrt64\bin;" + $env:PATH
$env:RIDERX_PG_DSN = "host=127.0.0.1 port=5432 dbname=riderx_hunt user=postgres connect_timeout=5"
$env:RIDERX_AI_URL = "http://127.0.0.1:8011"
$env:RIDERX_PORT = "8085"
$env:AI_SERVICE_PORT = "8011"

Write-Host "[1/3] Starting Python FastAPI AI Route Intelligence Service on :8011..."
$aiProc = Start-Process -FilePath "python" `
    -ArgumentList "main.py" `
    -WorkingDirectory (Join-Path $root "ai-service") `
    -RedirectStandardOutput (Join-Path $logDir "ai-service.out.log") `
    -RedirectStandardError (Join-Path $logDir "ai-service.err.log") `
    -WindowStyle Hidden -PassThru

Write-Host "[2/3] Starting C++20 Crow Backend Server on :8085..."
$cppExe = Join-Path $root "backend-cpp\build\riderx_server.exe"
$cppProc = Start-Process -FilePath $cppExe `
    -WorkingDirectory (Join-Path $root "backend-cpp") `
    -RedirectStandardOutput (Join-Path $logDir "backend-cpp.out.log") `
    -RedirectStandardError (Join-Path $logDir "backend-cpp.err.log") `
    -WindowStyle Hidden -PassThru

Write-Host "[3/3] Starting React Vite Frontend on :5175..."
$feProc = Start-Process -FilePath "cmd.exe" `
    -ArgumentList "/c npm run dev -- --host 127.0.0.1" `
    -WorkingDirectory (Join-Path $root "frontend") `
    -RedirectStandardOutput (Join-Path $logDir "frontend.out.log") `
    -RedirectStandardError (Join-Path $logDir "frontend.err.log") `
    -WindowStyle Hidden -PassThru

@{
    ai_pid = $aiProc.Id
    cpp_pid = $cppProc.Id
    fe_pid = $feProc.Id
} | ConvertTo-Json | Set-Content (Join-Path $logDir "pids.json")

Start-Sleep -Seconds 3
Write-Host ""
Write-Host "Rider X Full-Stack Services Running:"
Write-Host "  Frontend UI : http://127.0.0.1:5175"
Write-Host "  C++20 API   : http://127.0.0.1:8085/api/health"
Write-Host "  Python AI   : http://127.0.0.1:8011/health"
