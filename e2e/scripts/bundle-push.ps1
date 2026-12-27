# e2e/scripts/bundle-push.ps1
#
# Push one avatar bundle (.sba) into the emulator's Downloads folder and nudge
# Android's media scanner so DocumentsUI's Recents list can see it (the same
# step as runbook section 9a, for the bundle file picker).
#
# Usage (from the repo root):
#   powershell -NoProfile -ExecutionPolicy Bypass -File e2e\scripts\bundle-push.ps1 `
#     -BundlePath C:\path\to\bundle.sba -DeviceName draconia-default.sba
#
# -DeviceName is the name shown by DocumentsUI. The engine does not trust the
# file name on import: identity comes from the bundle manifest (AvatarBundleSpec
# section 5), so the changed-card fixture may be pushed as a distinct name.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BundlePath,

    [string]$DeviceName,

    [string]$Serial
)

$ErrorActionPreference = 'Stop'

$resolved = (Resolve-Path -LiteralPath $BundlePath).Path
if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    throw "Bundle not found: $BundlePath"
}

if ([string]::IsNullOrWhiteSpace($DeviceName)) {
    $DeviceName = Split-Path -Path $resolved -Leaf
}
if ($DeviceName -notmatch '^[A-Za-z0-9._-]+$') {
    throw "DeviceName must be a simple file name (letters, digits, dot, dash, underscore): $DeviceName"
}

$remotePath = "/sdcard/Download/$DeviceName"
$adbArgs = @()
if (-not [string]::IsNullOrWhiteSpace($Serial)) {
    $adbArgs += @('-s', $Serial)
}

& adb @adbArgs push $resolved $remotePath
if ($LASTEXITCODE -ne 0) {
    throw "adb push failed for $resolved"
}

& adb @adbArgs shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$remotePath"
if ($LASTEXITCODE -ne 0) {
    throw "MEDIA_SCANNER_SCAN_FILE broadcast failed for $remotePath"
}

Write-Host "Pushed $resolved -> $remotePath"
