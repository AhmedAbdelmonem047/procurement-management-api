param(
    [switch]$ConfirmDisposable
)

$ErrorActionPreference = 'Stop'

if (-not $ConfirmDisposable) {
    throw 'This script destroys the target database schema. Re-run with -ConfirmDisposable only after verifying the backup and confirming the database is disposable.'
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

if (-not (Test-Path '.env')) {
    throw 'Local .env is required.'
}

$dbLine = Get-Content '.env' | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if (-not $dbLine) {
    throw 'DATABASE_URL was not found in .env.'
}

$dbUrl = ($dbLine -replace '^\s*DATABASE_URL\s*=', '').Trim()
if (($dbUrl.StartsWith('"') -and $dbUrl.EndsWith('"')) -or ($dbUrl.StartsWith("'") -and $dbUrl.EndsWith("'"))) {
    $dbUrl = $dbUrl.Substring(1, $dbUrl.Length - 2)
}

$dbUri = [uri]$dbUrl
$dbName = [uri]::UnescapeDataString($dbUri.AbsolutePath.TrimStart('/'))
if ($dbUri.Scheme -notin @('postgresql', 'postgres') -or $dbUri.Host -notin @('localhost', '127.0.0.1', '::1') -or $dbName -ne 'procurement_db') {
    throw "Safety stop: reset is allowed only for localhost database 'procurement_db'. Found host '$($dbUri.Host)' and database '$dbName'."
}

$migrationFile = Join-Path $repoRoot 'prisma/migrations/0_init/migration.sql'
if (-not (Test-Path $migrationFile) -or (Get-Item $migrationFile).Length -eq 0) {
    throw 'The initial migration is missing. Run scripts/prepare-initial-migration.ps1 first.'
}

$backupFiles = Get-ChildItem (Join-Path $repoRoot 'backups') -Filter 'procurement_db-before-prisma-*.dump' -File -ErrorAction SilentlyContinue
if (-not $backupFiles) {
    throw 'No database backup was found under backups/. Run scripts/backup-local-db.ps1 and verify the dump before resetting.'
}

$latestBackup = $backupFiles | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$pgRestore = Get-Command 'pg_restore' -ErrorAction SilentlyContinue
if (-not $pgRestore) {
    throw 'pg_restore was not found. Add the PostgreSQL bin directory to PATH so the backup can be verified.'
}

& $pgRestore.Source --list $latestBackup.FullName | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw 'The latest database backup could not be read by pg_restore. Database reset cancelled.'
}

Write-Host "Target: $($dbUri.Host)/$dbName" -ForegroundColor Yellow
Write-Host "Verified backup: $($latestBackup.FullName)" -ForegroundColor Yellow
$confirmation = Read-Host "Type RESET $dbName to apply the initial Prisma migration and delete existing data"
if ($confirmation -cne "RESET $dbName") {
    throw 'Confirmation did not match. Database reset cancelled.'
}

& npx prisma migrate reset
if ($LASTEXITCODE -ne 0) {
    throw 'Prisma migrate reset failed. Inspect the error before retrying.'
}

Write-Host 'Database reset and migrations applied. Prisma 7 does not run the seed automatically.' -ForegroundColor Green
Write-Host 'Run: npm run db:seed' -ForegroundColor Cyan
