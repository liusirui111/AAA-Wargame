param(
    [switch]$Race,
    [ValidateRange(1, 100)]
    [int]$Count = 1,
    [string]$Run = '.'
)

$ErrorActionPreference = 'Stop'
$previousCgo = $env:CGO_ENABLED
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $unformatted = & gofmt -l './internal/server'
    if ($LASTEXITCODE -ne 0 -or $unformatted) {
        throw "Server formatting check failed: $unformatted"
    }
    $options = @('test', "-count=$Count", '-vet=all', '-v', '-cover', '-run', $Run)
    if ($Race) {
        $env:CGO_ENABLED = '1'
        $options += '-race'
        if ($env:OS -eq 'Windows_NT') {
            $options += '-ldflags=-linkmode=external'
        }
    }
    & go @options './internal/server'
    if ($LASTEXITCODE -ne 0) {
        throw "Server tests failed with exit code $LASTEXITCODE"
    }
}
finally {
    $env:CGO_ENABLED = $previousCgo
    Pop-Location
}
