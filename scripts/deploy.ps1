# Deploy build artifacts to the VDS update endpoint.
#
# Prerequisite: SSH key auth set up to root@<host>. Password auth is allowed
# by OpenSSH but pscp/scp will prompt — for unattended use, set up a key.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/deploy.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/deploy.ps1 -Host 31.210.43.206

param(
    [string]$RemoteHost = '31.210.43.206',
    [string]$RemoteUser = 'root',
    [string]$RemoteDir  = '/var/www/updates/vellum-tweaks',
    [string]$Domain     = 'vellum.playvalorantguides.com'
)

$ErrorActionPreference = 'Stop'
Set-Location -Path "$PSScriptRoot/.."

if (-not (Test-Path 'release/latest.yml')) {
    Write-Error "release/latest.yml not found. Run 'npm run build:win' first."
}

$files = @(
    'release/latest.yml',
    'release/builder-debug.yml'
) + (Get-ChildItem 'release' -Filter 'Vellum Tweaks-Setup-*.exe' | ForEach-Object { $_.FullName }) `
  + (Get-ChildItem 'release' -Filter 'Vellum Tweaks-Setup-*.exe.blockmap' | ForEach-Object { $_.FullName })

$existing = $files | Where-Object { Test-Path $_ }

Write-Host "Uploading $($existing.Count) files to ${RemoteUser}@${RemoteHost}:${RemoteDir}/"
foreach ($f in $existing) {
    $name = Split-Path $f -Leaf
    Write-Host "  -> $name"
}

# scp accepts wildcards but spaces in filenames need careful quoting.
# We upload one-by-one to avoid PowerShell argument parsing issues.
foreach ($f in $existing) {
    $name = Split-Path $f -Leaf
    & scp -o StrictHostKeyChecking=accept-new "$f" "${RemoteUser}@${RemoteHost}:${RemoteDir}/${name}"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "scp failed for $name (exit $LASTEXITCODE)"
    }
}

Write-Host "`nVerifying remote endpoint..."
try {
    $response = Invoke-WebRequest -Uri "https://${Domain}/vellum-tweaks/latest.yml" -UseBasicParsing -TimeoutSec 15
    Write-Host ("  status: {0}" -f $response.StatusCode)
    Write-Host '  body:'
    Write-Host ($response.Content -split "`n" | ForEach-Object { "    $_" }) -Join "`n"
} catch {
    Write-Host "  WARNING: could not fetch latest.yml: $_"
}
