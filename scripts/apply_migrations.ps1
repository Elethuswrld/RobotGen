# Apply SQL migrations to Supabase/Postgres using psql
# Usage (PowerShell):
#   $env:DATABASE_URL = "postgres://..."; .\scripts\apply_migrations.ps1

Param(
    [string]$MigrationsDir = "supabase/migrations",
    [string]$DatabaseUrl = $env:DATABASE_URL
)

if (-not $DatabaseUrl) {
    Write-Error "DATABASE_URL environment variable not set. Export your Supabase DB URL (service role or admin) to DATABASE_URL."
    exit 1
}

Write-Host "Applying SQL migrations from: $MigrationsDir to $DatabaseUrl"

Get-ChildItem -Path $MigrationsDir -Filter *.sql | Sort-Object Name | ForEach-Object {
    $file = $_.FullName
    Write-Host "Applying $($_.Name)..."
    & psql $DatabaseUrl -f $file
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed applying $($_.Name). Aborting."
        exit $LASTEXITCODE
    }
}

Write-Host "All migrations applied."
Write-Host "Now set the symmetric key (app.crypto_key) securely. Example:"
Write-Host "psql $DatabaseUrl -c \"SELECT set_config('app.crypto_key', '<STRONG_RANDOM_KEY>', true);\""
