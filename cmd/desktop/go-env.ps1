function Get-Front1914WorkDirectory {
    if (![string]::IsNullOrWhiteSpace($env:FRONT1914_WORK)) {
        return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:FRONT1914_WORK)
    }
    return Join-Path ([System.IO.Path]::GetTempPath()) 'Front1914'
}

function Get-Front1914CheckDirectory {
    return Join-Path (Get-Front1914WorkDirectory) 'checks/07'
}

function Invoke-WithDesktopGoEnvironment {
    param([Parameter(Mandatory)][scriptblock]$Action)

    $work = Get-Front1914WorkDirectory
    $temp = Join-Path $work 'temp'
    $cache = Join-Path $work 'gocache'
    New-Item -ItemType Directory -Path $temp, $cache -Force | Out-Null
    $values = @{
        TEMP = $temp
        TMP = $temp
        GOTMPDIR = $temp
        GOCACHE = $cache
        GOMAXPROCS = '4'
    }
    $previous = @{}
    try {
        foreach ($name in $values.Keys) {
            $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            [Environment]::SetEnvironmentVariable($name, $values[$name], 'Process')
        }
        & $Action
    }
    finally {
        foreach ($name in $previous.Keys) {
            [Environment]::SetEnvironmentVariable($name, ($previous[$name] ?? [NullString]::Value), 'Process')
        }
    }
}
