import { app, BrowserWindow, screen, desktopCapturer } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { updateTargetOverlayWindow } from "../coach-window.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "coach-native-ring-")));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const windows = [];
app.whenReady().then(async () => {
  try {
    const display = [...screen.getAllDisplays()].sort((a, b) => a.bounds.x - b.bounds.x)[0];
    const fixture = new BrowserWindow({
      x: display.workArea.x + 40, y: display.workArea.y + 40,
      width: 640, height: 360, frame: false, show: false,
      focusable: false, type: "toolbar", alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    windows.push(fixture);
    await fixture.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
      <html lang="zh-CN"><meta charset="utf-8"><style>
      body{margin:0;background:#f4f6fb;color:#192335;font:20px "Segoe UI","Microsoft YaHei",sans-serif;padding:32px}
      h1{font-size:24px}button{position:absolute;left:230px;top:170px;width:180px;height:60px;
      background:white;border:1px solid #aab7ca;border-radius:8px;font:inherit}
      </style><h1>AI Screen Coach · 合成验收</h1><p>红圈应贴合下方按钮，不移动鼠标。</p>
      <button id="target">保存 · 测试数据</button></html>`));
    fixture.setAlwaysOnTop(true, "screen-saver");
    fixture.showInactive();
    const overlay = new BrowserWindow({
      ...display.bounds, frame: false, fullscreen: true, show: false,
      transparent: true, backgroundColor: "#00000000", focusable: false,
      type: "toolbar", alwaysOnTop: true, hasShadow: false, movable: false, resizable: false,
      webPreferences: { preload: path.join(root, "overlay-preload.cjs"), sandbox: true,
        contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    windows.push(overlay);
    overlay.setIgnoreMouseEvents(true, { forward: true });
    overlay.setAlwaysOnTop(true, "screen-saver");
    await overlay.loadFile(path.join(root, "overlay.html"));
    const bounds = fixture.getContentBounds();
    const rect = await fixture.webContents.executeJavaScript(`(() => {
      const r=document.querySelector('#target').getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height};
    })()`);
    const target = {
      x: (bounds.x + rect.x - display.bounds.x) / display.bounds.width * 1000,
      y: (bounds.y + rect.y - display.bounds.y) / display.bounds.height * 1000,
      width: rect.width / display.bounds.width * 1000,
      height: rect.height / display.bounds.height * 1000,
      label: "保存 · 合成验收", displayId: display.id,
    };
    updateTargetOverlayWindow(overlay, { displayBounds: display.bounds, targets: [target] }, () => true);
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(overlay.isVisible(), true);
    assert.equal(overlay.isFocused(), false);
    assert.equal(fixture.isFocused(), false);
    const sources = await desktopCapturer.getSources({
      types: ["screen"], fetchWindowIcons: false,
      thumbnailSize: { width: Math.round(display.size.width * display.scaleFactor),
        height: Math.round(display.size.height * display.scaleFactor) },
    });
    const image = sources.find(item => item.display_id === String(display.id)).thumbnail;
    const size = image.getSize();
    const sx = size.width / display.bounds.width, sy = size.height / display.bounds.height;
    // Save only our opaque synthetic fixture, never the desktop around it.
    const crop = image.crop({
      x: Math.round((bounds.x - display.bounds.x) * sx),
      y: Math.round((bounds.y - display.bounds.y) * sy),
      width: Math.floor(bounds.width * sx), height: Math.floor(bounds.height * sy),
    });
    const bitmap = crop.toBitmap(), pixels = crop.getSize();
    let redEdgePixels = 0;
    const left = rect.x * sx, top = rect.y * sy, right = (rect.x + rect.width) * sx;
    const bottom = (rect.y + rect.height) * sy;
    for (let y = Math.max(0, Math.floor(top - 4 * sy)); y < Math.min(pixels.height, bottom + 4 * sy); y++) {
      for (let x = Math.max(0, Math.floor(left - 4 * sx)); x < Math.min(pixels.width, right + 4 * sx); x++) {
        if (Math.min(Math.abs(x - left), Math.abs(x - right), Math.abs(y - top), Math.abs(y - bottom)) > 5 * Math.max(sx, sy)) continue;
        const offset = (y * pixels.width + x) * 4;
        if (bitmap[offset + 2] > 170 && bitmap[offset + 1] < 120 && bitmap[offset] < 140) redEdgePixels++;
      }
    }
    assert.ok(redEdgePixels > 200, `Expected red native pixels on the target edges, got ${redEdgePixels}`);
    const output = path.join(root, "runtime", "acceptance");
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, "native-ring-20261017.png"), crop.toPNG());
    fs.writeFileSync(path.join(output, "native-ring-20261017.json"),
      JSON.stringify({ result: "PASS", redEdgePixels, displayBounds: display.bounds,
        fixtureBounds: bounds, target, focused: false, modelCalls: 0 }, null, 2));
    console.log(JSON.stringify({ result: "PASS", nativeRing: true, redEdgePixels, focused: false, modelCalls: 0 }));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    for (const window of windows.reverse()) if (!window.isDestroyed()) window.destroy();
    app.quit();
  }
});
