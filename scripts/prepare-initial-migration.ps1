$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

# This project declares Node.js >=22.22.3 in package.json.
$nodeVersionText = (& node --version).Trim().TrimStart('v')
$nodeVersion = [version]$nodeVersionText
if ($nodeVersion -lt [version]'22.22.3') {
    throw "Node.js 22.22.3 or newer is required. Current version: $nodeVersionText"
}

if (-not (Test-Path '.env')) {
    throw 'Create your local .env from .env.example before preparing the migration.'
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
    throw "Safety stop: this script only prepares migrations for localhost database 'procurement_db'. Found host '$($dbUri.Host)' and database '$dbName'."
}

$migrationsRoot = Join-Path $repoRoot 'prisma/migrations'
if (Test-Path $migrationsRoot) {
    $existingMigrations = Get-ChildItem $migrationsRoot -Directory -ErrorAction SilentlyContinue
    if ($existingMigrations.Count -gt 0) {
        throw 'Existing migration directories were found. Do not overwrite migration history; inspect it and create a new migration instead.'
    }
}
else {
    New-Item -ItemType Directory -Path $migrationsRoot | Out-Null
}

$checksPath = Join-Path $repoRoot 'prisma/sql/initial-check-constraints.sql'
if (-not (Test-Path $checksPath)) {
    throw 'Missing prisma/sql/initial-check-constraints.sql.'
}

# Windows PowerShell 5.1 can turn native stderr text (including Prisma's
# informational 'Loaded Prisma config' message) into a terminating
# NativeCommandError when ErrorActionPreference is Stop. Temporarily allow
# native stderr through, then use the process exit code as the real result.
$previousErrorActionPreference = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    $validationOutput = & npx prisma validate 2>&1
    $validationExitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousErrorActionPreference
}

foreach ($line in $validationOutput) {
    Write-Host ([string]$line)
}
if ($validationExitCode -ne 0) {
    throw "Prisma schema validation failed (exit code $validationExitCode). Fix the schema before generating a migration."
}

$migrationDirectory = Join-Path $migrationsRoot '0_init'
New-Item -ItemType Directory -Path $migrationDirectory | Out-Null
$migrationFile = Join-Path $migrationDirectory 'migration.sql'

$previousErrorActionPreference = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    $migrationOutput = & npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script --output $migrationFile 2>&1
    $migrationExitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousErrorActionPreference
}

foreach ($line in $migrationOutput) {
    Write-Host ([string]$line)
}
if ($migrationExitCode -ne 0) {
    Remove-Item $migrationDirectory -Recurse -Force -ErrorAction SilentlyContinue
    throw "Prisma could not generate the initial migration (exit code $migrationExitCode)."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$checkSql = [System.IO.File]::ReadAllText($checksPath)
[System.IO.File]::AppendAllText($migrationFile, "`r`n`r`n" + $checkSql, $utf8NoBom)

$lockFile = Join-Path $migrationsRoot 'migration_lock.toml'
if (-not (Test-Path $lockFile)) {
    [System.IO.File]::WriteAllText($lockFile, "provider = `"postgresql`"`r`n", $utf8NoBom)
}

if ((Get-Item $migrationFile).Length -eq 0) {
    throw 'The generated migration file is empty.'
}

Write-Host "Initial migration prepared at: $migrationFile" -ForegroundColor Green
Write-Host 'Review the SQL before backing up and resetting the local database.' -ForegroundColor Yellow
