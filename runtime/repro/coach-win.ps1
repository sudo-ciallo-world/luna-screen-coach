param([string]$Action = "rect", [string]$Out = "", [int]$Proc = 0, [string]$Match = "")
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class WE {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLengthW(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public class Info { public IntPtr H; public uint Pid; public string Title; public int L,T,R,B; public bool Vis, Icon; public long Ex;}
  public static List<Info> All() {
    var list = new List<Info>();
    EnumWindows((h, l) => {
      var len = GetWindowTextLengthW(h);
      var sb = new StringBuilder(len + 2);
      GetWindowTextW(h, sb, sb.Capacity);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      list.Add(new Info { H = h, Pid = pid, Title = sb.ToString(), L = r.L, T = r.T, R = r.R, B = r.B,
        Vis = IsWindowVisible(h), Icon = IsIconic(h), Ex = GetWindowLongPtr(h, -20).ToInt64() });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

$all = [WE]::All()
$targets = $all | Where-Object { $_.Title -like "*Coach*" -or ($Proc -ne 0 -and $_.Pid -eq $Proc) -or ($Match -ne "" -and $_.Title -like "*$Match*") }
if ($Match -ne "") { $targets = $targets | Where-Object { $_.Title -like "*$Match*" } }

function Fmt($t) { "hwnd=$($t.H) pid=$($t.Pid) title='$($t.Title)' rect=$($t.L),$($t.T),$($t.R),$($t.B) size=$($t.R-$t.L)x$($t.B-$t.T) vis=$($t.Vis) iconic=$($t.Icon) ex=0x$('{0:X}' -f $t.Ex)" }

# The panel is the 440x720 non-fullscreen window; overlays are fullscreen.
$panel = $targets | Where-Object { ($_.R - $_.L) -lt 1200 -and $_.Vis } | Select-Object -First 1
if (-not $panel) { $panel = $targets | Where-Object { ($_.R - $_.L) -lt 1200 } | Select-Object -First 1 }

switch ($Action) {
  "rect" { $targets | ForEach-Object { Fmt $_ } }
  "minimize" { [void][WE]::ShowWindow($panel.H, 6); "minimized hwnd=$($panel.H) iconic=$([WE]::IsIconic($panel.H))" }
  "restore" { [void][WE]::ShowWindow($panel.H, 9); "restored hwnd=$($panel.H) iconic=$([WE]::IsIconic($panel.H)) rect=$($panel.L),$($panel.T),$($panel.R),$($panel.B)" }
  "activate" {
    [void][WE]::ShowWindow($panel.H, 9); [void][WE]::SetForegroundWindow($panel.H); Start-Sleep -Milliseconds 120
    $fg = [WE]::GetForegroundWindow()
    $t = [WE]::All() | Where-Object { $_.H -eq $fg } | Select-Object -First 1
    "fg=$($t.Title)"
  }
  "dims" {
    $r = New-Object WE+RECT; [void][WE]::GetWindowRect($panel.H, [ref]$r)
    "$($r.L),$($r.T),$($r.R),$($r.B)"
  }
  "topmost" {
    [void][WE]::SetWindowPos($panel.H, [IntPtr](-1), 0, 0, 0, 0, 0x0043)
    Start-Sleep -Milliseconds 250
    Fmt ($targets | Where-Object { $_.H -eq $panel.H } | Select-Object -First 1)
  }
  "shot" {
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    "saved $Out origin=$($b.Left),$($b.Top) size=$($b.Width)x$($b.Height)"
  }
}