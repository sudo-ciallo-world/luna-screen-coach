// Minimal isolated repro: does Electron re-apply WS_EX_TOPMOST after the OS
// restores a minimized frameless always-on-top window?
import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
let win = null;
app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 400, height: 300, show: true, frame: false, alwaysOnTop: true,
    backgroundColor: "#204060", title: "TopmostProbe",
    webPreferences: { preload: path.join(root, "preload.cjs"), contextIsolation: true },
  });
  win.loadFile(path.join(root, "index.html"));
});
ipcMain.handle("step", (_e, op) => {
  const w = win;
  switch (op) {
    case "report": return { alwaysOnTop: w.isAlwaysOnTop(), minimized: w.isMinimized(), visible: w.isVisible() };
    case "minimize": w.minimize(); return "minimized";
    case "restore": w.restore(); return "restore()";
    case "show": w.show(); return "show()";
    case "moveTop": w.moveTop(); return "moveTop()";
    case "focus": w.focus(); return "focus()";
    case "aoTrue": w.setAlwaysOnTop(true); return "setAlwaysOnTop(true)";
    case "aoLevel": w.setAlwaysOnTop(true, "screen-saver"); return "setAlwaysOnTop(true,screen-saver)";
    case "lvlNormal": { w.setAlwaysOnTop(true, "normal"); return "level=normal"; }
    case "lvlFloating": { w.setAlwaysOnTop(true, "floating"); return "level=floating"; }
    case "lvlTornOff": { w.setAlwaysOnTop(true, "torn-off-menu"); return "level=torn-off-menu"; }
    case "lvlModal": { w.setAlwaysOnTop(true, "modal-panel"); return "level=modal-panel"; }
    case "lvlMainMenu": { w.setAlwaysOnTop(true, "main-menu"); return "level=main-menu"; }
    case "lvlStatus": { w.setAlwaysOnTop(true, "status"); return "level=status"; }
    case "lvlPopUp": { w.setAlwaysOnTop(true, "pop-up-menu"); return "level=pop-up-menu"; }
    case "lvlScreenSaver": { w.setAlwaysOnTop(true, "screen-saver"); return "level=screen-saver"; }
    case "aoOffOn": w.setAlwaysOnTop(false); w.setAlwaysOnTop(true); return "off->on";
    case "hideShow": w.hide(); w.show(); return "hide()->show()";
    case "showInactive": w.showInactive(); return "showInactive()";
    case "setBounds": { const b = w.getBounds(); w.setBounds({ ...b, x: b.x }); return "setBounds(same)"; }
    default: return "unknown";
  }
});
app.on("window-all-closed", () => app.quit());
