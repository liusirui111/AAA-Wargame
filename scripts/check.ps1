[CmdletBinding()]
param(
    [string]$SmokeUrl
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Invoke-Checked {
    param(
        [string]$FilePath,
        [string[]]$ArgumentList,
        [string]$Step,
        [string]$WorkingDirectory = $root
    )

    Push-Location $WorkingDirectory
    try {
        & $FilePath @ArgumentList
        if ($LASTEXITCODE -ne 0) {
            throw "Step failed: $Step (exit code $LASTEXITCODE)"
        }
    }
    finally {
        Pop-Location
    }
}

Invoke-Checked -FilePath 'go' -ArgumentList @('test', './...') -Step 'Go tests'
Invoke-Checked -FilePath 'go' -ArgumentList @('vet', './...') -Step 'Go vet'
Invoke-Checked -FilePath 'npm.cmd' -ArgumentList @('test') -Step 'frontend tests' -WorkingDirectory (Join-Path $root 'web')
Invoke-Checked -FilePath 'npm.cmd' -ArgumentList @('run', 'build') -Step 'frontend build' -WorkingDirectory (Join-Path $root 'web')

if ($SmokeUrl) {
    Invoke-Checked -FilePath 'node' -ArgumentList @((Join-Path $PSScriptRoot 'smoke.mjs'), $SmokeUrl) -Step 'smoke check'
}
