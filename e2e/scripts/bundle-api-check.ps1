# e2e/scripts/bundle-api-check.ps1
#
# Host-side API check for the avatar bundle format (AvatarBundleSpec sections 5-7,
# 9; plan 7-1). Run it against the embedded engine on a fresh app state:
#
#   adb shell pm clear ai.soulbits.chat.dev
#   <launch the app and discover the management port, runbook sections 6-7>
#   powershell -NoProfile -ExecutionPolicy Bypass -File e2e\scripts\bundle-api-check.ps1 `
#     -BaseUrl http://127.0.0.1:<management-port> `
#     -BundlePath <fixtures>\source\soulbits.draconia.default.sba
#
# What it proves:
#   * inspect-bundle returns the summary and writes nothing (library and sets
#     are identical before and after);
#   * install-bundle installs the set (201, already_installed=false);
#   * a repeated install of the same bundle answers 200 already_installed=true;
#   * two exports of the installed set are byte-identical (same SHA-256);
#   * installing an export over the same installed set answers
#     already_installed=true. This replaces the plan's "a file whose hash equals
#     the build report" phrase per spec section 7: export bytes need not equal
#     the installed file's bytes because identity is the manifest content digest;
#   * a copy with format_version 2 answers 422 unsupported_format_version;
#   * a copy whose outfit names a missing look answers 422 invalid_manifest;
#   * form B garment switches (phase 8-1): installing the VRM clothes bundle,
#     switching one garment off through the appearance update route lists it
#     under garments_off of the appearance manifest and removes it from
#     garments; an id that is not a garment of the outfit answers 422
#     unknown_garment; a non-empty list on a non-form-B appearance answers 422
#     no_garments; an empty list switches everything on again;
#   * the development stage input route's pose_probe (stage 0.14.0): an
#     out-of-range axis answers 200 with a warning naming its clamp, and a
#     wrong-typed axis answers 400 invalid body.
#   * the development stage input route's listening and thinking flags (stage
#     0.15.0): listening true/false emit STT_SPEECH_STARTED/STT_SPEECH_STOPPED,
#     thinking true/false emit TYPING_INDICATOR, and a wrong-typed flag answers
#     400 invalid body.
#
# The two broken bundles are crafted from copies of the supplied valid bundle in
# a temporary folder. Pass -WorkDir to keep the exports and crafted bundles.
# Pass -ClothesBundlePath for the VRM clothes bundle; when omitted the script
# looks for soulbits.draconia.vrm-clothes.sba next to BundlePath.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BaseUrl,

    [Parameter(Mandatory = $true)]
    [string]$BundlePath,

    [string]$ClothesBundlePath,

    [string]$AdminKey = 'admin',

    [string]$WorkDir
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$base = $BaseUrl.TrimEnd('/')
$bundle = (Resolve-Path -LiteralPath $BundlePath).Path
if (-not (Test-Path -LiteralPath $bundle -PathType Leaf)) {
    throw "Bundle not found: $BundlePath"
}
if ([string]::IsNullOrWhiteSpace($ClothesBundlePath)) {
    $siblingClothes = Join-Path (Split-Path -Parent $bundle) 'soulbits.draconia.vrm-clothes.sba'
    if (Test-Path -LiteralPath $siblingClothes -PathType Leaf) {
        $ClothesBundlePath = $siblingClothes
    }
}
if ([string]::IsNullOrWhiteSpace($ClothesBundlePath)) {
    throw "Clothes bundle not found; pass -ClothesBundlePath <soulbits.draconia.vrm-clothes.sba>"
}
$clothesBundle = (Resolve-Path -LiteralPath $ClothesBundlePath).Path
if (-not (Test-Path -LiteralPath $clothesBundle -PathType Leaf)) {
    throw "Clothes bundle not found: $ClothesBundlePath"
}

$cleanupWorkDir = $false
if ([string]::IsNullOrWhiteSpace($WorkDir)) {
    $WorkDir = Join-Path ([System.IO.Path]::GetTempPath()) ("soulbits-sba-api-check-" + [Guid]::NewGuid().ToString('N'))
    $cleanupWorkDir = $true
}
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

$script:passCount = 0
$script:failCount = 0

function Check {
    param(
        [bool]$Condition,
        [string]$Message,
        [string]$Detail = ''
    )
    if ($Condition) {
        Write-Host "PASS  $Message"
        $script:passCount++
    } else {
        if ([string]::IsNullOrWhiteSpace($Detail)) {
            Write-Host "FAIL  $Message"
        } else {
            Write-Host "FAIL  $Message  [$Detail]"
        }
        $script:failCount++
    }
}

function Invoke-ApiText {
    param(
        [string]$Method,
        [string]$Path,
        [string[]]$ExtraArgs = @(),
        [string]$Name
    )
    $outFile = Join-Path $WorkDir "$Name.body"
    $errFile = Join-Path $WorkDir "$Name.err"
    $curlArgs = @('-sS', '-o', $outFile, '-w', '%{http_code}', '-X', $Method,
        '-H', "X-Admin-API-Key: $AdminKey") + $ExtraArgs + @("$base$Path")
    $raw = & curl.exe @curlArgs 2>$errFile
    if ($LASTEXITCODE -ne 0) {
        $errText = if (Test-Path $errFile) { Get-Content $errFile -Raw } else { '' }
        return [pscustomobject]@{ Status = 0; Body = ''; Json = $null; Error = $errText.Trim() }
    }
    $statusText = (($raw | Out-String).Trim())
    $status = 0
    [void][int]::TryParse($statusText, [ref]$status)
    $body = if (Test-Path $outFile) { [System.IO.File]::ReadAllText($outFile, [System.Text.Encoding]::UTF8) } else { '' }
    $json = $null
    if (-not [string]::IsNullOrWhiteSpace($body)) {
        try { $json = $body | ConvertFrom-Json } catch { $json = $null }
    }
    return [pscustomobject]@{ Status = $status; Body = $body; Json = $json; Error = '' }
}

function Invoke-ApiJson {
    param(
        [string]$Method,
        [string]$Path,
        [string]$Json,
        [string]$Name
    )
    $bodyFile = Join-Path $WorkDir "$Name.request.json"
    [System.IO.File]::WriteAllText($bodyFile, $Json, (New-Object System.Text.UTF8Encoding($false)))
    return Invoke-ApiText -Method $Method -Path $Path -Name $Name -ExtraArgs @(
        '-H', 'Content-Type: application/json',
        '--data-binary', "@$bodyFile"
    )
}

function Invoke-ApiBundle {
    param(
        [string]$Path,
        [string]$FilePath,
        [string]$Name
    )
    $outFile = Join-Path $WorkDir "$Name.body"
    $errFile = Join-Path $WorkDir "$Name.err"
    $curlArgs = @('-sS', '-o', $outFile, '-w', '%{http_code}', '-X', 'POST',
        '-H', "X-Admin-API-Key: $AdminKey",
        '-F', "file=@$FilePath",
        "$base$Path")
    $raw = & curl.exe @curlArgs 2>$errFile
    if ($LASTEXITCODE -ne 0) {
        $errText = if (Test-Path $errFile) { Get-Content $errFile -Raw } else { '' }
        return [pscustomobject]@{ Status = 0; Body = ''; Json = $null; Error = $errText.Trim() }
    }
    $statusText = (($raw | Out-String).Trim())
    $status = 0
    [void][int]::TryParse($statusText, [ref]$status)
    $body = if (Test-Path $outFile) { [System.IO.File]::ReadAllText($outFile, [System.Text.Encoding]::UTF8) } else { '' }
    $json = $null
    if (-not [string]::IsNullOrWhiteSpace($body)) {
        try { $json = $body | ConvertFrom-Json } catch { $json = $null }
    }
    return [pscustomobject]@{ Status = $status; Body = $body; Json = $json; Error = '' }
}

function Get-AvatarState {
    param([string]$Tag)
    $sets = Invoke-ApiText -Method GET -Path '/api/avatar/sets' -Name "state-sets-$Tag"
    $library = Invoke-ApiText -Method GET -Path '/api/avatar/library' -Name "state-library-$Tag"
    if ($sets.Status -ne 200 -or $library.Status -ne 200) {
        return [pscustomobject]@{
            Ok = $false
            SetIds = @()
            LibraryIds = @()
            Signature = "error:sets=$($sets.Status):library=$($library.Status)"
        }
    }
    $setIds = @()
    if ($sets.Json -and $sets.Json.items) {
        $setIds = @($sets.Json.items | ForEach-Object { [string]$_.id } | Sort-Object)
    }
    $libraryIds = @()
    if ($library.Json -and $library.Json.items) {
        $libraryIds = @($library.Json.items | ForEach-Object { [string]$_.id } | Sort-Object)
    }
    return [pscustomobject]@{
        Ok = $true
        SetIds = $setIds
        LibraryIds = $libraryIds
        Signature = "sets=$($setIds -join ',')|library=$($libraryIds -join ',')"
    }
}

function New-ModifiedBundle {
    param(
        [string]$Source,
        [string]$Dest,
        [scriptblock]$Mutate
    )
    if (Test-Path -LiteralPath $Dest) { Remove-Item -LiteralPath $Dest -Force }
    $zip = [System.IO.Compression.ZipFile]::OpenRead($Source)
    try {
        $outZip = [System.IO.Compression.ZipFile]::Open($Dest, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($entry in $zip.Entries) {
                $replacement = $null
                if ($entry.FullName -eq 'manifest.json') {
                    $reader = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
                    try {
                        $text = $reader.ReadToEnd()
                    } finally {
                        $reader.Dispose()
                    }
                    $manifest = $text | ConvertFrom-Json
                    & $Mutate $manifest
                    $replacement = [System.Text.Encoding]::UTF8.GetBytes(($manifest | ConvertTo-Json -Depth 100 -Compress))
                }
                $newEntry = $outZip.CreateEntry($entry.FullName, [System.IO.Compression.CompressionLevel]::Optimal)
                $outStream = $newEntry.Open()
                try {
                    if ($null -ne $replacement) {
                        $outStream.Write($replacement, 0, $replacement.Length)
                    } else {
                        $inStream = $entry.Open()
                        try {
                            $inStream.CopyTo($outStream)
                        } finally {
                            $inStream.Dispose()
                        }
                    }
                } finally {
                    $outStream.Dispose()
                }
            }
        } finally {
            $outZip.Dispose()
        }
    } finally {
        $zip.Dispose()
    }
}

function Get-Sha256 {
    param([string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

try {
    Write-Host "Avatar bundle API check"
    Write-Host "  base:           $base"
    Write-Host "  bundle:         $bundle"
    Write-Host "  clothes bundle: $clothesBundle"
    Write-Host "  work:           $WorkDir"

    $status = Invoke-ApiText -Method GET -Path '/api/sync/client/status' -Name 'status'
    Check ($status.Status -eq 200) 'management API answers on the given base URL' "status=$($status.Status) $($status.Error)"
    if ($status.Status -ne 200) {
        throw 'management API is not reachable'
    }

    # ── inspect-bundle writes nothing ───────────────────────────────────────
    $beforeInspect = Get-AvatarState -Tag 'before-inspect'
    Check $beforeInspect.Ok 'lists sets and library before inspect' $beforeInspect.Signature
    $inspect = Invoke-ApiBundle -Path '/api/avatar/library/inspect-bundle' -FilePath $bundle -Name 'inspect'
    Check ($inspect.Status -eq 200) 'inspect-bundle answers 200' "status=$($inspect.Status) body=$($inspect.Body)"
    $inspectSetId = if ($inspect.Json -and $inspect.Json.set) { [string]$inspect.Json.set.id } else { '' }
    Check ($inspectSetId -eq 'soulbits.draconia.default') 'inspect-bundle returns the set summary' "set.id=$inspectSetId"
    $afterInspect = Get-AvatarState -Tag 'after-inspect'
    Check ($afterInspect.Signature -eq $beforeInspect.Signature) 'inspect-bundle wrote nothing (sets and library unchanged)' "before=$($beforeInspect.Signature) after=$($afterInspect.Signature)"

    # ── install, repeated install ───────────────────────────────────────────
    $install = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $bundle -Name 'install-valid'
    Check ($install.Status -eq 201) 'install-bundle answers 201 for a new set' "status=$($install.Status) body=$($install.Body)"
    $installSetId = if ($install.Json -and $install.Json.set) { [string]$install.Json.set.id } else { '' }
    $installRowId = if ($install.Json -and $install.Json.set) { [string]$install.Json.set.row_id } else { '' }
    Check ($install.Json -and $install.Json.already_installed -eq $false) 'first install answers already_installed=false' "body=$($install.Body)"
    Check ($installSetId -eq 'soulbits.draconia.default' -and -not [string]::IsNullOrWhiteSpace($installRowId)) 'install result names the set and row id' "set=$installSetId row=$installRowId"

    $repeat = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $bundle -Name 'install-repeat'
    Check ($repeat.Status -eq 200) 'repeated install-bundle answers 200' "status=$($repeat.Status) body=$($repeat.Body)"
    Check ($repeat.Json -and $repeat.Json.already_installed -eq $true) 'repeated install answers already_installed=true' "body=$($repeat.Body)"

    # ── two exports, identical bytes; export installs as already_installed ──
    $export1 = Join-Path $WorkDir 'export-1.sba'
    $export2 = Join-Path $WorkDir 'export-2.sba'
    $exportArgs1 = @('-sS', '-o', $export1, '-w', '%{http_code}', '-H', "X-Admin-API-Key: $AdminKey")
    $exportRaw1 = & curl.exe @exportArgs1 "$base/api/avatar/sets/$installRowId/export"
    $exportStatus1 = 0
    [void][int]::TryParse((($exportRaw1 | Out-String).Trim()), [ref]$exportStatus1)
    $exportArgs2 = @('-sS', '-o', $export2, '-w', '%{http_code}', '-H', "X-Admin-API-Key: $AdminKey")
    $exportRaw2 = & curl.exe @exportArgs2 "$base/api/avatar/sets/$installRowId/export"
    $exportStatus2 = 0
    [void][int]::TryParse((($exportRaw2 | Out-String).Trim()), [ref]$exportStatus2)
    Check ($exportStatus1 -eq 200 -and $exportStatus2 -eq 200) 'both set exports answer 200' "status1=$exportStatus1 status2=$exportStatus2"
    $size1 = if (Test-Path $export1) { (Get-Item $export1).Length } else { 0 }
    $size2 = if (Test-Path $export2) { (Get-Item $export2).Length } else { 0 }
    Check ($size1 -gt 0 -and $size2 -gt 0) 'both exports are non-empty' "size1=$size1 size2=$size2"
    $sha1 = if ($size1 -gt 0) { Get-Sha256 $export1 } else { '' }
    $sha2 = if ($size2 -gt 0) { Get-Sha256 $export2 } else { '' }
    Write-Host "      export-1 sha256: $sha1 ($size1 bytes)"
    Write-Host "      export-2 sha256: $sha2 ($size2 bytes)"
    Check (-not [string]::IsNullOrWhiteSpace($sha1) -and $sha1 -eq $sha2) 'two exports have the same SHA-256' "export1=$sha1 export2=$sha2"

    $exportInstall = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $export1 -Name 'install-export'
    Check ($exportInstall.Status -eq 200) 'installing an export over the installed set answers 200' "status=$($exportInstall.Status) body=$($exportInstall.Body)"
    Check ($exportInstall.Json -and $exportInstall.Json.already_installed -eq $true) 'installing an export answers already_installed=true' "body=$($exportInstall.Body)"

    $beforeBroken = Get-AvatarState -Tag 'before-broken'
    Check $beforeBroken.Ok 'lists sets and library before the broken bundles' $beforeBroken.Signature

    # ── broken bundles crafted from a valid copy ────────────────────────────
    $formatTwo = Join-Path $WorkDir 'format-version-2.sba'
    New-ModifiedBundle -Source $bundle -Dest $formatTwo -Mutate {
        param($manifest)
        $manifest.format_version = 2
    }
    $badFormat = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $formatTwo -Name 'install-format-2'
    Check ($badFormat.Status -eq 422) 'format_version 2 answers 422' "status=$($badFormat.Status) body=$($badFormat.Body)"
    $badFormatCode = if ($badFormat.Json) { [string]$badFormat.Json.code } else { '' }
    Check ($badFormatCode -eq 'unsupported_format_version') 'format_version 2 code is unsupported_format_version' "code=$badFormatCode body=$($badFormat.Body)"

    $danglingLook = Join-Path $WorkDir 'dangling-look.sba'
    New-ModifiedBundle -Source $bundle -Dest $danglingLook -Mutate {
        param($manifest)
        $manifest.outfits[0].look_id = 'no_such_look'
    }
    $badLook = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $danglingLook -Name 'install-dangling-look'
    Check ($badLook.Status -eq 422) 'dangling look answers 422' "status=$($badLook.Status) body=$($badLook.Body)"
    $badLookCode = if ($badLook.Json) { [string]$badLook.Json.code } else { '' }
    Check ($badLookCode -eq 'invalid_manifest') 'dangling look code is invalid_manifest' "code=$badLookCode body=$($badLook.Body)"

    # A VRM look whose manifest names a morph the model lacks (face-grammar gate).
    $unknownMorph = Join-Path $WorkDir 'unknown-morph.sba'
    New-ModifiedBundle -Source $clothesBundle -Dest $unknownMorph -Mutate {
        param($manifest)
        $look = $manifest.looks | Where-Object { [string]$_.id -eq 'body' } | Select-Object -First 1
        $lookManifest = $look.library_item.manifest_json | ConvertFrom-Json
        $lookManifest.expressions.neutral.morphs | Add-Member -NotePropertyName 'No Such Morph' -NotePropertyValue 1 -Force
        $look.library_item.manifest_json = ($lookManifest | ConvertTo-Json -Depth 100 -Compress)
    }
    $badMorph = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $unknownMorph -Name 'install-unknown-morph'
    Check ($badMorph.Status -eq 422) 'unknown morph name answers 422' "status=$($badMorph.Status) body=$($badMorph.Body)"
    $badMorphCode = if ($badMorph.Json) { [string]$badMorph.Json.code } else { '' }
    Check ($badMorphCode -eq 'invalid_manifest') 'unknown morph name code is invalid_manifest' "code=$badMorphCode body=$($badMorph.Body)"

    $afterBroken = Get-AvatarState -Tag 'after-broken'
    Check $afterBroken.Ok 'lists sets and library after the broken bundles' $afterBroken.Signature
    Check ($afterBroken.Signature -eq $beforeBroken.Signature) 'broken bundles installed nothing (sets and library unchanged)' "before=$($beforeBroken.Signature) after=$($afterBroken.Signature)"

    # ── pose_probe validation (stage 0.14.0 dev route) ─────────────────────
    $poseRange = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-pose-probe","expression_key":"neutral","pose_probe":{"head_yaw":90,"hips_yaw":-80}}' `
        -Name 'stage-input-pose-probe-range'
    Check ($poseRange.Status -eq 200) 'pose_probe out-of-range axis answers 200' "status=$($poseRange.Status) body=$($poseRange.Body)"
    $poseRangeWarnings = if ($poseRange.Json -and $poseRange.Json.warnings) { (@($poseRange.Json.warnings) -join "`n") } else { '' }
    $poseRangeClamped = ($poseRangeWarnings -match 'pose_probe\.head_yaw 90 outside \[-60, 60\][^\r\n]*clamped to 60') -and
        ($poseRangeWarnings -match 'pose_probe\.hips_yaw -80 outside \[-45, 45\][^\r\n]*clamped to -45')
    Check $poseRangeClamped 'pose_probe out-of-range warning names the head and hips clamps' "warnings=$poseRangeWarnings"
    $poseBadType = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-pose-probe","expression_key":"neutral","pose_probe":{"head_yaw":"left"}}' `
        -Name 'stage-input-pose-probe-badtype'
    Check ($poseBadType.Status -eq 400) 'pose_probe wrong type answers 400' "status=$($poseBadType.Status) body=$($poseBadType.Body)"
    $poseBadTypeBody = if ($poseBadType.Json -and $poseBadType.Json.error) { [string]$poseBadType.Json.error } else { [string]$poseBadType.Body }
    Check ($poseBadTypeBody -match 'invalid body') 'pose_probe wrong type reports invalid body' "body=$($poseBadType.Body)"

    # ── listening and thinking flags (stage 0.15.0 dev route) ────────────────
    $listenOn = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","listening":true}' `
        -Name 'stage-input-listening-true'
    $listenOnEvents = if ($listenOn.Json -and $listenOn.Json.events) { @($listenOn.Json.events) } else { @() }
    Check ($listenOn.Status -eq 200) 'listening true answers 200' "status=$($listenOn.Status) body=$($listenOn.Body)"
    Check ($listenOnEvents -contains 'STT_SPEECH_STARTED') 'listening true lists STT_SPEECH_STARTED in delivered events' "events=$($listenOnEvents -join ',') body=$($listenOn.Body)"
    $listenOff = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","listening":false}' `
        -Name 'stage-input-listening-false'
    $listenOffEvents = if ($listenOff.Json -and $listenOff.Json.events) { @($listenOff.Json.events) } else { @() }
    Check ($listenOff.Status -eq 200) 'listening false answers 200' "status=$($listenOff.Status) body=$($listenOff.Body)"
    Check ($listenOffEvents -contains 'STT_SPEECH_STOPPED') 'listening false lists STT_SPEECH_STOPPED in delivered events' "events=$($listenOffEvents -join ',') body=$($listenOff.Body)"

    $thinkOn = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","thinking":true}' `
        -Name 'stage-input-thinking-true'
    $thinkOnEvents = if ($thinkOn.Json -and $thinkOn.Json.events) { @($thinkOn.Json.events) } else { @() }
    Check ($thinkOn.Status -eq 200) 'thinking true answers 200' "status=$($thinkOn.Status) body=$($thinkOn.Body)"
    Check ($thinkOnEvents -contains 'TYPING_INDICATOR') 'thinking true lists TYPING_INDICATOR in delivered events' "events=$($thinkOnEvents -join ',') body=$($thinkOn.Body)"
    $thinkOff = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","thinking":false}' `
        -Name 'stage-input-thinking-false'
    $thinkOffEvents = if ($thinkOff.Json -and $thinkOff.Json.events) { @($thinkOff.Json.events) } else { @() }
    Check ($thinkOff.Status -eq 200) 'thinking false answers 200' "status=$($thinkOff.Status) body=$($thinkOff.Body)"
    Check ($thinkOffEvents -contains 'TYPING_INDICATOR') 'thinking false lists TYPING_INDICATOR in delivered events' "events=$($thinkOffEvents -join ',') body=$($thinkOff.Body)"

    $listenBadType = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","listening":"yes"}' `
        -Name 'stage-input-listening-badtype'
    Check ($listenBadType.Status -eq 400) 'listening wrong type answers 400' "status=$($listenBadType.Status) body=$($listenBadType.Body)"
    $thinkBadType = Invoke-ApiJson -Method POST -Path '/api/development/avatar/stage-input' `
        -Json '{"entity_id":"api-check-life-state","thinking":"yes"}' `
        -Name 'stage-input-thinking-badtype'
    Check ($thinkBadType.Status -eq 400) 'thinking wrong type answers 400' "status=$($thinkBadType.Status) body=$($thinkBadType.Body)"

    # ── form B garment switches (phase 8-1) ────────────────────────────────
    $profileId = if ($install.Json -and $install.Json.character_card) { [string]$install.Json.character_card.profile_id } else { '' }
    Check (-not [string]::IsNullOrWhiteSpace($profileId)) 'default bundle character card import provides a profile_id' "profile_id=$profileId"

    $clothesInstall = Invoke-ApiBundle -Path '/api/avatar/library/install-bundle' -FilePath $clothesBundle -Name 'install-clothes'
    Check ($clothesInstall.Status -eq 201) 'clothes bundle install answers 201' "status=$($clothesInstall.Status) body=$($clothesInstall.Body)"
    Check ($clothesInstall.Json -and $clothesInstall.Json.already_installed -eq $false) 'clothes bundle first install answers already_installed=false' "body=$($clothesInstall.Body)"
    $clothesRowId = if ($clothesInstall.Json -and $clothesInstall.Json.set) { [string]$clothesInstall.Json.set.row_id } else { '' }
    Check (-not [string]::IsNullOrWhiteSpace($clothesRowId)) 'clothes bundle install returns the set row_id' "row_id=$clothesRowId"

    $bindClothes = Invoke-ApiJson -Method POST -Path "/api/avatar/characters/$profileId/appearances/bind-set" -Json ('{"set_row_id":"' + $clothesRowId + '"}') -Name 'bind-clothes'
    Check ($bindClothes.Status -eq 200) 'bind-set binds the clothes set to Draconia' "status=$($bindClothes.Status) body=$($bindClothes.Body)"
    $clothesDefaultAppearanceId = ''
    if ($bindClothes.Json -and $bindClothes.Json.outfits) {
        $clothesDefaultOutfit = @($bindClothes.Json.outfits) | Where-Object { [string]$_.id -eq 'default' } | Select-Object -First 1
        if ($clothesDefaultOutfit) { $clothesDefaultAppearanceId = [string]$clothesDefaultOutfit.appearance_id }
    }
    Check (-not [string]::IsNullOrWhiteSpace($clothesDefaultAppearanceId)) 'bound clothes default outfit has an appearance_id' "appearance_id=$clothesDefaultAppearanceId"

    $clothesManifestPath = "/api/avatar/characters/$profileId/appearances/$clothesDefaultAppearanceId/manifest"
    $manifestBefore = Invoke-ApiText -Method GET -Path $clothesManifestPath -Name 'manifest-clothes-before'
    Check ($manifestBefore.Status -eq 200) 'clothes default manifest answers 200' "status=$($manifestBefore.Status) body=$($manifestBefore.Body)"
    $garmentsBefore = if ($manifestBefore.Json -and $manifestBefore.Json.garments) { @($manifestBefore.Json.garments) } else { @() }
    $offBefore = if ($manifestBefore.Json -and $manifestBefore.Json.garments_off) { @($manifestBefore.Json.garments_off) } else { @() }
    Check ($garmentsBefore.Count -eq 6 -and $offBefore.Count -eq 0) 'clothes default starts with 6 garments and none off' "garments=$($garmentsBefore.Count) off=$($offBefore.Count)"

    $targetGarment = $garmentsBefore | Where-Object { ([string]$_.name).IndexOf('top garment', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1
    if (-not $targetGarment) { $targetGarment = $garmentsBefore | Select-Object -First 1 }
    $targetGarmentId = if ($targetGarment) { [string]$targetGarment.library_item_id } else { '' }
    Check (-not [string]::IsNullOrWhiteSpace($targetGarmentId)) 'clothes default manifest exposes a garment library_item_id' "garment_id=$targetGarmentId"

    $clothesUpdatePath = "/api/avatar/characters/$profileId/appearances/$clothesDefaultAppearanceId"
    $switchOff = Invoke-ApiJson -Method PUT -Path $clothesUpdatePath -Json ('{"garments_off":["' + $targetGarmentId + '"]}') -Name 'garments-off-one'
    Check ($switchOff.Status -eq 200) 'appearance update with one garment off answers 200' "status=$($switchOff.Status) body=$($switchOff.Body)"

    $manifestOff = Invoke-ApiText -Method GET -Path $clothesManifestPath -Name 'manifest-clothes-one-off'
    Check ($manifestOff.Status -eq 200) 'manifest after switching one garment off answers 200' "status=$($manifestOff.Status) body=$($manifestOff.Body)"
    $offIds = if ($manifestOff.Json -and $manifestOff.Json.garments_off) { @($manifestOff.Json.garments_off | ForEach-Object { [string]$_.library_item_id }) } else { @() }
    $onIds = if ($manifestOff.Json -and $manifestOff.Json.garments) { @($manifestOff.Json.garments | ForEach-Object { [string]$_.library_item_id }) } else { @() }
    Check ($offIds -contains $targetGarmentId) 'switched-off garment is listed under manifest garments_off' "off=$($offIds -join ',') target=$targetGarmentId"
    Check ($offIds.Count -eq 1 -and $onIds -notcontains $targetGarmentId -and $onIds.Count -eq 5) 'switched-off garment is gone from manifest garments' "on=$($onIds -join ',') off=$($offIds -join ',')"

    $unknownId = 'not-a-garment-' + [Guid]::NewGuid().ToString('N')
    $unknown = Invoke-ApiJson -Method PUT -Path $clothesUpdatePath -Json ('{"garments_off":["' + $unknownId + '"]}') -Name 'garments-off-unknown'
    $unknownCode = if ($unknown.Json) { [string]$unknown.Json.code } else { '' }
    Check ($unknown.Status -eq 422) 'unknown garment id answers 422' "status=$($unknown.Status) body=$($unknown.Body)"
    Check ($unknownCode -eq 'unknown_garment') 'unknown garment id code is unknown_garment' "code=$unknownCode body=$($unknown.Body)"

    # Bind the Rive default set (form R) as the non-form-B appearance witness.
    $defaultSetRowId = if ($install.Json -and $install.Json.set) { [string]$install.Json.set.row_id } else { '' }
    $bindDefault = Invoke-ApiJson -Method POST -Path "/api/avatar/characters/$profileId/appearances/bind-set" -Json ('{"set_row_id":"' + $defaultSetRowId + '"}') -Name 'bind-default-set'
    Check ($bindDefault.Status -eq 200) 'bind-set accepts the Rive default set' "status=$($bindDefault.Status) body=$($bindDefault.Body)"
    $riveDefaultAppearanceId = ''
    if ($bindDefault.Json -and $bindDefault.Json.outfits) {
        $riveDefaultOutfit = @($bindDefault.Json.outfits) | Where-Object { [string]$_.id -eq 'default' } | Select-Object -First 1
        if ($riveDefaultOutfit) { $riveDefaultAppearanceId = [string]$riveDefaultOutfit.appearance_id }
    }
    Check (-not [string]::IsNullOrWhiteSpace($riveDefaultAppearanceId)) 'Rive default outfit has an appearance_id' "appearance_id=$riveDefaultAppearanceId"

    $noGarments = Invoke-ApiJson -Method PUT -Path "/api/avatar/characters/$profileId/appearances/$riveDefaultAppearanceId" -Json ('{"garments_off":["' + $targetGarmentId + '"]}') -Name 'garments-off-non-form-b'
    $noGarmentsCode = if ($noGarments.Json) { [string]$noGarments.Json.code } else { '' }
    Check ($noGarments.Status -eq 422) 'non-empty garments_off on a non-form-B appearance answers 422' "status=$($noGarments.Status) body=$($noGarments.Body)"
    Check ($noGarmentsCode -eq 'no_garments') 'non-form-B garments_off code is no_garments' "code=$noGarmentsCode body=$($noGarments.Body)"

    $clearGarments = Invoke-ApiJson -Method PUT -Path $clothesUpdatePath -Json '{"garments_off":[]}' -Name 'garments-off-empty'
    Check ($clearGarments.Status -eq 200) 'empty garments_off on the clothes default answers 200' "status=$($clearGarments.Status) body=$($clearGarments.Body)"
    $manifestOn = Invoke-ApiText -Method GET -Path $clothesManifestPath -Name 'manifest-clothes-all-on'
    Check ($manifestOn.Status -eq 200) 'manifest after clearing garments_off answers 200' "status=$($manifestOn.Status) body=$($manifestOn.Body)"
    $offAfterClear = if ($manifestOn.Json -and $manifestOn.Json.garments_off) { @($manifestOn.Json.garments_off) } else { @() }
    $onAfterClear = if ($manifestOn.Json -and $manifestOn.Json.garments) { @($manifestOn.Json.garments | ForEach-Object { [string]$_.library_item_id }) } else { @() }
    Check ($offAfterClear.Count -eq 0) 'empty list clears manifest garments_off' "off=$($offAfterClear.Count)"
    Check ($onAfterClear -contains $targetGarmentId -and $onAfterClear.Count -eq 6) 'empty list puts the switched-off garment back under manifest garments' "on=$($onAfterClear -join ',') target=$targetGarmentId"
} catch {
    Write-Host "FAIL  unexpected error: $($_.Exception.Message)"
    $script:failCount++
} finally {
    Write-Host "Summary: $($script:passCount) passed, $($script:failCount) failed"
    if ($cleanupWorkDir -and (Test-Path -LiteralPath $WorkDir)) {
        Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($script:failCount -gt 0) {
    exit 1
}
exit 0
