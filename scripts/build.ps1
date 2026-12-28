[CmdletBinding()]
param(
    [switch]$Linux,
    [switch]$SkipNpmInstall
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$webDir = Join-Path $root 'web'
$binDir = Join-Path $root 'bin'

function Invoke-Checked {
    param(
        [string]$FilePath,
        [string[]]$ArgumentList,
        [string]$Step
    )

    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "Step failed: $Step (exit code $LASTEXITCODE)"
    }
}

Push-Location $webDir
try {
if (-not (Test-Path -LiteralPath (Join-Path $webDir 'node_modules') -PathType Container)) {
    if ($SkipNpmInstall) {
        throw 'web/node_modules is missing and npm installation was skipped.'
    }
    Invoke-Checked -FilePath 'npm.cmd' -ArgumentList @('ci') -Step 'npm ci'
}

    Invoke-Checked -FilePath 'npm.cmd' -ArgumentList @('run', 'build') -Step 'frontend build'
}
finally {
    Pop-Location
}

New-Item -ItemType Directory -Path $binDir -Force | Out-Null
Push-Location $root
try {
if ($Linux) {
    $oldOS, $oldArch, $oldCgo = $env:GOOS, $env:GOARCH, $env:CGO_ENABLED
    $env:GOOS = 'linux'
    $env:GOARCH = 'amd64'
    $env:CGO_ENABLED = '0'
    try {
        Invoke-Checked -FilePath 'go' -ArgumentList @('build', '-trimpath', '-o', (Join-Path $binDir 'wargame-linux-amd64'), '.') -Step 'Linux server build'
    }
    finally {
        $env:GOOS, $env:GOARCH, $env:CGO_ENABLED = $oldOS, $oldArch, $oldCgo
    }
}
else {
    Invoke-Checked -FilePath 'go' -ArgumentList @('build', '-trimpath', '-o', (Join-Path $binDir 'wargame.exe'), '.') -Step 'Windows server build'
}
}
finally {
    Pop-Location
}
