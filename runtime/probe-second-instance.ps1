$ErrorActionPreference = "Stop"
$root = "F:\work\research-build\luna-screen-coach"
$electron = Join-Path $root "node_modules\electron\dist\electron.exe"
$profile = Join-Path $root "runtime\probe-profile"
$out = Join-Path $root "runtime\probe-a.stdout.log"
$err = Join-Path $root "runtime\probe-a.stderr.log"
# Instance A: legit primary on an isolated profile.
$a = Start-Process -FilePath $electron -ArgumentList @("`"$root`"", "--user-data-dir=`"$profile`"") -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
Start-Sleep -Seconds 4
Write-Output "A pid=$($a.Id) exited=$($a.HasExited)"
# Instance B: same profile. Must NOT initialize.
$outB = Join-Path $root "runtime\probe-b.stdout.log"
$errB = Join-Path $root "runtime\probe-b.stderr.log"
$b = Start-Process -FilePath $electron -ArgumentList @("`"$root`"", "--user-data-dir=`"$profile`"") -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput $outB -RedirectStandardError $errB
Start-Sleep -Seconds 5
Write-Output "B pid=$($b.Id) exited=$($b.HasExited)"
Write-Output "--- B stdout ---"; Get-Content -LiteralPath $outB -Raw
Write-Output "--- B stderr ---"; Get-Content -LiteralPath $errB -Raw
Write-Output "--- A alive? ---"; (Get-Process -Id $a.Id -ErrorAction SilentlyContinue) -ne $null
Write-Output "A_PID=$($a.Id)"
