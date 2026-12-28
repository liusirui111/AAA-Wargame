param([switch]$Race)

$ErrorActionPreference = 'Stop'
$previousCgo = $env:CGO_ENABLED
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $unformatted = & gofmt -l './internal/engine'
    if ($LASTEXITCODE -ne 0 -or $unformatted) {
        throw "Engine formatting check failed: $unformatted"
    }
    $options = @('test', '-count=1', '-vet=all', '-cover', '-v')
    if ($Race) {
        $env:CGO_ENABLED = '1'
        $options += '-race'
        if ($env:OS -eq 'Windows_NT') {
            $options += '-ldflags=-linkmode=external'
        }
    }
    & go @options './internal/engine'
    if ($LASTEXITCODE -ne 0) {
        throw "Engine tests failed with exit code $LASTEXITCODE"
    }
}
finally {
    $env:CGO_ENABLED = $previousCgo
    Pop-Location
}
