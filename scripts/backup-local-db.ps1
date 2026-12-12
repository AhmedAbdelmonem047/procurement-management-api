$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

if (-not (Test-Path '.env')) {
    throw 'Create your local .env before running the database backup.'
}

$dbLine = Get-Content '.env' | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if (-not $dbLine) {
    throw 'DATABASE_URL was not found in .env.'
}

$dbUrl = ($dbLine -replace '^\s*DATABASE_URL\s*=', '').Trim()
if (($dbUrl.StartsWith('"') -and $dbUrl.EndsWith('"')) -or ($dbUrl.StartsWith("'") -and $dbUrl.EndsWith("'"))) {
    $dbUrl = $dbUrl.Substring(1, $dbUrl.Length - 2)
}

try {
    $dbUri = [uri]$dbUrl
}
catch {
    throw 'DATABASE_URL is not a valid PostgreSQL URL.'
}

$dbName = [uri]::UnescapeDataString($dbUri.AbsolutePath.TrimStart('/'))
if ($dbUri.Scheme -notin @('postgresql', 'postgres') -or $dbUri.Host -notin @('localhost', '127.0.0.1', '::1') -or $dbName -ne 'procurement_db') {
    throw "Safety stop: backup script only accepts localhost database 'procurement_db'. Found host '$($dbUri.Host)' and database '$dbName'."
}

$pgDump = Get-Command 'pg_dump' -ErrorAction SilentlyContinue
if (-not $pgDump) {
    throw 'pg_dump was not found. Add the PostgreSQL bin directory to PATH.'
}

# libpq does not need Prisma's ?schema=public parameter; remove the query part.
$connectionUri = [System.UriBuilder]::new($dbUri)
$connectionUri.Query = ''
$backupConnection = $connectionUri.Uri.AbsoluteUri

$backupDirectory = Join-Path $repoRoot 'backups'
New-Item -ItemType Directory -Force -Path $backupDirectory | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupFile = Join-Path $backupDirectory "procurement_db-before-prisma-$timestamp.dump"

& $pgDump.Source --format=custom --no-owner --no-privileges --file $backupFile --dbname $backupConnection
if ($LASTEXITCODE -ne 0) {
    Remove-Item $backupFile -Force -ErrorAction SilentlyContinue
    throw 'pg_dump failed. No database reset was attempted.'
}

if (-not (Test-Path $backupFile) -or (Get-Item $backupFile).Length -eq 0) {
    throw 'The backup file is missing or empty. Do not reset the database.'
}

Write-Host "Database backup created: $backupFile" -ForegroundColor Green
Write-Host 'Keep this backup outside Git and verify it with pg_restore --list before resetting.' -ForegroundColor Yellow
