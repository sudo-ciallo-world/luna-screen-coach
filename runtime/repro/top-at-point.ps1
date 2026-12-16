param([int]$X = 1100, [int]$Y = 400)
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class PT {
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, int f);
  [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtrW(IntPtr h, int i);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  public static string At(int x, int y) {
    var p = new POINT { X = x, Y = y };
    var h = WindowFromPoint(p);
    var root = GetAncestor(h, 2);
    var sb = new StringBuilder(300); GetWindowTextW(root, sb, sb.Capacity);
    uint pid; GetWindowThreadProcessId(root, out pid);
    long ex = (long)GetWindowLongPtrW(root, -20);
    return "point(" + x + "," + y + ") rootHwnd=" + root + " pid=" + pid + " title='" + sb + "' ex=0x" + ex.ToString("X");
  }
}
"@
[PT]::At($X, $Y)