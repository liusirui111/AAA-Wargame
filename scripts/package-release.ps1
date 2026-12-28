[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $root
try {
    $name = Get-Date -Format 'yyyyMMdd-HHmmss'
    $dir = Join-Path $root "work/$name"
    New-Item -ItemType Directory -Path $dir | Out-Null
    Copy-Item -LiteralPath 'bin/wargame-linux-amd64' -Destination (Join-Path $dir 'wargame')
    Copy-Item -LiteralPath 'web/dist' -Destination (Join-Path $dir 'web') -Recurse
    foreach ($file in @('aaa-wargame.conf','aaa-wargame.service','install.sh','enable-route.sh')) {
        $source = Join-Path $root "deploy/$file"
        $target = Join-Path $dir $file
        [IO.File]::WriteAllText($target,[IO.File]::ReadAllText($source).Replace("`r`n","`n"),[Text.UTF8Encoding]::new($false))
    }
    $out = Join-Path $root "bin/aaa-wargame-$name.tar.gz"
    & tar.exe -czf $out -C $dir .
    if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }
    Get-FileHash -LiteralPath $out -Algorithm SHA256
}
finally {
    Pop-Location
}
