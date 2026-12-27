# e2e/scripts/bundle-relay.ps1
#
# Minimal host-side HTTP relay for Maestro flows that need the embedded
# engine's management API from inside the maestro-runner container.
#
# The embedded engine listens on the device's loopback only. The host reaches
# it through `adb forward`; the container cannot reach that loopback listener.
# Run this relay on the Windows host. Flow scripts call it at
# http://host.docker.internal:<Port> through Maestro's JavaScript `http` client.
#
# BINDING (security): by default the relay listens only on IPv4 loopback
# (127.0.0.1) and the host's WSL/Docker virtual adapter IPv4 address(es)
# (Hyper-V/WSL/Docker vEthernet adapters). It does NOT listen on all
# interfaces. Use -BindAddress <ip> to replace the auto-detected non-loopback
# address(es) (loopback remains bound), or -BindAll as an explicit opt-in that
# prints a warning and binds 0.0.0.0.
#
# With no -TargetUrl, the relay discovers the current management port over adb:
# the embedded sidecar picks a random loopback port on every boot, and a
# compose run reinstalls the APK before Maestro starts, so a fixed pre-run
# forward would go stale. The relay scans the device's loopback listeners,
# probes each through a temporary adb forward, and caches the management one.
# Pass -TargetUrl http://127.0.0.1:<port> to pin an existing forward instead.
#
# The relay injects the engine's built-in development admin key
# (`X-Admin-API-Key: admin`, runbook section 7) so flow scripts do not carry a
# credential and are unaffected by client header-forwarding quirks. It is a
# local-only test aid: stop it when the run is over.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File e2e\scripts\bundle-relay.ps1 `
#     -Port 37242
#   # override the non-loopback bind address:
#   ... -BindAddress 172.20.96.1 -Port 37242
#   # explicit all-interface opt-in (prints a warning):
#   ... -BindAll -Port 37242
#   # pin an existing forward instead of auto-discovery:
#   ... -TargetUrl http://127.0.0.1:<management-port> -Port 37242

[CmdletBinding()]
param(
    [string]$TargetUrl,

    [int]$Port = 37242,

    [string]$AdminKey = 'admin',

    [string]$Serial,

    [string[]]$BindAddress,

    [switch]$BindAll
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

$dynamic = [string]::IsNullOrWhiteSpace($TargetUrl)
$fixedBase = ''
if (-not $dynamic) {
    $targetUri = [Uri]$TargetUrl
    $fixedBase = $targetUri.GetLeftPart([UriPartial]::Authority).TrimEnd('/')
    if ([string]::IsNullOrWhiteSpace($fixedBase)) {
        throw "TargetUrl must include a scheme and host: $TargetUrl"
    }
}

$adbBase = @()
if (-not [string]::IsNullOrWhiteSpace($Serial)) {
    $adbBase += @('-s', $Serial)
}

function Get-DefaultBindAddresses {
    $result = New-Object System.Collections.Generic.List[string]
    [void]$result.Add('127.0.0.1')

    try {
        $ipAddresses = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object {
            $_.IPAddress -notlike '127.*' -and $_.AddressState -ne 'Deprecated'
        })
        foreach ($ip in $ipAddresses) {
            $alias = [string]$ip.InterfaceAlias
            $adapter = $null
            try {
                $adapter = Get-NetAdapter -InterfaceIndex $ip.InterfaceIndex -ErrorAction Stop
            } catch {
                $adapter = $null
            }
            $description = if ($adapter) { [string]$adapter.InterfaceDescription } else { '' }
            if ($alias -match '(?i)WSL|Docker' -or $description -match '(?i)Hyper-V|Docker|WSL') {
                if (-not $result.Contains([string]$ip.IPAddress)) {
                    [void]$result.Add([string]$ip.IPAddress)
                }
            }
        }
    } catch {
        Write-Warning "[bundle-relay] could not auto-detect WSL/Docker adapters: $($_.Exception.Message)"
    }

    if ($result.Count -le 1) {
        Write-Warning "[bundle-relay] no WSL/Docker virtual adapter IPv4 address found; default binding is loopback only"
    }
    return @($result)
}

$bindAddresses = @()
if ($BindAll) {
    if ($BindAddress -and $BindAddress.Count -gt 0) {
        throw 'Use either -BindAddress or -BindAll, not both'
    }
    $bindAddresses = @('0.0.0.0')
    Write-Warning '[bundle-relay] -BindAll: listening on every IPv4 interface; this exposes the dev management relay to your LAN/other adapters'
} elseif ($BindAddress -and $BindAddress.Count -gt 0) {
    $bindAddresses = @('127.0.0.1')
    foreach ($candidate in $BindAddress) {
        foreach ($part in ([string]$candidate -split ',')) {
            $text = $part.Trim()
            if ([string]::IsNullOrWhiteSpace($text)) { continue }
            $parsed = $null
            if (-not [System.Net.IPAddress]::TryParse($text, [ref]$parsed) -or
                $parsed.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
                throw "BindAddress must be an IPv4 address: $text"
            }
            if ($parsed.Equals([System.Net.IPAddress]::Any)) {
                throw '0.0.0.0 is not accepted as -BindAddress; pass -BindAll explicitly to bind every interface'
            }
            if ($bindAddresses -notcontains $parsed.IPAddressToString) {
                $bindAddresses += $parsed.IPAddressToString
            }
        }
    }
    if ($bindAddresses.Count -eq 1) {
        # The caller passed only 127.0.0.1 or an equivalent loopback override.
        Write-Host '[bundle-relay] -BindAddress resolved to loopback only'
    }
} else {
    $bindAddresses = @(Get-DefaultBindAddresses)
}

$script:client = [System.Net.Http.HttpClient]::new()
$script:client.Timeout = [TimeSpan]::FromSeconds(120)
$script:resolvedBase = $fixedBase

function Resolve-ManagementBase {
    $lines = @(& adb @adbBase shell netstat -ltn 2>$null)
    if ($LASTEXITCODE -ne 0) {
        throw 'adb shell netstat failed while discovering the management port'
    }
    $devicePorts = @()
    foreach ($line in $lines) {
        $text = [string]$line
        if ($text -match '127\.0\.0\.1:(\d+)') {
            $p = [int]$Matches[1]
            if ($devicePorts -notcontains $p) {
                $devicePorts += $p
            }
        }
    }
    if ($devicePorts.Count -eq 0) {
        throw 'no loopback listeners found on the device'
    }

    $probeClient = [System.Net.Http.HttpClient]::new()
    $probeClient.Timeout = [TimeSpan]::FromSeconds(5)
    try {
        foreach ($devicePort in $devicePorts) {
            $probeListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
            $probeListener.Start()
            $localPort = ([System.Net.IPEndPoint]$probeListener.LocalEndpoint).Port
            $probeListener.Stop()
            & adb @adbBase forward "tcp:$localPort" "tcp:$devicePort" | Out-Null
            $ok = $false
            try {
                $probeReq = [System.Net.Http.HttpRequestMessage]::new(
                    [System.Net.Http.HttpMethod]::Get,
                    "http://127.0.0.1:$localPort/api/avatar/sets")
                try {
                    [void]$probeReq.Headers.TryAddWithoutValidation('X-Admin-API-Key', $AdminKey)
                    $probeResp = $probeClient.SendAsync($probeReq).GetAwaiter().GetResult()
                    try {
                        if ([int]$probeResp.StatusCode -eq 200) {
                            $probeBody = $probeResp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                            if ($probeBody -match '"items"') {
                                $ok = $true
                            }
                        }
                    } finally {
                        $probeResp.Dispose()
                    }
                } finally {
                    $probeReq.Dispose()
                }
            } catch {
                $ok = $false
            }
            if ($ok) {
                Write-Host "[bundle-relay] discovered management API at device port $devicePort (host 127.0.0.1:$localPort)"
                return "http://127.0.0.1:$localPort"
            }
            & adb @adbBase forward --remove "tcp:$localPort" | Out-Null
        }
    } finally {
        $probeClient.Dispose()
    }
    throw 'could not find the management API among the device loopback ports'
}

function Handle-Client {
    param([System.Net.Sockets.TcpClient]$tcp)

    $tcp.ReceiveTimeout = 30000
    $tcp.SendTimeout = 30000
    $stream = $tcp.GetStream()
    $buffer = New-Object byte[] 8192
    $collected = New-Object System.IO.MemoryStream
    $headerEnd = -1

    while ($headerEnd -lt 0) {
        $read = $stream.Read($buffer, 0, $buffer.Length)
        if ($read -le 0) { break }
        $collected.Write($buffer, 0, $read)
        $arr = $collected.ToArray()
        for ($i = 0; $i -le $arr.Length - 4; $i++) {
            if ($arr[$i] -eq 13 -and $arr[$i + 1] -eq 10 -and $arr[$i + 2] -eq 13 -and $arr[$i + 3] -eq 10) {
                $headerEnd = $i
                break
            }
        }
    }
    if ($headerEnd -lt 0) {
        return
    }

    $all = $collected.ToArray()
    $headerText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headerEnd)
    $lines = $headerText -split "`r`n"
    $requestLine = $lines[0] -split ' '
    if ($requestLine.Count -lt 2) {
        return
    }
    $method = $requestLine[0]
    $path = $requestLine[1]

    $headers = @{}
    $contentLength = 0
    for ($i = 1; $i -lt $lines.Count; $i++) {
        $colon = $lines[$i].IndexOf(':')
        if ($colon -le 0) { continue }
        $name = $lines[$i].Substring(0, $colon).Trim()
        $value = $lines[$i].Substring($colon + 1).Trim()
        $lower = $name.ToLowerInvariant()
        $headers[$lower] = $value
        if ($lower -eq 'content-length') {
            $contentLength = [int]$value
        }
    }

    $bodyStart = $headerEnd + 4
    $already = $all.Length - $bodyStart
    $bodyBytes = [byte[]]@()
    if ($contentLength -gt 0) {
        $body = New-Object System.IO.MemoryStream
        if ($already -gt 0) {
            $body.Write($all, $bodyStart, $already)
        }
        $remaining = $contentLength - $already
        while ($remaining -gt 0) {
            $read = $stream.Read($buffer, 0, [Math]::Min($buffer.Length, $remaining))
            if ($read -le 0) { break }
            $body.Write($buffer, 0, $read)
            $remaining -= $read
        }
        $bodyBytes = $body.ToArray()
    } elseif ($already -gt 0) {
        $bodyBytes = New-Object byte[] $already
        [Array]::Copy($all, $bodyStart, $bodyBytes, 0, $already)
    }

    $response = $null
    for ($attempt = 0; $attempt -lt 2; $attempt++) {
        if ($dynamic -and [string]::IsNullOrWhiteSpace($script:resolvedBase)) {
            $script:resolvedBase = Resolve-ManagementBase
        }
        $usedBase = if ($dynamic) { $script:resolvedBase } else { $fixedBase }
        if ($path.StartsWith('http://') -or $path.StartsWith('https://')) {
            $uri = [Uri]$path
        } else {
            $uri = [Uri]($usedBase + $path)
        }
        $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($method), $uri)
        try {
            if ($bodyBytes.Length -gt 0) {
                $request.Content = [System.Net.Http.ByteArrayContent]::new($bodyBytes)
            }
            $skipRequest = @('host', 'connection', 'content-length', 'proxy-connection', 'transfer-encoding', 'expect')
            foreach ($name in $headers.Keys) {
                if ($skipRequest -contains $name) { continue }
                $value = $headers[$name]
                if (-not $request.Headers.TryAddWithoutValidation($name, $value)) {
                    if ($request.Content) {
                        [void]$request.Content.Headers.TryAddWithoutValidation($name, $value)
                    }
                }
            }
            [void]$request.Headers.Remove('X-Admin-API-Key')
            [void]$request.Headers.TryAddWithoutValidation('X-Admin-API-Key', $AdminKey)
            try {
                $response = $script:client.SendAsync($request).GetAwaiter().GetResult()
                break
            } catch {
                if ($dynamic -and $attempt -eq 0) {
                    $script:resolvedBase = ''
                    continue
                }
                throw
            }
        } finally {
            $request.Dispose()
        }
    }

    try {
        $responseBody = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
        $reason = if ([string]::IsNullOrEmpty($response.ReasonPhrase)) { '' } else { ' ' + $response.ReasonPhrase }
        $responseHeader = "HTTP/1.1 $([int]$response.StatusCode)$reason`r`n"
        $skipResponse = @('transfer-encoding', 'connection', 'content-length', 'keep-alive', 'proxy-authenticate')
        foreach ($header in $response.Headers) {
            if ($skipResponse -contains $header.Key.ToLowerInvariant()) { continue }
            foreach ($value in $header.Value) {
                $responseHeader += "$($header.Key): $value`r`n"
            }
        }
        foreach ($header in $response.Content.Headers) {
            if ($skipResponse -contains $header.Key.ToLowerInvariant()) { continue }
            foreach ($value in $header.Value) {
                $responseHeader += "$($header.Key): $value`r`n"
            }
        }
        $responseHeader += "Content-Length: $($responseBody.Length)`r`nConnection: close`r`n`r`n"
        $headBytes = [System.Text.Encoding]::ASCII.GetBytes($responseHeader)
        $stream.Write($headBytes, 0, $headBytes.Length)
        if ($responseBody.Length -gt 0) {
            $stream.Write($responseBody, 0, $responseBody.Length)
        }
        $stream.Flush()
        Write-Host "[bundle-relay] $method $path -> $([int]$response.StatusCode)"
    } finally {
        $response.Dispose()
    }
}

$listeners = New-Object System.Collections.Generic.List[System.Net.Sockets.TcpListener]
try {
    foreach ($address in $bindAddresses) {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse($address), $Port)
        $listener.Start()
        [void]$listeners.Add($listener)
    }
    $bound = ($bindAddresses | ForEach-Object { "${_}:$Port" }) -join ', '
    if ($dynamic) {
        Write-Host "[bundle-relay] listening on $bound (management port auto-discovered over adb)"
    } else {
        Write-Host "[bundle-relay] listening on $bound -> $fixedBase"
    }

    while ($true) {
        $didWork = $false
        foreach ($listener in $listeners) {
            while ($listener.Pending()) {
                $didWork = $true
                $tcp = $listener.AcceptTcpClient()
                try {
                    Handle-Client -tcp $tcp
                } catch {
                    Write-Warning "[bundle-relay] $($_.Exception.Message)"
                } finally {
                    $tcp.Close()
                }
            }
        }
        if (-not $didWork) {
            Start-Sleep -Milliseconds 25
        }
    }
} finally {
    foreach ($listener in $listeners) {
        try { $listener.Stop() } catch { }
    }
    $script:client.Dispose()
}
