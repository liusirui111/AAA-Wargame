[CmdletBinding()]
param(
    [int]$Port = 19146,
    [string]$DataDir = 'data/rooms',
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$binary = Join-Path $root 'bin/wargame.exe'

if (-not $SkipBuild) {
    & (Join-Path $PSScriptRoot 'build.ps1')
    if ($LASTEXITCODE -ne 0) {
        throw "Build failed (exit code $LASTEXITCODE)"
    }
}

if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw "Server binary not found: $binary"
}

Push-Location $root
try {
    & $binary '-addr' "127.0.0.1:$Port" '-data' $DataDir '-web' 'web/dist'
    if ($LASTEXITCODE -ne 0) {
        throw "Server stopped with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}
