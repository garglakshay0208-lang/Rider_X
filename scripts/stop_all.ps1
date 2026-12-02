$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root "logs\pids.json"
if (Test-Path $pidFile) {
    $pids = Get-Content $pidFile | ConvertFrom-Json
    foreach ($p in @($pids.ai_pid, $pids.cpp_pid, $pids.fe_pid)) {
        if ($p) {
            Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
        }
    }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped Rider X services cleanly."
} else {
    Write-Host "No active pids.json found."
}
