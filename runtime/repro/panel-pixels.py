import ctypes, ctypes.wintypes as wt, sys
from PIL import Image
import numpy as np

u = ctypes.windll.user32; g32 = ctypes.windll.gdi32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))

tag = sys.argv[1] if len(sys.argv) > 1 else "now"
outdir = r"F:\work\research-build\luna-screen-coach\runtime\repro"

PANEL = None
EP = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
_cands = []
def cb(h, l):
    b = ctypes.create_unicode_buffer(300); u.GetWindowTextW(h, b, 300)
    if b.value == "AI Screen Coach":
        r = wt.RECT(); u.GetWindowRect(h, ctypes.byref(r))
        w, ht = r.right-r.left, r.bottom-r.top
        # The panel is the tall 682x1093 window; the toast is a small strip. Skip the
        # parked position Windows uses for hidden windows (-32000) and any degenerate size.
        if r.left > -30000 and w > 300 and ht > 500:
            _cands.append((w*ht, h))
    return True
u.EnumWindows(EP(cb), 0)
if not _cands:
    print(f"[{tag}] panel not found"); sys.exit(1)
PANEL = max(_cands)[1]

r = wt.RECT(); u.GetWindowRect(PANEL, ctypes.byref(r))
w, h = r.right-r.left, r.bottom-r.top

hdc = u.GetDC(0); mem = g32.CreateCompatibleDC(hdc)
bmp = g32.CreateCompatibleBitmap(hdc, w, h); g32.SelectObject(mem, bmp)
g32.BitBlt(mem, 0, 0, w, h, hdc, r.left, r.top, 0x00CC0020)
class BIH(ctypes.Structure):
    _fields_=[("biSize",ctypes.c_uint32),("biWidth",ctypes.c_long),("biHeight",ctypes.c_long),
              ("biPlanes",ctypes.c_uint16),("biBitCount",ctypes.c_uint16),("biCompression",ctypes.c_uint32),
              ("biSizeImage",ctypes.c_uint32),("biXPelsPerMeter",ctypes.c_long),("biYPelsPerMeter",ctypes.c_long),
              ("biClrUsed",ctypes.c_uint32),("biClrImportant",ctypes.c_uint32)]
bi = BIH(); bi.biSize=ctypes.sizeof(bi); bi.biWidth=w; bi.biHeight=-h; bi.biPlanes=1; bi.biBitCount=32
buf = ctypes.create_string_buffer(w*4*h)
g32.GetDIBits(mem, bmp, 0, h, buf, ctypes.byref(bi), 0)
img = np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 4)[:,:,:3][:,:,::-1].copy()
Image.fromarray(img).save(rf"{outdir}\px-{tag}.png")
g32.DeleteObject(bmp); g32.DeleteDC(mem); u.ReleaseDC(0, hdc)

bg = (np.abs(img.astype(int)-np.array([0xf4,0xf6,0xfb])).sum(axis=2) <= 9).mean()
lum = img.astype(int).sum(axis=2)/3
# Panel text/chrome is dark on the pale background; a blank panel has none.
inner = lum[20:-20, 20:-20]
content = (inner < 170).mean()
# Distinct colours: a live UI has many; a single-fill blank has ~1.
colours = len(np.unique(img.reshape(-1,3), axis=0))
print(f"[{tag}] hwnd={PANEL} rect=({r.left},{r.top}) {w}x{h} | coach-bg={bg:.3f} dark-content={content:.4f} distinct-colours={colours}")