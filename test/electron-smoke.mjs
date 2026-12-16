import { app, BrowserWindow, ipcMain, desktopCapturer, screen } from "electron";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIScreenCoachService } from "../coach-service.mjs";
import { normalizeTarget } from "../coach-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "coach-electron-smoke-"));
app.setPath("userData", path.join(temp, "profile"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
let window;
try {
  const events = [];
  window = new BrowserWindow({ show: false, width: 440, height: 720,
    webPreferences: { preload: path.join(root, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true,
      offscreen: true, backgroundThrottling: false } });
  const config = { model: "gpt-6-astra", effort: "low", defaultMode: "on-demand", goal: "测试目标",
    serviceTier: "priority", doubaoTtsSpeechRate: 100, showRings: false };
  const service = new AIScreenCoachService({ root: temp, config,
    captureScreen: async () => ({ text: "", imageUrl: "", sample: [1], displayId: 1,
      displayName: "合成测试屏幕", displayBounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    emit: (type, payload) => { events.push({ type, payload }); window.webContents.send("coach:event", { type, payload }); },
  });
  let pending = false;
  service.streamModel = async request => {
    request.onDelta("<coach>当前配置正确。");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, pending ? 10000 : 80);
      request.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("cancelled", "AbortError"));
      }, { once: true });
    });
    request.onDelta('点击保存即可。</coach><target>{"x":400,"y":400,"width":100,"height":50,"label":"保存"}</target>');
    request.metrics.actualServiceTier = "default";
  };
  const handlers = {
    "coach:get-state": () => ({ ...service.getState(), captureReady: true, ringsVisible: config.showRings }),
    "coach:set-rings": (_event, enabled) => {
      config.showRings = enabled;
      window.webContents.send("coach:event", { type: "state", payload: { ringsVisible: enabled } });
      return enabled;
    },
    "coach:get-conversation": () => service.getConversation(),
    "coach:ask": (_, text) => service.ask(text),
    "coach:cancel": () => service.cancelRequest(),
    "coach:analyze": () => service.analyzeCurrentScreen("manual"),
    "coach:set-model": (_, model) => service.setModel(model),
    "coach:set-effort": (_, effort) => service.setEffort(effort),
    "coach:set-screen-selection": (_, selection) => service.setScreenSelection(selection),
    "coach:set-analysis-mode": (_, mode) => service.setAnalysisMode(mode),
    "coach:new-session": () => service.newSession(),
    "coach:load-session": (_, id) => service.loadSession(id),
    "coach:set-goal": (_, goal) => service.setGoal(goal),
    "coach:get-upstream-models": async (_event, provider) => {
      await new Promise(resolve => setTimeout(resolve, provider === "sub2api" ? 120 : 10));
      return { [provider]: [provider === "cpa" ? "CPA-ONLY-TEST" : "SUB2-ONLY-TEST"], errors: {},
        sources: { [provider]: { origin: "http://fixture", path: "/v1/models" } } };
    },
    "coach:add-model": (_, model) => service.addModel(model),
    "coach:delete-model": (_, modelId) => service.deleteModel(modelId),
    "coach:refresh-research": () => {
      service.researchBySession.set(service.currentSessionId, {
        query: "测试公开资料", fetchedAt: new Date().toISOString(),
        sources: [{ number: 1, title: "测试文档", url: "https://docs.example.invalid/", text: "测试正文" }],
      });
      window.webContents.send("coach:event", { type: "state", payload: service.getState() });
      return service.getState().research;
    },
  };
  for (const [name, handler] of Object.entries(handlers)) ipcMain.handle(name, handler);
  ipcMain.on("window:release-focus", () => {});
  await window.loadFile(path.join(root, "index.html"));
  const js = expression => window.webContents.executeJavaScript(expression);
  await js(`new Promise(resolve => {
    const check = () => document.querySelector('#model-select').options.length === 4 ? resolve() : setTimeout(check, 10);
    check();
  })`);
  assert.deepEqual(await js(`Array.from(document.querySelector('#model-select').options).map(o=>o.value)`),
    ["gpt-5.6-luna", "gemini-3.8-flash-high", "deepseek-v4.1-flash", "gpt-6-astra"]);
  assert.equal(await js(`document.querySelector('#analysis-mode-select').value`), "full");
  await js(`document.querySelector('#analysis-mode-select').value='locate';
    document.querySelector('#analysis-mode-select').dispatchEvent(new Event('change'));
    document.querySelector('#screen-selection-select').value='cursor';
    document.querySelector('#screen-selection-select').dispatchEvent(new Event('change'));`);
  await js(`new Promise(resolve => setTimeout(resolve, 40))`);
  assert.equal(config.analysisMode, "locate");
  assert.equal(config.screenSelection, "cursor");
  assert.equal(config.effort, "low");
  await js(`document.querySelector('#analysis-mode-select').value='full';
    document.querySelector('#analysis-mode-select').dispatchEvent(new Event('change'));
    document.querySelector('#screen-selection-select').value='all';
    document.querySelector('#screen-selection-select').dispatchEvent(new Event('change'));`);
  await js(`new Promise(resolve => setTimeout(resolve, 40))`);
  assert.equal(await js(`document.querySelector('#rings-label').textContent`), "红圈关");
  await js(`document.querySelector('#rings-button').click()`);
  await js(`new Promise(resolve => setTimeout(resolve, 30))`);
  assert.equal(config.showRings, true);
  assert.equal(await js(`document.querySelector('#rings-label').textContent`), "红圈开");
  assert.equal(await js(`document.querySelector('#rings-button').getAttribute('aria-pressed')`), "true");
  await js(`document.querySelector('#manage-models-button').click()`);
  assert.equal(await js(`!document.querySelector('#model-modal').classList.contains('is-hidden')`), true);
  assert.equal(await js(`document.querySelectorAll('.modal-model-item').length`), 4);
  await js(`document.querySelector('#new-model-custom-id').value='OLD-SUB2';
    document.querySelector('#new-model-provider').value='cpa';
    document.querySelector('#new-model-provider').dispatchEvent(new Event('change'));`);
  await js(`new Promise(resolve => setTimeout(resolve, 180))`);
  assert.deepEqual(await js(`Array.from(document.querySelector('#new-model-upstream-select').options).map(o=>o.value)`),
    ["CPA-ONLY-TEST"]);
  assert.equal(await js(`document.querySelector('#new-model-custom-id').value`), "");
  assert.match(await js(`document.querySelector('#upstream-source-status').textContent`), /CPA · 1 个模型/);
  await js(`document.querySelector('#new-model-provider').value='sub2api';
    document.querySelector('#new-model-provider').dispatchEvent(new Event('change'));`);
  assert.equal(await js(`document.querySelector('#new-model-upstream-select').disabled`), true);
  await js(`new Promise(resolve => setTimeout(resolve, 180))`);
  assert.deepEqual(await js(`Array.from(document.querySelector('#new-model-upstream-select').options).map(o=>o.value)`),
    ["SUB2-ONLY-TEST"]);
  assert.equal(await js(`document.querySelector('#new-model-label').value`), "SUB2-ONLY-TEST");
  await js(`document.querySelector('#close-model-modal').click()`);
  assert.equal(await js(`document.querySelector('#model-modal').classList.contains('is-hidden')`), true);
  await js(`document.querySelector('.research-panel').open=true; document.querySelector('#research-query').value='测试公开资料'; document.querySelector('#research-button').click();`);
  await js(`new Promise(resolve => setTimeout(resolve, 80))`);
  assert.match(await js(`document.querySelector('#research-status').textContent`), /测试文档/);
  await js(`document.querySelector('.research-panel').open=false`);
  await js(`window.aiScreenCoach.ask('如何保存？')`);
  await js(`new Promise(resolve => setTimeout(resolve, 30))`);
  assert.match(await js(`document.querySelector('.assistant-message:last-child p').textContent`), /当前配置正确。点击保存即可/);
  assert.match(await js(`document.querySelector('.assistant-message:last-child .message-meta').textContent`), /Fast 已请求.*default.*未确认 Fast 生效/);
  assert.match(await js(`document.querySelector('.assistant-message:last-child .message-meta').textContent`), /1 处圈选/);
  assert.deepEqual(events.filter(e => e.type === "target").at(-1).payload.targets.map(item => item.label), ["保存"]);
  pending = true;
  await js(`document.querySelector('#message-input').value='取消测试'; document.querySelector('#send-button').click();`);
  await js(`new Promise(resolve => setTimeout(resolve, 60))`);
  assert.equal(await js(`document.querySelector('#send-button span').textContent`), "取消");
  assert.equal(await js(`document.querySelector('#analysis-mode-select').disabled &&
    document.querySelector('#screen-selection-select').disabled`), true);
  window.webContents.send("coach:event", { type: "assistant-progress",
    payload: { id: service.activeRequest.messageId, stage: "stream", connected: true, hasText: false, elapsedMs: 8000 } });
  await js(`new Promise(resolve => setTimeout(resolve, 30))`);
  assert.match(await js(`document.querySelector('.assistant-message:last-child .message-meta').textContent`), /上游已连接.*8 秒/);
  await js(`document.querySelector('#send-button').click();`);
  await js(`new Promise(resolve => setTimeout(resolve, 60))`);
  assert.match(await js(`document.querySelector('.assistant-message:last-child .message-meta').textContent`), /已取消/);
  assert.equal(await js(`document.querySelector('#send-button span').textContent`), "发送");
  assert.equal(service.history.length, 2);
  pending = false;
  let researchTurn = 0;
  service.searchDocs = async () => ({
    query: "Sub2API 公开配置", fetchedAt: new Date().toISOString(),
    sources: [{ number: 1, title: "自动搜索验收来源", url: "https://example.com/auto", text: "test evidence" }],
  });
  service.streamModel = async request => {
    request.onDelta(++researchTurn === 1
      ? '<search>{"query":"Sub2API 公开配置"}</search>'
      : '<coach>已查公开文档[1]。</coach><target>null</target>');
  };
  await js(`window.aiScreenCoach.ask('自动联网验收')`);
  await js(`new Promise(resolve => setTimeout(resolve, 50))`);
  assert.match(await js(`document.querySelector('.assistant-message:last-child details').textContent`), /自动搜索验收来源/);
  assert.ok(events.some(event => event.type === "assistant-tool"));
  assert.doesNotMatch(await js(`document.querySelector('.assistant-message:last-child p').textContent`), /search/);
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  fs.mkdirSync(path.join(root, "runtime", "acceptance"), { recursive: true });
  fs.writeFileSync(path.join(root, "runtime", "acceptance", "electron-smoke.png"),
    (await window.webContents.capturePage()).toPNG());
  window.setSize(380, 720);
  await js(`new Promise(resolve => setTimeout(resolve, 80))`);
  assert.equal(await js(`document.querySelector('.window-actions').getBoundingClientRect().left >=
    document.querySelector('.brand-lockup').getBoundingClientRect().right`), true);
  assert.equal(await js(`[...document.querySelectorAll('.capture-row select')].every(select => {
    const r=select.getBoundingClientRect();
    return r.width >= 100 && r.left >= 0 && r.right <= innerWidth;
  })`), true);
  fs.writeFileSync(path.join(root, "runtime", "acceptance", "electron-smoke-narrow.png"),
    (await window.webContents.capturePage()).toPNG());
  const overlay = new BrowserWindow({ show: false, frame: false, width: 960, height: 540,
    webPreferences: { preload: path.join(root, "overlay-preload.cjs"), sandbox: true,
      contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  await overlay.loadFile(path.join(root, "overlay.html"));
  // Known reference rectangles: two small controls on the same row of one screen.
  const detailFrame = { pixelSize: { width: 3840, height: 2160 }, detailRect: { x: 960, y: 540, width: 960, height: 960 } };
  const rings = [
    normalizeTarget({ space: "detail", x: 0, y: 0, width: 100, height: 100, label: "保存" }, detailFrame),
    normalizeTarget({ space: "detail", x: 200, y: 0, width: 100, height: 100, label: "Country" }, detailFrame),
  ];
  const measure = () => overlay.webContents.executeJavaScript(`new Promise(resolve => setTimeout(() => resolve({
    width: innerWidth, height: innerHeight,
    rings: [...document.querySelectorAll('.target-ring')].map(node => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
    labels: [...document.querySelectorAll('.target-label')].map(node => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, text: node.textContent };
    }),
  }), 90))`);
  const viewport = { width: 960, height: 600, x: 0, y: 0 };
  overlay.webContents.send("target-overlay:update", { targets: rings, viewport });
  const drawn = await measure();
  assert.equal(drawn.rings.length, 2);
  // Every ring lands exactly on its normalized rectangle, with no padding or floor.
  drawn.rings.forEach((ring, index) => {
    const expected = rings[index];
    assert.ok(Math.abs(ring.x - expected.x / 1000 * viewport.width) < 0.6, `ring ${index} x`);
    assert.ok(Math.abs(ring.y - expected.y / 1000 * viewport.height) < 0.6, `ring ${index} y`);
    assert.ok(Math.abs(ring.width - expected.width / 1000 * viewport.width) < 0.6, `ring ${index} width`);
    assert.ok(Math.abs(ring.height - expected.height / 1000 * viewport.height) < 0.6, `ring ${index} height`);
  });
  // A small control must not be inflated into the neighbouring control.
  assert.ok(drawn.rings[0].width < viewport.width * 0.06);
  assert.deepEqual(drawn.labels.map(item => item.text), ["保存", "Country"]);
  const [first, second] = drawn.labels;
  assert.equal(first.x < second.x + second.width && first.x + first.width > second.x &&
    first.y < second.y + second.height && first.y + first.height > second.y, false,
  "labels on the same row must not stack");
  // Windows may shift the overlay window; the display offset is compensated.
  overlay.webContents.send("target-overlay:update", { targets: rings, viewport: { width: 960, height: 600, x: 0, y: 30 } });
  const shifted = await measure();
  assert.ok(Math.abs(shifted.rings[0].y - (rings[0].y / 1000 * 600 + 30)) < 0.6);
  // No rings means nothing is painted.
  overlay.webContents.send("target-overlay:update", { targets: [], viewport });
  assert.equal((await measure()).rings.length, 0);
  overlay.destroy();
  // Read-only capture feasibility: do not persist or upload the user's desktop.
  const display = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({ types: ["screen"], fetchWindowIcons: false,
    thumbnailSize: { width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor) } });
  assert.ok(sources.length > 0 && sources.some(source => !source.thumbnail.isEmpty() || source.id.startsWith("screen:")));
  console.log(JSON.stringify({ result: "PASS", renderer: "stream/cancel/history/model-list/service-tier/detail-overlay/multi-ring-geometry",
    nativeCapture: sources.map(source => ({ displayId: source.display_id, size: source.thumbnail.getSize() })),
    desktopSavedOrUploaded: false }));
  service.dispose();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  window?.destroy();
  app.quit();
}
});
