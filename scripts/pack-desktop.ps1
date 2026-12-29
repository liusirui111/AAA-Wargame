[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root 'cmd/desktop/go-env.ps1')
Push-Location $root
try {
    $exe = 'bin/战线1914.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing desktop executable: $exe" }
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
    Copy-Item -LiteralPath 'docs/东线战争.md','docs/磨坊桥四步实战.md' -Destination $stage
    $images = New-Item -ItemType Directory -Path (Join-Path $stage 'images')
    Copy-Item -LiteralPath 'docs/images/v5-drill.png','docs/images/v5-drill-result.png' -Destination $images.FullName
    $west = (Get-Content -LiteralPath 'docs/西线大地图.md' -Raw -Encoding UTF8).Split('## 接入与验证')[0].Trim()
    Set-Content -LiteralPath (Join-Path $stage '西线大地图.md') -Value $west -Encoding utf8
    $army = Get-Content -LiteralPath 'docs/集团军指挥.md' -Raw -Encoding UTF8
    $army = $army.Replace('在陆战版中按住', '按住')
    Set-Content -LiteralPath (Join-Path $stage '集团军指挥.md') -Value $army -Encoding utf8
    $orders = Get-Content -LiteralPath 'docs/陆战与连续军令.md' -Raw -Encoding UTF8
    $orders = $orders.Replace('《战线 1914》陆战版', '《战线 1914》陆战与连续军令')
    $orders = $orders.Replace('战线1914-陆战版.exe', '战线1914.exe')
    $orders = $orders.Replace('陆战版使用独立的本地资料目录，旧版的本地席位和偏好保留在原版。', '')
    Set-Content -LiteralPath (Join-Path $stage '陆战与连续军令.md') -Value $orders -Encoding utf8
    $editor=(Get-Content 'docs/自制地图.md' -Raw -Encoding UTF8).Split('## 验证情况')[0].Trim()
    $editor=$editor.Replace('，字段定义见 [前端类型](../web/src/types.ts) 和 [引擎类型](../internal/engine/types.go)','')
    Set-Content -LiteralPath (Join-Path $stage '自制地图.md') -Value $editor -Encoding utf8
    # 只收录玩家操作与出兵规则，避免把联调报文、存档字段及内部验证步骤带进发行包。
    $recruitment = Get-Content -LiteralPath 'docs/城镇征兵.md' -Raw -Encoding UTF8
    $parts = $recruitment -split '(?m)^## 联调与存档[ \t]*\r?$', 2
    if ($parts.Count -ne 2 -or !$parts[0].Contains('## 出兵规则')) {
        throw 'Missing recruitment guide section boundary.'
    }
    $recruitment = $parts[0].Trim().Replace(' `townLevel`','城镇等级').Replace(' `vp` ','胜利点')
    # 兵种表保留兵种、最低城镇等级和训练时间，去掉命令名列。
    $recruitment = $recruitment -replace '(?m)^(\| [^|\r\n]+ \| [^|\r\n]+ \| [^|\r\n]+ \|) (?:`action`|---|`recruit[^|\r\n]*`) \|[ \t]*(?=\r?$)', '$1'
    Set-Content -LiteralPath (Join-Path $stage '城镇征兵.md') -Value $recruitment -Encoding utf8
    $guide=(Get-Content 'docs/玩家指南.md' -Raw -Encoding UTF8).Split('## 验证情况')[0].Trim()
    $intro="双击同目录的 **战线1914.exe**，在大厅切换战线。战役指南见[西线大地图](西线大地图.md)和[东线战争](东线战争.md)。训练队列和集结点操作见[城镇征兵](城镇征兵.md)。适用于 Windows x64，需要 Microsoft Edge WebView2 Runtime。单人可离线游玩，联机需要联网。程序尚未签名。"
    $guide=$guide.Replace('## 这局游戏怎么玩',"$intro`r`n`r`n## 这局游戏怎么玩")
    $guide+="`r`n`r`n## 结算后复盘`r`n`r`n点击「战役复盘」可逐帧重看当时的视野并定位战报。历史记录只留在这次战场页面内，退出或刷新后无法补回。终局全图可查看结算时的位置。`r`n"
    Set-Content -LiteralPath (Join-Path $stage '玩家指南.md') -Value $guide -Encoding utf8
    $file=Join-Path $root 'bin/战线1914-Windows-x64.zip'
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $file -Force
    Get-FileHash -LiteralPath $file -Algorithm SHA256
}
finally {
    Pop-Location
}
