param(
    [string]$DbHost = $(if ($env:RIDERX_PG_HOST) { $env:RIDERX_PG_HOST } else { "127.0.0.1" }),
    [string]$DbPort = $(if ($env:RIDERX_PG_PORT) { $env:RIDERX_PG_PORT } else { "5432" }),
    [string]$DbName = $(if ($env:RIDERX_PG_DB) { $env:RIDERX_PG_DB } else { "riderx_hunt" }),
    [string]$DbUser = $(if ($env:RIDERX_PG_USER) { $env:RIDERX_PG_USER } else { "postgres" })
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$MigrationsDir = Join-Path $RepoRoot "database\migrations"

Write-Host "Ensuring database '$DbName' exists on ${DbHost}:${DbPort}..."
$exists = & psql -h $DbHost -p $DbPort -U $DbUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DbName'"
if ($LASTEXITCODE -ne 0) {
    throw "Failed to connect to PostgreSQL at ${DbHost}:${DbPort} as user '$DbUser'."
}
if ($exists -ne "1") {
    & psql -h $DbHost -p $DbPort -U $DbUser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DbName;"
    if ($LASTEXITCODE -ne 0) { throw "Failed creating database '$DbName'." }
}

$migrations = Get-ChildItem -Path $MigrationsDir -Filter "*.sql" | Sort-Object Name
foreach ($mig in $migrations) {
    Write-Host "Applying migration: $($mig.Name)..."
    & psql -h $DbHost -p $DbPort -U $DbUser -d $DbName -v ON_ERROR_STOP=1 -f $mig.FullName
    if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($mig.Name)" }
}

Write-Host "All Rider X 2.0 PostgreSQL migrations applied cleanly."
