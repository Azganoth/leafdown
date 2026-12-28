#Requires -Version 7.3
param(
    [Parameter(Mandatory)]
    [ValidateSet('nsis', 'msi')]
    [string] $Format
)

$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or !$env:RUNNER_TEMP) {
    throw 'Run this lifecycle check on a disposable GitHub Actions Windows runner.'
}

Add-Type -Path (Join-Path $PSScriptRoot 'verify-alpha8-shell.cs')
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
$testRoot = Join-Path $env:RUNNER_TEMP 'leafdown-installer-check'
$installRoot = Join-Path $testRoot 'Installed Leafdown'
$app = Join-Path $installRoot 'leafdown.exe'
$progId = 'Leafdown.Markdown'
$previousVersion = '0.1.0-alpha.5'
$candidateVersion = '0.1.0-alpha.8'
$extensions = @('md', 'markdown', 'mdown', 'mkd')
$defaults = @{}
$uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)

function Get-LeafdownRegistration {
    Get-ItemProperty -Path $uninstallRoots -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -eq 'Leafdown' }
}

function Invoke-Installer([string] $File, [string[]] $Arguments) {
    $installer = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -Wait -PassThru
    if ($installer.ExitCode -ne 0) {
        throw "$File exited with code $($installer.ExitCode)."
    }
}

function Install-Leafdown([string] $Package, [string] $Phase) {
    if ($Format -eq 'msi') {
        $log = Join-Path $testRoot "$Phase.log"
        Invoke-Installer "$env:SystemRoot\System32\msiexec.exe" @(
            '/i', ('"{0}"' -f $Package), '/qn', '/norestart', '/l*v', ('"{0}"' -f $log),
            ('INSTALLDIR="{0}"' -f $installRoot)
        )
    } else {
        Invoke-Installer $Package @('/S', "/D=$installRoot")
    }
}

function Assert-Installed([string] $Version) {
    $entries = @(Get-LeafdownRegistration)
    $actual = (Get-Item -LiteralPath $app).VersionInfo.ProductVersion
    if ($entries.Count -ne 1 -or $actual -ne $Version) {
        throw "Expected one installed Leafdown $Version. Found $($entries.Count) registrations and binary version '$actual'."
    }
    Write-Host "Installed Leafdown $actual with one uninstall entry."
}

function Get-AssociationDefault([string] $Extension) {
    $class = Get-Item -LiteralPath "Registry::HKEY_CLASSES_ROOT\.$Extension" -ErrorAction SilentlyContinue
    $choice = Get-Item -LiteralPath "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$Extension\UserChoice" -ErrorAction SilentlyContinue
    $chosenProgram = ${choice}?.GetValue('ProgId')
    [ordered]@{
        ClassDefault = ${class}?.GetValue('')
        UserChoice = $chosenProgram
        ChosenExecutable = if ($chosenProgram) { [LeafdownInstallerShell]::DefaultExecutable(".$Extension") }
    } | ConvertTo-Json -Compress
}

function Assert-Default([string] $Extension) {
    $actual = Get-AssociationDefault $Extension
    if ($actual -ne $defaults[$Extension]) {
        throw "The default for .$Extension changed from $($defaults[$Extension]) to $actual."
    }
}

function Assert-OpenWith([string] $Phase) {
    $commandKey = Get-Item -LiteralPath "Registry::HKEY_CLASSES_ROOT\$progId\shell\open\command"
    if ($commandKey.GetValue('') -ne ('"{0}" "%1"' -f $app)) {
        throw "The Open with command does not target the installed executable and document."
    }
    foreach ($extension in $extensions) {
        $key = Get-Item -LiteralPath "Registry::HKEY_CLASSES_ROOT\.$extension\OpenWithProgids"
        if ($progId -notin $key.GetValueNames()) { throw "Missing Open with registration for .$extension." }
        Assert-Default $extension

        $fixture = Join-Path $testRoot "$Phase test document.$extension"
        $text = "# Leafdown $Phase fixture for .$extension"
        Set-Content -LiteralPath $fixture -Value $text -NoNewline
        [LeafdownInstallerShell]::OpenWith($fixture, $app)

        $appProcess = $null
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while ($clock.Elapsed.TotalSeconds -lt 30) {
            $launched = Get-CimInstance Win32_Process -Filter "Name='leafdown.exe'" |
                Where-Object { $_.ExecutablePath -eq $app -and $_.CommandLine.Contains($fixture) } |
                Select-Object -First 1
            if ($launched) {
                $appProcess = Get-Process -Id $launched.ProcessId -ErrorAction SilentlyContinue
                if ($appProcess -and $appProcess.MainWindowHandle -ne 0) { break }
            }
            Start-Sleep -Milliseconds 250
        }
        if (!$appProcess -or $appProcess.MainWindowHandle -eq 0) {
            throw "Open with did not start an installed Leafdown window for $fixture."
        }
        [void]$appProcess.CloseMainWindow()
        if (!$appProcess.WaitForExit(2000)) {
            $appProcess.Kill()
            if (!$appProcess.WaitForExit(5000)) { throw "Could not stop the fixture process for $fixture." }
        }
        if ((Get-Content -LiteralPath $fixture -Raw) -ne $text) { throw "Open with modified $fixture." }
        Assert-Default $extension
        Write-Host "$Phase Open with .$extension launched Leafdown with the selected file and preserved the default association."
    }
}

function Uninstall-Leafdown([string] $Phase) {
    if ($Format -eq 'msi') {
        $entry = @(Get-LeafdownRegistration)[0]
        if ($entry.PSChildName -notmatch '^\{[0-9a-f-]{36}\}$') { throw 'MSI product code not found.' }
        $log = Join-Path $testRoot "$Phase.log"
        Invoke-Installer "$env:SystemRoot\System32\msiexec.exe" @(
            '/x', $entry.PSChildName, '/qn', '/norestart', '/l*v', ('"{0}"' -f $log)
        )
    } else {
        Invoke-Installer (Join-Path $installRoot 'uninstall.exe') @('/S')
    }
    if ((Test-Path -LiteralPath $app) -or @(Get-LeafdownRegistration).Count) {
        throw 'Uninstall left the executable or an uninstall entry.'
    }
    if (Test-Path -LiteralPath "Registry::HKEY_CLASSES_ROOT\$progId") {
        throw "Uninstall left the $progId handler registration."
    }
    foreach ($extension in $extensions) {
        $key = Get-Item -LiteralPath "Registry::HKEY_CLASSES_ROOT\.$extension\OpenWithProgids" -ErrorAction SilentlyContinue
        if ($key -and $progId -in $key.GetValueNames()) { throw "Uninstall left the .$extension registration." }
        if ([LeafdownInstallerShell]::OffersOpenWith(".$extension", $app)) {
            throw "The Windows Shell still offers the removed executable for .$extension."
        }
        Assert-Default $extension
    }
    Write-Host "$Phase removed Leafdown and its Open with registrations and preserved all four defaults."
}

if (@(Get-LeafdownRegistration).Count -or (Test-Path -LiteralPath "Registry::HKEY_CLASSES_ROOT\$progId")) {
    throw 'Start from a Windows runner with no Leafdown installation.'
}
New-Item -ItemType Directory -Path $testRoot | Out-Null
foreach ($extension in $extensions) {
    $defaults[$extension] = Get-AssociationDefault $extension
    $inferred = [LeafdownInstallerShell]::DefaultExecutable(".$extension")
    Write-Host "Initial association for .$extension is $($defaults[$extension]); Shell resolves to $inferred."
}

$suffix = if ($Format -eq 'msi') { '_x64_en-US.msi' } else { '_x64-setup.exe' }
$previousName = "Leafdown_$previousVersion$suffix"
$previous = Join-Path $testRoot $previousName
$candidate = Join-Path $root "src-tauri/target/release/bundle/$Format/Leafdown_$candidateVersion$suffix"
$expected = if ($Format -eq 'msi') {
    'ba5737548d132e6d9432ca2f2114c5c7e65ff801f0d3104a01492d2ff141470b'
} else {
    'cbdb45dbcf4ebd2696626a469b2f0cf9fa066edb1651e5096639438090817689'
}
Invoke-WebRequest -Uri "https://github.com/Azganoth/leafdown/releases/download/v$previousVersion/$previousName" `
    -OutFile $previous
if ((Get-FileHash -LiteralPath $previous).Hash -ne $expected) { throw 'The previous installer did not match its published digest.' }
Write-Host "$Format candidate SHA-256 $((Get-FileHash -LiteralPath $candidate).Hash)"

Install-Leafdown $candidate 'fresh-install'
Assert-Installed $candidateVersion
Assert-OpenWith 'fresh install'
Uninstall-Leafdown 'fresh-uninstall'

Install-Leafdown $previous 'previous-install'
Assert-Installed $previousVersion
Install-Leafdown $candidate 'upgrade'
Assert-Installed $candidateVersion
Assert-OpenWith 'upgrade'
Uninstall-Leafdown 'upgrade-uninstall'
