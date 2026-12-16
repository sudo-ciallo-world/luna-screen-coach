# End-to-end visual proof of the "cannot summon the coach" fix.
# Scenario: a maximised window covers the panel area -> the coach is minimised the way the
# user does it (taskbar) -> the OS restores it (ShowWindow SW_RESTORE, what clicking the
# taskbar button emits) -> screenshot the panel's own rectangle.
# Post-fix the rectangle must contain the coach panel, not the covering window.
param([string]$OutDir = "F:\work\research-build\luna-screen-coach\runtime\repro")
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$src = Get-Content "$PSScriptRoot\coach-win.ps1" -Raw
Add-Type ($src.Substring($src.IndexOf('@"') + 2, $src.IndexOf('"@') - $src.IndexOf('@"') - 2))

function Panel { ([WE]::All() | Where-Object { $_.Title -like "*AI Screen Coach*" -and ($_.R - $_.L) -lt 1200 } | Select-Object -First 1) }

# Covering window: a maximised Notepad standing in for the user's browser.
$cover = Start-Process notepad -PassThru
Start-Sleep -Seconds 2
[void][WE]::ShowWindow($cover.MainWindowHandle, 3)   # SW_MAXIMIZE
[void][WE]::SetForegroundWindow($cover.MainWindowHandle)
Start-Sleep -Milliseconds 600

$p = Panel
$rect = "$($p.L),$($p.T),$($p.R),$($p.B)"
"panel rect under cover: $rect ex=0x$('{0:X}' -f $p.Ex)"

[void][WE]::ShowWindow($p.H, 6)                       # SW_MINIMIZE, as the taskbar button does
Start-Sleep -Milliseconds 800
"minimized: iconic=$([WE]::IsIconic($p.H)) ex=0x$('{0:X}' -f ([WE]::All() | Where-Object { $_.H -eq $p.H }).Ex)"

[void][WE]::ShowWindow($p.H, 9)                       # SW_RESTORE, the OS-side restore
Start-Sleep -Milliseconds 1400

$now = [WE]::All() | Where-Object { $_.H -eq $p.H } | Select-Object -First 1
"after restore: iconic=$($now.Icon) vis=$($now.Vis) ex=0x$('{0:X}' -f $now.Ex) topmost=$(($now.Ex -band 0x8) -ne 0)"
"foreground=$(([WE]::All() | Where-Object { $_.H -eq [WE]::GetForegroundWindow() } | Select-Object -First 1).Title)"

$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
$g.Dispose()
$crop = New-Object System.Drawing.Bitmap ($p.R - $p.L), ($p.B - $p.T)
$g2 = [System.Drawing.Graphics]::FromImage($crop)
$g2.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, $crop.Width, $crop.Height),
  (New-Object System.Drawing.Rectangle ($p.L - $b.Left), ($p.T - $b.T), $crop.Width, $crop.Height),
  [System.Drawing.GraphicsUnit]::Pixel)
$g2.Dispose()
$crop.Save("$OutDir\final-after-restore-crop.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Save("$OutDir\final-after-restore-full.png", [System.Drawing.Imaging.ImageFormat]::Png)
$crop.Dispose(); $bmp.Dispose()
Stop-Process -Id $cover.Id -Force -ErrorAction SilentlyContinue
"saved final-after-restore-crop.png + final-after-restore-full.png"
