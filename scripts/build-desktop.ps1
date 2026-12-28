[CmdletBinding()]
param([switch]$SkipWeb, [switch]$Land, [switch]$East)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
if ($Land -and $East) { throw 'Choose only one desktop edition.' }
Push-Location $root
try {
    if (-not $SkipWeb) {
        if (-not (Test-Path -LiteralPath 'web/node_modules')) {
            npm.cmd --prefix web ci
            if ($LASTEXITCODE) { throw 'Package installation failed.' }
        }
        npm.cmd --prefix web run build
        if ($LASTEXITCODE) { throw 'Interface build failed.' }
    }
    if (-not (Test-Path -LiteralPath 'web/dist/index.html')) { throw 'Missing web/dist/index.html.' }
    $out = 'bin/战线1914.exe'
    $flags = '-H=windowsgui -s -w'
    if ($Land) {
        # 陆战版与旧版及将军试玩版可并存，各自维护本地对局与显示偏好。
        $out = 'bin/战线1914-陆战版.exe'
        $flags += ' -X main.localAddress=127.0.0.1:19149 -X main.profileFolder=Front1914-Land -X main.title=战线1914·陆战版'
        if (-not (Test-Path -LiteralPath 'web/dist/miniatures.png')) { throw 'Missing miniature atlas.' }
    }
    if ($East) {
        $out = 'bin/战线1914-东线版.exe'
        $flags += ' -X main.eastern=true -X main.localAddress=127.0.0.1:19150 -X main.profileFolder=Front1914-East -X main.title=战线1914·东线版'
        foreach ($asset in @('east-miniatures.png', 'east-cover.png')) {
            if (-not (Test-Path -LiteralPath "web/dist/$asset" -PathType Leaf)) {
                throw "Missing Eastern interface asset: $asset. Rebuild the interface."
            }
        }
    }
    New-Item -ItemType Directory -Path 'bin' -Force | Out-Null
    Invoke-WithDesktopGoEnvironment {
        go build -trimpath -tags desktop -ldflags $flags -o $out ./cmd/desktop
        if ($LASTEXITCODE) { throw 'Desktop build failed.' }
    }
    Get-Item -LiteralPath $out | Select-Object FullName,Length,LastWriteTime
}
finally {
    Pop-Location
}
