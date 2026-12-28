[CmdletBinding()]
param([switch]$SkipWeb)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $root
try {
    # 试玩版独立构建，保留正式版的前端产物、程序、端口和玩家资料。
    $stage = Join-Path $root 'work/hq-local'
    $dist = Join-Path $stage 'web/dist'
    $out = Join-Path $root 'bin/战线1914-将军模式.exe'
    if (-not $SkipWeb) {
        Push-Location 'web'
        try {
            & .\node_modules\.bin\tsc.cmd --noEmit
            if ($LASTEXITCODE) { throw 'Type checking failed.' }
            & .\node_modules\.bin\vite.cmd build --outDir $dist --emptyOutDir
            if ($LASTEXITCODE) { throw 'Interface build failed.' }
        } finally { Pop-Location }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html'))) { throw 'Missing preview assets.' }
    New-Item -ItemType Directory -Path 'bin' -Force | Out-Null
    Copy-Item -LiteralPath 'go.mod','go.sum' -Destination $stage
    Copy-Item -LiteralPath 'web/assets_windows.go' -Destination (Join-Path $stage 'web')
    foreach ($source in @('cmd/desktop','internal/engine','internal/server')) {
        $dest = Join-Path $stage $source
        New-Item -ItemType Directory -Path $dest -Force | Out-Null
        Get-ChildItem -LiteralPath $source -File |
            Where-Object { $_.Extension -in '.go','.js','.syso' } |
            Copy-Item -Destination $dest
    }
    Push-Location $stage
    try {
        go vet -tags desktop ./cmd/desktop ./web
        if ($LASTEXITCODE) { throw 'Desktop vet failed.' }
        $flags = '-H=windowsgui -s -w -X main.localAddress=127.0.0.1:19148 -X main.profileFolder=Front1914-Command -X main.title=战线1914·将军模式'
        go build -trimpath -tags desktop -ldflags $flags -o $out ./cmd/desktop
        if ($LASTEXITCODE) { throw 'Desktop build failed.' }
    } finally { Pop-Location }
    Get-FileHash -LiteralPath $out
} finally { Pop-Location }
