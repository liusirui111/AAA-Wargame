[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$BaseUrl,
    [string]$LogDir
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

[uri]$target = $null
if (-not [uri]::TryCreate($BaseUrl, [UriKind]::Absolute, [ref]$target) -or
    $target.Scheme -cne 'http' -or $target.Host -cne '127.0.0.1' -or $target.IsDefaultPort -or
    $target.UserInfo -or $target.Query -or $target.Fragment) {
    throw 'BaseUrl must be an HTTP URL on 127.0.0.1 with an explicit non-default port and no credentials, query, or fragment.'
}

$node = (Get-Command -Name node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$nodeVersion = & $node --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v24\.') {
    throw 'Node.js 24 is required to run the campaign checks.'
}

# 每组末行必须对应原脚本的完成标志，中途的通过输出不能代替整组结果。
$checks = [ordered]@{
    'smoke' = 'All smoke checks completed'
    'grand-battle' = 'Grand campaign verified'
    'fog-fairness' = 'Both views, movement, shared memory, resume, 60-minute expiry and room cleanup'
    'army-battle' = 'Army battle verified'
    'auto-barrage' = 'Automatic barrage verified'
    'bridgehead' = 'V5 bridgehead verified'
    'stages' = 'V5 stages verified'
    'playthrough' = 'Full solo campaign completed'
    'victory' = 'Weighted victory and surrender verified'
    'east-front' = 'Eastern front verified'
    'reinforcement' = 'Rout and reinforcement verified'
    'settlement-rules' = 'Settlement rules verified'
}

# 建房限流由整个服务共享。非法剧本也会消耗令牌，退房不会返还。
$createCapacity = 16
$createRefillPerSecond = 0.25
$createAttempts = @{
    smoke = 4
    'grand-battle' = 1
    'fog-fairness' = 1
    'army-battle' = 3
    'auto-barrage' = 3
    bridgehead = 1
    stages = 1
    playthrough = 1
    victory = 6
    'east-front' = 1
    reinforcement = 2
}
$createBalanceLowerBound = 0.0

# 整场推演自身允许 180 秒。批测另给每组 300 秒，保留脚本退房的时间。
$groupTimeoutMs = 300000
function Invoke-CampaignCheck {
    param([string]$NodePath, [string]$ScriptPath, [string]$Url)

    $start = [System.Diagnostics.ProcessStartInfo]::new($NodePath)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $start.ArgumentList.Add('--experimental-strip-types')
    $start.ArgumentList.Add($ScriptPath)
    $start.ArgumentList.Add($Url)

    $process = [System.Diagnostics.Process]::Start($start)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $timedOut = -not $process.WaitForExit($groupTimeoutMs)
        if ($timedOut) {
            # 只停止当前批测启动的 Node 进程，隔离服务和后续组继续运行。
            try { $process.Kill() } catch [System.InvalidOperationException] {
                if (-not $process.HasExited) { throw }
            }
            $process.WaitForExit()
        }
        [pscustomobject]@{
            ExitCode = $process.ExitCode
            TimedOut = $timedOut
            Stdout = $stdout.GetAwaiter().GetResult()
            Stderr = $stderr.GetAwaiter().GetResult()
        }
    }
    finally {
        $process.Dispose()
    }
}

$logPath = $null
if ($LogDir) {
    $directory = [System.IO.Path]::GetFullPath($LogDir)
    $runName = 'campaigns-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff') + "-$PID"
    $logPath = (New-Item -Path (Join-Path $directory $runName) -ItemType Directory).FullName
    Write-Host "Campaign logs: $logPath"
}

$results = [System.Collections.Generic.List[object]]::new()
$batchNotes = [System.Collections.Generic.List[string]]::new()
foreach ($name in $checks.Keys) {
    $scriptPath = Join-Path $PSScriptRoot "$name.mjs"
    $scriptExists = Test-Path -LiteralPath $scriptPath -PathType Leaf
    if ($name -eq 'settlement-rules' -and $scriptExists -and $createBalanceLowerBound -lt $createCapacity) {
        # 结算组开头密集建房，补足到与独立运行相同的满桶再开始。
        $waitMs = [int][math]::Ceiling(1000 * ($createCapacity - $createBalanceLowerBound) / $createRefillPerSecond)
        $note = "[WAIT] settlement-rules: $($waitMs / 1000) seconds for the room creation quota to refill"
        Write-Host $note
        $batchNotes.Add($note)
        Start-Sleep -Milliseconds $waitMs
    }
    Write-Host "[RUN] $name"
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $invocation = $null
    $problem = ''
    if (-not $scriptExists) {
        $problem = "Required campaign check is missing: $name.mjs"
    } else {
        try {
            $invocation = Invoke-CampaignCheck -NodePath $node -ScriptPath $scriptPath -Url $target.AbsoluteUri
            if ($invocation.TimedOut) {
                $problem = "Campaign check timed out after $($groupTimeoutMs / 1000) seconds"
            }
        } catch {
            $problem = 'Could not execute the campaign check'
        }
    }
    $watch.Stop()
    if ($createAttempts.ContainsKey($name)) {
        # 以零余额起算，按每组实际耗时补充，再假设该组请求全在末尾发出，取保守下界。
        $refilled = [math]::Min($createCapacity, $createBalanceLowerBound + $watch.Elapsed.TotalSeconds * $createRefillPerSecond)
        $used = if ($scriptExists) { $createAttempts[$name] } else { 0 }
        $createBalanceLowerBound = [math]::Max(0, $refilled - $used)
    }
    $code = if ($invocation) { $invocation.ExitCode } else { 'unavailable' }
    $stdoutLines = @($invocation.Stdout -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $stderrLines = @($invocation.Stderr -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $lines = $stdoutLines + $stderrLines
    $completed = $stdoutLines.Count -gt 0 -and $stdoutLines[-1] -ceq "[PASS] $($checks[$name])"
    $reportedFailure = $lines -cmatch '^\[FAIL\](?:\s|$)'
    $passed = $code -eq 0 -and $completed -and -not $reportedFailure -and -not $problem
    $status = if ($passed) { 'PASS' } else { 'FAIL' }
    $marker = if ($completed) { 'confirmed' } else { 'missing' }
    $result = "[$status] $name (exit $code; final marker $marker; $([math]::Round($watch.Elapsed.TotalSeconds, 1))s)"

    # 仅保留脚本的验收行，省略可能含请求内容的原始异常和栈。
    $report = @($lines | Where-Object { $_ -cmatch '^\[(PASS|FAIL)\] ' } | ForEach-Object {
        $line = $_ -replace '(?i)\b(?:bearer|basic)\s+[\w./+=-]+(?=\s|$)', '[credential redacted]'
        $line = $line -replace '(?i)(["'']?(?:token|password|authorization|secret|api[_-]?key)["'']?\s*[:=]\s*)(?:"[^"]*"|''[^'']*''|[^\s,;}]+)', '$1[redacted]'
        $line -replace '://[^/\s]+@', '://[redacted]@'
    })
    if ($problem) { $report += "[FAIL] $problem" }
    $report | ForEach-Object { Write-Host "  $_" }
    Write-Host $result
    if ($logPath) {
        @($report) + $result | Set-Content -LiteralPath (Join-Path $logPath "$name.log") -Encoding utf8
    }
    $results.Add([pscustomobject]@{ Name = $name; Passed = $passed; Summary = $result })
}

$failed = @($results | Where-Object { -not $_.Passed })
$summary = "Campaign checks: $($results.Count - $failed.Count) passed, $($failed.Count) failed."
Write-Host $summary
$summaryLines = @($summary)
if ($failed.Count) {
    $first = "First failing group: $($failed[0].Name)"
    Write-Host $first
    $summaryLines += $first
}
if ($logPath) {
    @($results.Summary) + @($batchNotes) + $summaryLines | Set-Content -LiteralPath (Join-Path $logPath 'summary.log') -Encoding utf8
}
if ($failed.Count) { exit 1 }
exit 0
