import ctypes, ctypes.wintypes as wt, sys
from PIL import Image
import numpy as np

u = ctypes.windll.user32
g32 = ctypes.windll.gdi32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # PER_MONITOR_AWARE_V2

PANEL = 3148520
u.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]

# 1. physical desktop metrics (now authoritative)
SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN = 76, 77, 78, 79
vx = u.GetSystemMetrics(SM_XVIRTUALSCREEN); vy = u.GetSystemMetrics(SM_YVIRTUALSCREEN)
vw = u.GetSystemMetrics(SM_CXVIRTUALSCREEN); vh = u.GetSystemMetrics(SM_CYVIRTUALSCREEN)
print(f"virtual desktop (physical): origin=({vx},{vy}) size={vw}x{vh}")

r = wt.RECT(); u.GetWindowRect(PANEL, ctypes.byref(r))
print(f"panel physical rect: ({r.left},{r.top})-({r.right},{r.bottom}) = {r.right-r.left}x{r.bottom-r.top}")

# 2. BitBlt the screen region at the panel's physical rect (what the user's eyes get)
hdc = u.GetDC(0)
mem = g32.CreateCompatibleDC(hdc)
bmp = g32.CreateCompatibleBitmap(hdc, r.right-r.left, r.bottom-r.top)
g32.SelectObject(mem, bmp)
g32.BitBlt(mem, 0, 0, r.right-r.left, r.bottom-r.top, hdc, r.left, r.top, 0x00CC0020)  # SRCCOPY
class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize",ctypes.c_uint32),("biWidth",ctypes.c_long),("biHeight",ctypes.c_long),
                ("biPlanes",ctypes.c_uint16),("biBitCount",ctypes.c_uint16),("biCompression",ctypes.c_uint32),
                ("biSizeImage",ctypes.c_uint32),("biXPelsPerMeter",ctypes.c_long),("biYPelsPerMeter",ctypes.c_long),
                ("biClrUsed",ctypes.c_uint32),("biClrImportant",ctypes.c_uint32)]
bi = BITMAPINFOHEADER(); bi.biSize=ctypes.sizeof(bi); bi.biWidth=r.right-r.left; bi.biHeight=-(r.bottom-r.top)
bi.biPlanes=1; bi.biBitCount=32; bi.biCompression=0
buf = ctypes.create_string_buffer(bi.biWidth*4*abs(bi.biHeight))
g32.GetDIBits(mem, bmp, 0, abs(bi.biHeight), buf, ctypes.byref(bi), 0)
screen_region = np.frombuffer(buf, dtype=np.uint8).reshape(abs(bi.biHeight), bi.biWidth, 4)[:,:,:3][:,:,::-1].copy()
Image.fromarray(screen_region).save(r"F:\work\research-build\luna-screen-coach\runtime\repro\phys-screen-at-panel.png")
bg = (np.abs(screen_region.astype(int)-np.array([0xf4,0xf6,0xfb])).sum(axis=2) <= 9).mean()
print(f"screen pixels at panel rect: coach-bg share={bg:.3f} (1.0 = the panel is what the user sees)")

# 3. PrintWindow the panel's own content
mem2 = g32.CreateCompatibleDC(hdc); bmp2 = g32.CreateCompatibleBitmap(hdc, r.right-r.left, r.bottom-r.top)
g32.SelectObject(mem2, bmp2)
ok = u.PrintWindow(PANEL, mem2, 2)  # PW_RENDERFULLCONTENT
buf2 = ctypes.create_string_buffer(bi.biWidth*4*abs(bi.biHeight))
g32.GetDIBits(mem2, bmp2, 0, abs(bi.biHeight), buf2, ctypes.byref(bi), 0)
own = np.frombuffer(buf2, dtype=np.uint8).reshape(abs(bi.biHeight), bi.biWidth, 4)[:,:,:3][:,:,::-1].copy()
Image.fromarray(own).save(r"F:\work\research-build\luna-screen-coach\runtime\repro\phys-window-own.png")
bg2 = (np.abs(own.astype(int)-np.array([0xf4,0xf6,0xfb])).sum(axis=2) <= 9).mean()
print(f"PrintWindow ok={ok} coach-bg share={bg2:.3f}")
g32.DeleteObject(bmp); g32.DeleteObject(bmp2); g32.DeleteDC(mem); g32.DeleteDC(mem2); u.ReleaseDC(0, hdc)