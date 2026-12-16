import ctypes, ctypes.wintypes as wt, sys
from PIL import Image
import numpy as np

u = ctypes.windll.user32; g32 = ctypes.windll.gdi32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))

PAD = int(sys.argv[1]) if len(sys.argv) > 1 else 60
PANEL = 3148520
r = wt.RECT(); u.GetWindowRect(PANEL, ctypes.byref(r))
x0, y0 = r.left - PAD, r.top - PAD
w, h = (r.right - r.left) + 2*PAD, (r.bottom - r.top) + 2*PAD

hdc = u.GetDC(0); mem = g32.CreateCompatibleDC(hdc)
bmp = g32.CreateCompatibleBitmap(hdc, w, h); g32.SelectObject(mem, bmp)
g32.BitBlt(mem, 0, 0, w, h, hdc, x0, y0, 0x00CC0020)
class BIH(ctypes.Structure):
    _fields_=[("biSize",ctypes.c_uint32),("biWidth",ctypes.c_long),("biHeight",ctypes.c_long),
              ("biPlanes",ctypes.c_uint16),("biBitCount",ctypes.c_uint16),("biCompression",ctypes.c_uint32),
              ("biSizeImage",ctypes.c_uint32),("biXPelsPerMeter",ctypes.c_long),("biYPelsPerMeter",ctypes.c_long),
              ("biClrUsed",ctypes.c_uint32),("biClrImportant",ctypes.c_uint32)]
bi = BIH(); bi.biSize=ctypes.sizeof(bi); bi.biWidth=w; bi.biHeight=-h; bi.biPlanes=1; bi.biBitCount=32
buf = ctypes.create_string_buffer(w*4*h)
g32.GetDIBits(mem, bmp, 0, h, buf, ctypes.byref(bi), 0)
img = np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 4)[:,:,:3][:,:,::-1].copy()
Image.fromarray(img).save(r"F:\work\research-build\luna-screen-coach\runtime\repro\phys-context.png")
print(f"panel at ({r.left},{r.top})-({r.right},{r.bottom}); context crop origin=({x0},{y0}) size={w}x{h}")
g32.DeleteObject(bmp); g32.DeleteDC(mem); u.ReleaseDC(0, hdc)