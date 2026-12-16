import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nativeImage } from "electron";
import { AIScreenCoachService } from "../coach-service.mjs";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function verifyMultiScreen({ capture, main, fixtures, config, live = false }) {
  const primary = fixtures[0];
  const button = await primary.webContents.executeJavaScript(`(() => {
    const r=document.querySelector('button').getBoundingClientRect();
    return {x:r.x,y:r.y,width:r.width,height:r.height};
  })()`);
  const display = primary.getBounds();
  main.setPosition(Math.round(display.x + button.x - 30), Math.round(display.y + button.y - 100));
  main.show();
  main.focus();
  await wait(800);
  const focusBefore = main.isFocused();
  const frame = await capture({ preview: false });
  assert.equal(frame.screens.length, fixtures.length);
  assert.equal(main.getOpacity(), 1);
  assert.equal(main.isVisible(), true);
  assert.equal(main.isMinimized(), false);
  assert.equal(main.isFocused(), focusBefore);
  for (const shot of frame.screens) {
    const fixture = fixtures.find(item => {
      const bounds = item.getBounds();
      return bounds.x === shot.displayBounds.x && bounds.y === shot.displayBounds.y;
    });
    assert.ok(fixture, "每张发送图必须对应一个覆盖整屏的合成验收窗口");
    const rect = await fixture.webContents.executeJavaScript(`(() => {
      const r=document.querySelector('button').getBoundingClientRect();
      return {x:r.x+12,y:r.y+12};
    })()`);
    const image = nativeImage.createFromDataURL(shot.imageUrl);
    const size = image.getSize();
    const x = Math.round(rect.x / shot.displayBounds.width * size.width);
    const y = Math.round(rect.y / shot.displayBounds.height * size.height);
    const pixel = [...image.toBitmap().subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)];
    // The first display's button is physically UNDER the coach. Blue proves
    // native desktop capture saw the real control, not a gray mask/the coach.
    assert.ok(pixel[0] > 130 && pixel[1] < 140 && pixel[2] < 80,
      `显示器 ${shot.displayId} 没有抓到蓝色按钮：${pixel}`);
  }
  console.log(JSON.stringify({ result: "PASS", displays: frame.screens.length,
    behindCoachVisible: true, opacityRestored: true, focusPreserved: true,
    savedOrUploadedRealDesktop: false }));
  if (!live) return;
  const targetScreen = frame.screens.at(-1);
  const events = [];
  const service = new AIScreenCoachService({
    root: fs.mkdtempSync(path.join(os.tmpdir(), "coach-multiscreen-live-")),
    config: { ...config, defaultMode: "on-demand", relocateChangedScreenTargets: false },
    captureScreen: options => options.displayId == null ? Promise.resolve(frame) : capture(options),
    emit: (type, payload) => events.push({ type, payload }),
  });
  await service.ask(`合成多屏验收，不要联网：请只找到显示器 displayId=${targetScreen.displayId} 上的“保存测试配置”按钮，说明点哪里并圈选。不要点击，不要操作教练本身。`);
  const result = events.find(event => event.type === "assistant-end");
  const payload = events.filter(event => event.type === "target" && event.payload.targets?.length).at(-1)?.payload;
  const rings = (payload?.targets || []).filter(item => String(item.displayId) === String(targetScreen.displayId));
  service.dispose();
  assert.ok(result, "真实多图模型请求必须成功");
  const ring = rings[0];
  assert.ok(ring, `必须在目标显示器上给出圈选，实际得到 ${JSON.stringify(payload?.targets)}`);
  assert.match(ring.label, /保存/);
  const fixture = fixtures.find(item => item.getBounds().x === targetScreen.displayBounds.x && item.getBounds().y === targetScreen.displayBounds.y);
  const rect = await fixture.webContents.executeJavaScript(`(() => {
    const r=document.querySelector('button').getBoundingClientRect();
    return {x:r.x/innerWidth*1000,y:r.y/innerHeight*1000,width:r.width/innerWidth*1000,height:r.height/innerHeight*1000};
  })()`);
  const centerX = ring.x + ring.width / 2;
  const centerY = ring.y + ring.height / 2;
  assert.ok(centerX >= rect.x && centerX <= rect.x + rect.width && centerY >= rect.y && centerY <= rect.y + rect.height);
  console.log(JSON.stringify({ result: "PASS", liveModel: config.model, effort: config.effort,
    imageCount: result.payload.metrics.imageCount, targetDisplay: ring.displayId,
    totalMs: result.payload.metrics.totalMs, targets: payload.targets }));
}
