$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$runtime = Join-Path $root "runtime"
$expected = Join-Path $root "node_modules\electron\dist\electron.exe"

$pidPath = Join-Path $runtime "app.pid"
$targetIds = [System.Collections.Generic.HashSet[int]]::new()

if (Test-Path -LiteralPath $pidPath) {
    $pidText = (Get-Content -LiteralPath $pidPath -Raw).Trim()
    $processId = 0
    if ([int]::TryParse($pidText, [ref]$processId)) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($process -and $process.Path -eq $expected) {
            [void]$targetIds.Add($process.Id)
        }
    }
}

# The pid file can be stale because the launcher writes it before Electron's
# child process tree settles. Fall back to the exact app executable plus this
# project path, while excluding Electron's renderer/GPU/utility children.
$runningCoach = Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" |
    Where-Object {
        $_.ExecutablePath -eq $expected -and
        $_.CommandLine -like "*$root*" -and
        $_.CommandLine -notmatch "--type="
    }
foreach ($entry in $runningCoach) {
    [void]$targetIds.Add([int]$entry.ProcessId)
}

foreach ($processId in $targetIds) {
    & taskkill.exe /PID $processId /T /F | Out-Null
    for ($i = 0; $i -lt 30; $i++) {
        if (-not (Get-Process -Id $processId -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 200
    }
    if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
        throw "PID $processId 还在运行，没有停掉"
    }
}

$remaining = Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" |
    Where-Object {
        $_.ExecutablePath -eq $expected -and
        $_.CommandLine -like "*$root*" -and
        $_.CommandLine -notmatch "--type="
    }
if ($remaining) {
    throw "仍有 AI Screen Coach 主进程未退出: $($remaining.ProcessId -join ', ')"
}

if (Test-Path -LiteralPath $pidPath) {
    Remove-Item -LiteralPath $pidPath -Force
}

Write-Output "AI Screen Coach stopped."
