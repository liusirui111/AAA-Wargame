[CmdletBinding()]
param([switch]$Online, [switch]$East)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
Push-Location $root
$oldWindow=$env:FRONT_TEST_WINDOW
$oldOnline=$env:FRONT_TEST_ONLINE
$oldEast=$env:FRONT_TEST_EXPECT_EAST
$oldProfile=$env:FRONT_TEST_PROFILE
try {
    $env:FRONT_TEST_PROFILE = $null
    if ($East) {
        $exe = Join-Path $root 'bin/战线1914-东线版.exe'
        if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing Eastern desktop executable: $exe" }
        $env:FRONT_TEST_EXPECT_EAST = '1'
        $arg = if ($Online) { '--self-test-online' } else { '--self-test' }
        $logs = Get-Front1914CheckDirectory
        New-Item -ItemType Directory -Path $logs -Force | Out-Null
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
        $stderr = Join-Path $logs "desktop-east-$stamp.log"
        Invoke-WithDesktopGoEnvironment {
            $process = Start-Process -FilePath $exe -ArgumentList $arg -RedirectStandardError $stderr -Wait -PassThru
            $output = Get-Content -LiteralPath $stderr -Raw -Encoding UTF8
            Write-Output $output
            if ($process.ExitCode -ne 0 -or $output -notlike '*Desktop self-test passed: Eastern edition*') {
                throw "Eastern desktop verification failed (exit $($process.ExitCode)). Log: $stderr"
            }
        }
    }
    else {
        $env:FRONT_TEST_WINDOW='1'
        $env:FRONT_TEST_ONLINE=[int]$Online.IsPresent
        Invoke-WithDesktopGoEnvironment {
            go test -tags desktop -count=1 -timeout 80s -v ./cmd/desktop
            if ($LASTEXITCODE) { throw 'Desktop verification failed.' }
        }
    }
} finally {
    $env:FRONT_TEST_WINDOW=$oldWindow
    $env:FRONT_TEST_ONLINE=$oldOnline
    $env:FRONT_TEST_EXPECT_EAST=$oldEast
    $env:FRONT_TEST_PROFILE=$oldProfile
    Pop-Location
}
