#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$EdgePath = (Join-Path ${env:ProgramFiles(x86)} 'Microsoft/Edge/Application/msedge.exe')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$assets = Join-Path $root 'desktop-assets'
$icoPath = Join-Path $assets 'wargame.ico'
$manifestPath = Join-Path $assets 'wargame.manifest'
$desktopDir = Join-Path $root 'cmd/desktop'
$resourcePath = Join-Path $desktopDir 'icon_windows_amd64.syso'
$sizes = @(16, 20, 24, 32, 40, 48, 64, 96, 128, 256)

if (-not (Test-Path -LiteralPath $EdgePath -PathType Leaf)) {
    throw "Microsoft Edge executable not found: $EdgePath"
}

function Write-Icon {
    param([string]$SourcePath, [string]$OutputPath)

    Add-Type -AssemblyName System.Drawing.Common
    $source = [System.Drawing.Image]::FromFile($SourcePath)
    $frames = [System.Collections.Generic.List[byte[]]]::new()
    try {
        foreach ($size in $sizes) {
            $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            $stream = [System.IO.MemoryStream]::new()
            try {
                $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $graphics.DrawImage($source, 0, 0, $size, $size)
                $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
                $frames.Add($stream.ToArray())
            }
            finally {
                $stream.Dispose()
                $graphics.Dispose()
                $bitmap.Dispose()
            }
        }
    }
    finally {
        $source.Dispose()
    }

    # 主目录记录每帧的位置，尺寸字段的零表示 256 像素。
    $writer = [System.IO.BinaryWriter]::new([System.IO.File]::Create($OutputPath))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        $offset = 6 + 16 * $sizes.Count
        for ($i = 0; $i -lt $sizes.Count; $i++) {
            $side = [byte]($sizes[$i] % 256)
            $writer.Write($side)
            $writer.Write($side)
            $writer.Write([byte]0)
            $writer.Write([byte]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$frames[$i].Length)
            $writer.Write([uint32]$offset)
            $offset += $frames[$i].Length
        }
        foreach ($frame in $frames) {
            $writer.Write($frame)
        }
    }
    finally {
        $writer.Dispose()
    }
}

$tempRoot = (Resolve-Path -LiteralPath ([System.IO.Path]::GetTempPath())).Path
$tempDir = Join-Path $tempRoot ('wargame-icon-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir | Out-Null
try {
    $pngPath = Join-Path $tempDir 'icon.png'
    $profilePath = Join-Path $tempDir 'edge-profile'
    $edgeLog = Join-Path $tempDir 'edge.log'
    $sourceUri = [uri](Join-Path $assets 'icon.html')
    $edgeArgs = @(
        '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
        '--disable-background-networking', '--disable-component-update', '--disable-sync',
        '"--host-resolver-rules=MAP * ~NOTFOUND"', '--default-background-color=00000000',
        '--force-device-scale-factor=1', '--window-size=768,768',
        ('"--user-data-dir={0}"' -f $profilePath), ('"--screenshot={0}"' -f $pngPath),
        $sourceUri.AbsoluteUri
    )
    $edge = Start-Process -FilePath $EdgePath -ArgumentList $edgeArgs -RedirectStandardError $edgeLog -WindowStyle Hidden -Wait -PassThru
    if ($edge.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $pngPath -PathType Leaf)) {
        throw "Icon rasterization failed (Edge exit code $($edge.ExitCode)). $((Get-Content -LiteralPath $edgeLog -Tail 5) -join ' ')"
    }

    $tempIcon = Join-Path $tempDir 'wargame.ico'
    $tempResource = Join-Path $tempDir 'icon_windows_amd64.syso'
    Write-Icon -SourcePath $pngPath -OutputPath $tempIcon

    # 在临时目录运行固定版本，只允许所列的模块代理访问源码。
    $goEnvironment = @{
        GOPROXY = 'https://proxy.golang.org,https://goproxy.cn'
        GONOPROXY = 'none'
        GOVCS = '*:off'
        GOWORK = 'off'
    }
    $savedEnvironment = @{}
    Push-Location -LiteralPath $tempDir
    try {
        foreach ($name in $goEnvironment.Keys) {
            $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $goEnvironment[$name])
        }
        & go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -manifest $manifestPath -ico $tempIcon -o $tempResource
        if ($LASTEXITCODE -ne 0) {
            throw "Windows resource generation failed (go exit code $LASTEXITCODE)."
        }
    }
    finally {
        foreach ($name in $savedEnvironment.Keys) {
            [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name])
        }
        Pop-Location
    }

    New-Item -ItemType Directory -Path $desktopDir -Force | Out-Null
    Copy-Item -LiteralPath $tempIcon -Destination $icoPath -Force
    Copy-Item -LiteralPath $tempResource -Destination $resourcePath -Force
    Write-Output "Windows resources written. Manifest ID: 1. Icon group ID: 2."
}
finally {
    $resolvedTempDir = (Resolve-Path -LiteralPath $tempDir).Path
    if ($resolvedTempDir -eq $tempDir -and (Split-Path -Parent $resolvedTempDir) -eq $tempRoot) {
        Remove-Item -LiteralPath $resolvedTempDir -Recurse -Force
    }
}
