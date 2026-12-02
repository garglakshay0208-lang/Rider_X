$ErrorActionPreference = "Stop"
$psql = "C:\msys64\ucrt64\bin\psql.exe"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "Checking PostgreSQL connection on 127.0.0.1:5432..."
$exists = & $psql -h 127.0.0.1 -p 5432 -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='riderx_hunt'"
if ($exists -ne "1") {
    Write-Host "Creating database riderx_hunt..."
    & $psql -h 127.0.0.1 -p 5432 -U postgres -c "CREATE DATABASE riderx_hunt;"
} else {
    Write-Host "Database riderx_hunt already exists. Re-applying schema and seed..."
}

& $psql -h 127.0.0.1 -p 5432 -U postgres -d riderx_hunt -f (Join-Path $root "database\schema.sql")
& $psql -h 127.0.0.1 -p 5432 -U postgres -d riderx_hunt -f (Join-Path $root "database\seed.sql")
Write-Host "riderx_hunt database initialized successfully!"
