$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$programs = [Environment]::GetFolderPath("Programs")
$target = Join-Path $programs "AI Screen Coach.lnk"
$runtime = Join-Path $root "runtime"
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
if (Test-Path -LiteralPath $target) {
    $backup = Join-Path $runtime ("AI Screen Coach.shortcut-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".lnk")
    Move-Item -LiteralPath $target -Destination $backup
}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($target)
$shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\start.ps1`""
$shortcut.WorkingDirectory = $root
$shortcut.IconLocation = "$root\node_modules\electron\dist\electron.exe,0"
$shortcut.WindowStyle = 7
$shortcut.Description = "Open AI Screen Coach"
$shortcut.Save()
$check = $shell.CreateShortcut($target)
if (-not $check.TargetPath -or -not (Test-Path -LiteralPath $check.TargetPath)) {
    throw "Shortcut verification failed"
}
Write-Output "Shortcut repaired and verified: $target"
