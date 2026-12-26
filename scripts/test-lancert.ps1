#Requires -Version 7.3
param(
    [Parameter(Mandatory)][string] $Archive,
    [Parameter(Mandatory)][string] $LancertServer,
    [Parameter(Mandatory)][string] $Pebble,
    [Parameter(Mandatory)][string] $PebbleSource
)

$ErrorActionPreference = 'Stop'
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$serverPath = (Resolve-Path -LiteralPath $LancertServer).Path
$pebblePath = (Resolve-Path -LiteralPath $Pebble).Path
$source = (Resolve-Path -LiteralPath $PebbleSource).Path
$temporary = [IO.Directory]::CreateTempSubdirectory('leafdown-acme-').FullName
$dns = $null
$authority = $null
$variables = @('LEAFDOWN_LANCERT_ARCHIVE', 'LEAFDOWN_PEBBLE_CA', 'LEAFDOWN_PEBBLE_ROOT',
    'LANCERT_IP_HASH_SALT', 'LANCERT_ZONE', 'SSLMATE_API_KEY', 'PEBBLE_VA_NOSLEEP',
    'LANCERT_STATIC_TXT', 'LANCERT_STATIC_MX', 'LANCERT_STATIC_CNAME', 'LANCERT_TRUSTED_PROXY',
    'PEBBLE_VA_ALWAYS_VALID', 'PEBBLE_WFE_NONCEREJECT')
$previous = @{}
foreach ($name in $variables) { $previous[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    $env:LEAFDOWN_LANCERT_ARCHIVE = $archivePath
    $env:LEAFDOWN_PEBBLE_CA = Join-Path $source 'test/certs/pebble.minica.pem'
    $env:LEAFDOWN_PEBBLE_ROOT = Join-Path $temporary 'root.pem'
    $env:LANCERT_IP_HASH_SALT = [Guid]::NewGuid().ToString()
    $env:LANCERT_ZONE = 'lancert.test.'
    $env:LANCERT_STATIC_TXT = $null
    $env:LANCERT_STATIC_MX = $null
    $env:LANCERT_STATIC_CNAME = $null
    $env:LANCERT_TRUSTED_PROXY = $null
    $env:SSLMATE_API_KEY = $null
    $env:PEBBLE_VA_NOSLEEP = '1'
    $env:PEBBLE_VA_ALWAYS_VALID = $null
    $env:PEBBLE_WFE_NONCEREJECT = '0'
    $config = Get-Content -Raw -LiteralPath (Join-Path $source 'test/config/pebble-config.json') | ConvertFrom-Json
    $config.pebble.listenAddress = '127.0.0.1:14000'
    $config.pebble.managementListenAddress = '127.0.0.1:15000'
    $config.pebble.certificate = Join-Path $source $config.pebble.certificate
    $config.pebble.privateKey = Join-Path $source $config.pebble.privateKey
    $config.pebble.profiles = @{ default = @{ description = 'Expiring test certificate'; validityPeriod = 45 } }
    $config.pebble.retryAfter.authz = 1
    $config.pebble.retryAfter.order = 1
    $config | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $temporary 'pebble.json')
    $dns = Start-Process -FilePath $serverPath -WorkingDirectory $temporary -PassThru -WindowStyle Hidden -ArgumentList @(
        '-data-dir', 'data', '-dns-addr', '127.0.0.1:15353', '-http-addr', '127.0.0.1:18443', '-server-ip', '192.0.2.1')
    $authority = Start-Process -FilePath $pebblePath -WorkingDirectory $temporary -PassThru -WindowStyle Hidden -ArgumentList @(
        '-config', 'pebble.json', '-dnsserver', '127.0.0.1:15353')
    foreach ($port in 18443, 14000, 15000) {
        $deadline = [datetime]::UtcNow.AddSeconds(30)
        do {
            if ($dns.HasExited -or $authority.HasExited -or [datetime]::UtcNow -ge $deadline) {
                throw "Isolated service failed to bind on loopback port $port."
            }
            $client = [Net.Sockets.TcpClient]::new()
            try { $client.Connect('127.0.0.1', $port) }
            catch { Start-Sleep -Milliseconds 250 }
            finally { $ready = $client.Connected; $client.Dispose() }
        } until ($ready)
    }
    node -e @'
const fs = require("node:fs")
require("node:https").get("https://127.0.0.1:15000/roots/0", {
  ca: fs.readFileSync(process.env.LEAFDOWN_PEBBLE_CA)
}, res => {
  if (res.statusCode !== 200) throw Error("Missing local ACME root")
  res.pipe(fs.createWriteStream(process.env.LEAFDOWN_PEBBLE_ROOT))
})
'@
    if ($LASTEXITCODE) { throw 'Cannot read the isolated test root.' }
    cargo test --manifest-path "$PSScriptRoot/../src-tauri/Cargo.toml" --lib packaged_lancert -- --ignored
    if ($LASTEXITCODE) { throw 'Packaged Lancert test failed.' }
} finally {
    foreach ($process in @($authority, $dns)) {
        if ($process -and !$process.HasExited) {
            Stop-Process -InputObject $process -Force
            $process.WaitForExit()
        }
    }
    foreach ($name in $variables) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
    $root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    if ([IO.Path]::GetDirectoryName($temporary) -eq $root.TrimEnd('\') -and
        [IO.Path]::GetFileName($temporary).StartsWith('leafdown-acme-')) {
        Remove-Item -LiteralPath $temporary -Recurse -Force
    }
}
