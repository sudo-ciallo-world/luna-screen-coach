$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtime = Join-Path $root "runtime"
New-Item -ItemType Directory -Path $runtime -Force | Out-Null

$appPidPath = Join-Path $runtime "app.pid"

$electron = Join-Path $root "node_modules\electron\dist\electron.exe"
if (-not (Test-Path -LiteralPath $electron)) {
    throw "依赖尚未安装，请先在 $root 运行 npm install"
}

$existingPid = 0
if (Test-Path -LiteralPath $appPidPath) {
    [void][int]::TryParse((Get-Content -LiteralPath $appPidPath -Raw).Trim(), [ref]$existingPid)
}

if ($existingPid) {
    $existingProcess = Get-Process -Id $existingPid -ErrorAction SilentlyContinue
    if ($existingProcess -and $existingProcess.Path -ne $electron) {
        $existingProcess = $null
    }
}

if (-not $existingProcess) {
    $runningCoach = Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" |
        Where-Object { $_.ExecutablePath -eq $electron -and $_.CommandLine -notmatch '--type=' } |
        Select-Object -First 1
    if ($runningCoach) {
        $existingProcess = Get-Process -Id $runningCoach.ProcessId -ErrorAction SilentlyContinue
        if ($existingProcess) { $existingPid = $existingProcess.Id }
    }
}

if ($existingProcess) {
    # Restore the app's own main window, never a guessed overlay HWND.
    $savedNodeMode = $env:ELECTRON_RUN_AS_NODE
    try {
        $env:ELECTRON_RUN_AS_NODE = $null
        Start-Process -FilePath $electron -ArgumentList @("`"$root`"") -WorkingDirectory $root -WindowStyle Hidden | Out-Null
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $savedNodeMode
    }
    Write-Output "AI Screen Coach notified via second-instance. PID=$existingPid"
    exit 0
}

$savedNodeMode = $env:ELECTRON_RUN_AS_NODE
try {
$env:ELECTRON_RUN_AS_NODE = $null
$app = Start-Process -FilePath $electron -PassThru -WindowStyle Hidden `
    -ArgumentList @("`"$root`"") `
    -WorkingDirectory $root
} finally {
    $env:ELECTRON_RUN_AS_NODE = $savedNodeMode
}

if (-not $app.WaitForExit(1500)) {
    Set-Content -LiteralPath $appPidPath -Value $app.Id
    Write-Output "AI Screen Coach started. PID=$($app.Id)"
} else {
    throw "AI Screen Coach 启动失败，请检查 runtime\app.stderr.log"
}
