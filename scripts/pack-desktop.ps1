[CmdletBinding()]
param([switch]$East)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
Push-Location $root
try {
    $edition = if ($East) { '战线1914-东线版' } else { '战线1914' }
    $exe = "bin/$edition.exe"
    $eastGuide = 'docs/东线战争.md'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing desktop executable: $exe" }
    if ($East -and !(Test-Path -LiteralPath $eastGuide -PathType Leaf)) { throw "Missing Eastern guide: $eastGuide" }
    $stage=Join-Path (Get-Front1914CheckDirectory) ('package-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff'))
    New-Item -ItemType Directory -Path $stage | Out-Null
    $notes=[System.Collections.Generic.List[string]]::new()
    function Add-GameNotice {
        param([string]$Label,[string]$Directory)
        $license=Get-ChildItem -LiteralPath $Directory -File -Filter 'LICEN*' | Select-Object -First 1
        if(!$license){throw "License not found for $Label"}
        $notes.Add($Label)
        $notes.Add((Get-Content -LiteralPath $license.FullName -Raw -Encoding UTF8))
    }
    $goRoot = Invoke-WithDesktopGoEnvironment {
        go env GOROOT
        if ($LASTEXITCODE) { throw 'Failed to locate Go.' }
    }
    Add-GameNotice 'Go' $goRoot
    $deps = Invoke-WithDesktopGoEnvironment {
        go list -mod=readonly -m -f '{{if not .Main}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}' all
        if ($LASTEXITCODE) { throw 'Failed to list modules' }
    }
    foreach($dep in $deps) {
        if(!$dep){continue}
        $module,$ver,$dir=$dep.Split('|')
        Add-GameNotice "$module $ver" $dir
        if($module -eq 'github.com/jchv/go-webview2'){
            $license=Get-ChildItem -LiteralPath (Join-Path $dir 'webviewloader/sdk') -Recurse -File -Filter 'LICENSE.txt' | Select-Object -First 1
            Add-GameNotice 'Microsoft WebView2 SDK' $license.DirectoryName
        }
    }
    $packages=(Get-Content -LiteralPath 'web/package-lock.json' -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable).packages
    foreach($entry in $packages.Keys) {
        if(!$entry -or $packages[$entry].dev){continue}
        $label=$entry.Replace('node_modules/','')+' '+$packages[$entry].version
        Add-GameNotice $label (Join-Path 'web' $entry)
    }
    Set-Content -LiteralPath (Join-Path $stage '第三方许可.txt') -Value $notes -Encoding utf8
    Copy-Item -LiteralPath $exe -Destination $stage
    if ($East) { Copy-Item -LiteralPath $eastGuide -Destination $stage }
    Copy-Item -LiteralPath 'docs/集团军指挥.md' -Destination $stage
    $editor=(Get-Content 'docs/自制地图.md' -Raw -Encoding UTF8).Split('## 验证情况')[0].Trim()
    $editor=$editor.Replace('，字段定义见 [前端类型](../web/src/types.ts) 和 [引擎类型](../internal/engine/types.go)','')
    Set-Content -LiteralPath (Join-Path $stage '自制地图.md') -Value $editor -Encoding utf8
    $guide=(Get-Content 'docs/玩家指南.md' -Raw -Encoding UTF8).Split('## 验证情况')[0].Trim()
    $intro="双击同目录的 **$edition.exe**，适用于 Windows x64。需要 Microsoft Edge WebView2 Runtime。单人游戏资源和电脑对手随程序提供，联机时使用公网服务。程序尚未签名。"
    if ($East) { $intro += " 东线剧本的胜利点、中枢和投降规则见同目录的《东线战争》。" }
    $guide=$guide.Replace('## 这局游戏怎么玩',"$intro`r`n`r`n## 这局游戏怎么玩")
    $guide+="`r`n`r`n## 结算后复盘`r`n`r`n点击「战役复盘」可逐帧重看当时的视野并定位战报。历史记录只留在这次战场页面内，退出或刷新后无法补回。终局全图可查看结算时的位置。`r`n"
    Set-Content -LiteralPath (Join-Path $stage '玩家指南.md') -Value $guide -Encoding utf8
    $file=Join-Path $root "bin/$($edition)-Windows-x64.zip"
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $file -Force
    Get-FileHash -LiteralPath $file -Algorithm SHA256
}
finally {
    Pop-Location
}
