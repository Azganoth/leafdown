#Requires -Version 7.3
param(
    [Parameter(Mandatory)][string] $BundleDirectory
)

$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Installer verification requires Windows.' }

function Get-SingleBundleFile([string] $Directory, [string] $Filter, [switch] $Recurse) {
    $files = @(Get-ChildItem -LiteralPath $Directory -Filter $Filter -File -Force -Recurse:$Recurse)
    if ($files.Count -ne 1) {
        throw "Expected one $Filter in $Directory, found $($files.Count)."
    }
    return $files[0]
}

function Test-NoticePayload([string] $Label, [string] $Directory, [hashtable] $Hashes) {
    foreach ($file in $Hashes.Keys) {
        $path = Join-Path $Directory $file
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "$Label is missing $file."
        }
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $Hashes[$file]) {
            throw "$Label has different contents for $file."
        }
    }
    $files = @(Get-ChildItem -LiteralPath (Join-Path $Directory 'blocksuite-patches') -File -Force -Recurse)
    $expected = @($Hashes.Keys -like 'blocksuite-patches/*')
    if ($files.Count -ne $expected.Count) { throw "$Label contains unexpected BlockSuite patches." }
    foreach ($file in 'cargo-notices.txt', 'lancert/LICENSE') {
        if (!$Hashes.ContainsKey($file) -and (Test-Path -LiteralPath (Join-Path $Directory $file))) {
            throw "$Label unexpectedly contains $file."
        }
    }
    Write-Host "Verified $($Hashes.Count) files in $Label."
}

$bundle = (Resolve-Path -LiteralPath $BundleDirectory).ProviderPath
$nsis = Get-SingleBundleFile (Join-Path $bundle 'nsis') '*.exe'
$msi = Get-SingleBundleFile (Join-Path $bundle 'msi') '*.msi'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
Push-Location $root
try {
    pnpm licenses:generate --verify
    if ($LASTEXITCODE) { throw 'Generated notices differ from the reviewed dependencies.' }
} finally {
    Pop-Location
}
$tauri = Join-Path $root 'src-tauri'
$config = Get-Content -LiteralPath (Join-Path $tauri 'tauri.conf.json') -Raw | ConvertFrom-Json -AsHashtable
$resources = $config.bundle.resources
$required = @{
    '../LICENSE' = 'leafdown-license.txt'
    '../public/blocksuite-notices.txt' = 'blocksuite-notices.txt'
    '../licenses/npm.txt' = 'npm-notices.txt'
    '../licenses/cargo.txt' = 'cargo-notices.txt'
    '../patches/blocksuite-*.patch' = 'blocksuite-patches/'
    'windows/lancert/' = 'lancert/'
}
$hashes = @{}
foreach ($source in $required.Keys) {
    $name = $required[$source]
    if ($resources[$source] -cne $name) { throw "Unexpected Tauri resource mapping for $source." }
    if ($name.EndsWith('.txt')) {
        $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $tauri $source) -Algorithm SHA256).Hash
    }
}
$patches = @(Get-ChildItem -LiteralPath (Join-Path $root 'patches') -Filter 'blocksuite-*.patch' -File)
if (!$patches.Count) { throw 'No BlockSuite patches found.' }
foreach ($patch in $patches) {
    $hashes["blocksuite-patches/$($patch.Name)"] = (Get-FileHash -LiteralPath $patch.FullName -Algorithm SHA256).Hash
}
$browserHashes = $hashes.Clone()
$browserHashes.Remove('cargo-notices.txt')
Test-NoticePayload 'browser assets' (Join-Path $root 'dist-browser/assets') $browserHashes
Test-NoticePayload 'desktop assets' (Join-Path $root 'dist/assets') $hashes
$hashes['lancert/LICENSE'] = (Get-FileHash -LiteralPath (Join-Path $tauri 'windows/lancert/LICENSE') -Algorithm SHA256).Hash

$temporary = [IO.Directory]::CreateTempSubdirectory('leafdown-licenses-').FullName
try {
    $nsisImage = Join-Path $temporary 'nsis'
    & 7z.exe x -tNSIS -y -bd "-o$nsisImage" -- $nsis.FullName | Out-Null
    if ($LASTEXITCODE) { throw "NSIS extraction failed with exit code $LASTEXITCODE." }
    $app = Get-SingleBundleFile $nsisImage 'leafdown.exe' -Recurse
    Test-NoticePayload 'NSIS installer' $app.DirectoryName $hashes

    $msiImage = Join-Path $temporary 'msi'
    $process = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -Wait -PassThru -WindowStyle Hidden -ArgumentList @(
        '/a', ('"{0}"' -f $msi.FullName), '/qn', '/norestart', ('TARGETDIR="{0}"' -f $msiImage))
    if ($process.ExitCode) { throw "MSI administrative extraction failed with exit code $($process.ExitCode)." }
    $app = Get-SingleBundleFile $msiImage 'leafdown.exe' -Recurse
    Test-NoticePayload 'MSI installer' $app.DirectoryName $hashes
} finally {
    $parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $target = Get-Item -LiteralPath $temporary -Force
    if ($target.Parent.FullName -ne $parent -or !$target.Name.StartsWith('leafdown-licenses-') -or
        ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected temporary directory, leaving it intact at $temporary."
    }
    Remove-Item -LiteralPath $target.FullName -Recurse -Force
}
