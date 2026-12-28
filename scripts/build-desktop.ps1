[CmdletBinding()]
param([switch]$SkipWeb)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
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
    foreach ($asset in @('marne.png', 'miniatures.png', 'east-cover.png', 'east-miniatures.png')) {
        if (-not (Test-Path -LiteralPath "web/dist/$asset" -PathType Leaf)) {
            throw "Missing desktop asset: $asset. Rebuild the interface."
        }
    }
    # 陆战版与旧版及将军试玩版可并存，各自维护本地对局与显示偏好。
    # 统一客户端在大厅切换东西线，沿用主程序的本地资料目录。
    $out = 'bin/战线1914.exe'
    $flags = '-H=windowsgui -s -w'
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
