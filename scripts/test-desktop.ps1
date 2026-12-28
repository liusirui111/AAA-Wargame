[CmdletBinding()]
param([switch]$Online)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
Push-Location $root
$oldProfile=$env:FRONT_TEST_PROFILE
try {
    $env:FRONT_TEST_PROFILE = $null
    $exe = Join-Path $root 'bin/战线1914.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing desktop executable: $exe" }
    $arg = if ($Online) { '--self-test-online' } else { '--self-test' }
    $logs = Get-Front1914CheckDirectory
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
    $stdout = Join-Path $logs "desktop-$stamp.stdout.log"
    $stderr = Join-Path $logs "desktop-$stamp.stderr.log"
    Invoke-WithDesktopGoEnvironment {
        $process = Start-Process -FilePath $exe -ArgumentList $arg -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $output = (Get-Content -LiteralPath $stdout,$stderr -Raw -Encoding UTF8) -join [Environment]::NewLine
        Write-Output $output
        if ($process.ExitCode -ne 0 -or !$output.Contains('Desktop self-test passed')) {
            throw "Desktop verification failed (exit $($process.ExitCode)). Logs: $stdout, $stderr"
        }
    }
} finally {
    $env:FRONT_TEST_PROFILE=$oldProfile
    Pop-Location
}
