<#
.SYNOPSIS
  Install dependencies (npm ci) and start the Finance Command Center on http://127.0.0.1:5174.
.DESCRIPTION
  Works on a clean Windows 11 machine with Node.js 24 LTS. No C++ build tools are needed:
  better-sqlite3 ships a prebuilt binary for Node 24 on Windows x64.
  First run starts in demo mode with synthetic data.
.PARAMETER Clean
  Force a fresh "npm ci" even if node_modules looks current.
.EXAMPLE
  .\run.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\run.ps1 -Clean
#>
[CmdletBinding()]
param([switch]$Clean)

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error 'Node.js was not found. Install Node.js 24 LTS from https://nodejs.org and run this script again.'
  exit 1
}
$version = (& node --version).TrimStart('v')
$major = [int]($version.Split('.')[0])
if ($major -lt 24 -or $major -ge 25) {
  Write-Warning "This app is pinned to Node.js 24 LTS; found v$version. Prebuilt SQLite binaries may not match."
}

$lockFile = Join-Path $PSScriptRoot 'package-lock.json'
$installedMarker = Join-Path $PSScriptRoot 'node_modules\.package-lock.json'
$needsInstall = $Clean -or -not (Test-Path $installedMarker) -or ((Get-Item $lockFile).LastWriteTimeUtc -gt (Get-Item $installedMarker).LastWriteTimeUtc)
if ($needsInstall) {
  Write-Host 'Installing dependencies (npm ci)...'
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Write-Error 'npm ci failed.'; exit $LASTEXITCODE }
} else {
  Write-Host 'Dependencies are up to date (use -Clean to reinstall).'
}

$port = 5174
$envFile = Join-Path $PSScriptRoot '.env.local'
if (Test-Path $envFile) {
  $line = Select-String -Path $envFile -Pattern '^API_PORT=(\d+)' | Select-Object -First 1
  if ($line) { $port = [int]$line.Matches[0].Groups[1].Value }
}
Write-Host "Building and starting. Open http://127.0.0.1:$port when you see 'running at'. Press Ctrl+C to stop."
& npm start
exit $LASTEXITCODE
