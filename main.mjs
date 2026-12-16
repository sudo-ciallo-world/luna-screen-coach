import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  screen,
  session,
  Tray,
} from "electron";
import { createRequire } from "node:module";
import { AIScreenCoachService } from "./coach-service.mjs";
import { FollowController } from "./coach-follow.mjs";
import { cropAroundCursor, normalizeTarget } from "./coach-core.mjs";
import { restoreCoachWindow, reassertCoachTopmost, createUnobstructedCapture, updateTargetOverlayWindow } from "./coach-window.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(root, "coach.config.json");
// Demo recording layout (--record-demo): a 16:9 crop of the display's left part.
const DEMO_CROP_WIDTH = 2096;
const DEMO_FIXTURE_WIDTH = 1560;
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const restoreShortcut = "CommandOrControl+Alt+S";
const require = createRequire(import.meta.url);

let mainWindow = null;
const overlayWindows = new Map();
// Newest target request, remembered even while the rings are hidden, so re-enabling
// them brings the current guidance back instead of waiting for the next answer.
let currentTargetOverlay = null;
let overlayGeneration = 0;
let service = null;
let followController = null;
// Global click sensing for follow mode only. It is loaded and started when the user
// turns follow mode on and stopped when it is off, so the other modes never hook input.
let inputHook = null;
let inputHookRunning = false;
let acceptanceWindow = null;
let tray = null;
let lastMinimizeButtonAt = 0;
let forcedRestoreWindowStart = 0;
let forcedRestoreInWindow = 0;
// The user's pin choice, so a restore re-asserts what they picked instead of
// forcing the panel back on top of a window they deliberately unpinned it from.
let panelPinned = true;
const acceptanceExtraWindows = [];
const unobstructedCapture = createUnobstructedCapture();

// A wake issued while the window's minimize transition is still running leaves Chromium's
// page visibility stuck at "hidden": the panel comes back as a bare background colour and
// the renderer stops issuing frames entirely -- requestAnimationFrame never fires again,
// so the window looks permanently blank (the "empty rectangle" report; the DOM is intact
// and the process is healthy). The OS can also land its own minimize a frame after the
// event, which swallows the restore. Both are cured the same way: look again once the
// transition has settled and re-issue the restore.
// A window can report document.visibilityState "visible" and still be producing no
// frames: Chromium throttles a renderer it believes is occluded or backgrounded down to
// 1 fps, and at 1 fps the compositor stops presenting, so the panel keeps its window and
// paints nothing at all (the "empty rectangle" report -- the DOM is intact and the
// process is healthy). A real requestAnimationFrame callback is therefore the only
// honest health check here; visibilityState is not enough. When the probe comes back
// throttled, re-issuing the restore once the transition has settled clears it.
let wakeRecoveryRunning = false;
let lastRendererRebuildAt = 0;
let rapidRendererRebuilds = 0;
let pendingOsWakeTimer = null;

function rendererFrameProbe() {
  return mainWindow.webContents.executeJavaScript(
    "new Promise(resolve => { const timer = setTimeout(() => resolve(\"stalled\"), 400);" +
    " requestAnimationFrame(() => { clearTimeout(timer); resolve(\"live\"); }); })",
  );
}

async function settleWake(attempt = 0, activate = false) {
  if (attempt === 0) {
    // One recovery chain at a time: a burst of wakes must not stack a dozen of them.
    if (wakeRecoveryRunning) return;
    wakeRecoveryRunning = true;
  }
  const finished = () => { wakeRecoveryRunning = false; };
  if (!mainWindow || mainWindow.isDestroyed()) return finished();
  // The in-app minimize button is the user asking for the panel to go away.
  if (Date.now() - lastMinimizeButtonAt < 1500) return finished();
  if (!mainWindow.isMinimized()) {
    let probe = "stalled";
    try {
      probe = await rendererFrameProbe();
    } catch {
      probe = "stalled";
    }
    if (probe === "live") return finished();
  }
  if (attempt >= 5) {
    return finished();
  }
  restoreCoachWindow(mainWindow, { alwaysOnTop: panelPinned, activate });
  setTimeout(() => { void settleWake(attempt + 1, activate); }, 420);
}

// Every wake path used to be a no-op once the main window was gone:
// restoreCoachWindow returns immediately on an isDestroyed() window, and the toast, the
// profile and the bubble all test mainWindow?.isDestroyed() too. So a window destroyed
// underneath the app -- the OS closing it, or the renderer exiting -- left the process
// running with a live tray icon and a live global shortcut but no panel at all, and
// nothing the user could press would bring one back (the "唤不出来" report: process
// alive, zero top-level windows). Rebuild the window instead of restoring a corpse.
function ensureMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return true;
  if (!gotLock) return false;
  // Before ready the normal init below has not run yet, and createWindow() would then be
  // called twice -- the second call overwrites mainWindow and leaks the first panel. The
  // startup path is the one that owns the first window, so do nothing here.
  if (!app.isReady()) return false;
  mainWindow = null;
  try {
    createWindow();
  } catch (error) {
    console.error("Coach window rebuild failed", error.message);
    return false;
  }
  return true;
}

// The panel is placed on whatever display the user was working on -- on this desk that
// is routinely a secondary monitor. If that monitor is unplugged, powered off or dropped
// by a display reconfiguration, Windows keeps the window on coordinates that no longer
// exist: the app still reports it visible, restore()/show()/focus() all succeed and log
// normally, the tray icon and the shortcut stay live, and the user sees nothing at all
// (the "唤不出来" report). Put it back on a display that is actually connected.
function ensureOnScreen(window) {
  const bounds = window.getBounds();
  const areas = screen.getAllDisplays().map(display => display.workArea);
  const reachable = areas.some(area =>
    bounds.x < area.x + area.width && bounds.x + bounds.width > area.x &&
    bounds.y < area.y + area.height && bounds.y + bounds.height > area.y);
  if (reachable) return false;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  window.setBounds({
    x: Math.round(area.x + Math.max(0, (area.width - bounds.width) / 2)),
    y: Math.round(area.y + Math.max(0, (area.height - bounds.height) / 2)),
    width: bounds.width,
    height: bounds.height,
  });
  return true;
}

function wakeCoach(reason) {
  if (!ensureMainWindow()) return;
  ensureOnScreen(mainWindow);
  restoreCoachWindow(mainWindow, { alwaysOnTop: panelPinned });
  // Let the transition settle, then make sure the panel really came back painted.
  setTimeout(() => { void settleWake(0); }, 250);
}

function scheduleOsWake(reason, delay = 180) {
  if (pendingOsWakeTimer) clearTimeout(pendingOsWakeTimer);
  pendingOsWakeTimer = setTimeout(() => {
    pendingOsWakeTimer = null;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (Date.now() - lastMinimizeButtonAt < 1500) return;
    if (mainWindow.isMinimized()) {
      wakeCoach(reason);
      return;
    }
    // A taskbar restore can report "restored" before Windows has reapplied the
    // topmost style. Reassert once after the shell transition settles, without
    // stealing focus from the user's current app.
    ensureOnScreen(mainWindow);
    reassertCoachTopmost(mainWindow, panelPinned);
    mainWindow.showInactive();
  }, delay);
}

app.setName("AI Screen Coach");
// Chromium's native occlusion tracking sees the fullscreen always-on-top ring overlay
// covering the coach panel and stops painting the panel's surface. The page stays
// loaded -- CDP showed 311 elements and readyState complete -- but the window shows an
// empty rectangle, and the renderer stops producing frames entirely. Paint it always.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
// Belt and braces. Even with the occlusion tracker off, Chromium can still decide that an
// always-on-top panel covered by the ring overlay is "occluded" and background it: the
// renderer is then throttled to 1 fps and presents no frames while
// document.visibilityState still reads "visible". Never background this window.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // app.quit() only *requests* shutdown, and whenReady below still fired in the losing
  // instance: it built a second panel, a second tray icon and a doomed shortcut
  // registration before dying. The duplicate panel flashed up and vanished, and the
  // "Lock file can not be created" / "shortcut unavailable" lines it left in
  // app.stderr.log looked like the primary had failed. A losing instance must never
  // initialize, so it is gated again inside whenReady.
  app.quit();
} else {
  app.on("second-instance", () => wakeCoach("second-instance"));
  app.on("activate", () => wakeCoach("activate"));
}

function send(type, payload) {
  if (type === "target") {
    if (payload?.clear) {
      currentTargetOverlay = null;
      hideTargetOverlay();
    } else {
      showTargetOverlay(payload);
    }
  }
  if (!mainWindow?.isDestroyed()) {
    mainWindow.webContents.send("coach:event", { type, payload });
  }
}

function overlayIsVisible() {
  for (const window of overlayWindows.values()) {
    if (!window.isDestroyed() && window.isVisible()) return true;
  }
  return false;
}

function hideTargetOverlay() {
  overlayGeneration++;
  for (const window of overlayWindows.values()) window?.hide();
}

// Rings are user-visible guidance, so they get an explicit switch. Hiding them only
// stops the drawing: the service keeps computing targets, and the newest one is kept
// in currentTargetOverlay so the switch can bring it straight back.
function ringsVisible() {
  return config.showRings !== false;
}

function setRingsVisible(visible) {
  config.showRings = visible === true;
  service?.saveConfig();
  if (config.showRings) {
    if (currentTargetOverlay) showTargetOverlay(currentTargetOverlay);
  } else {
    hideTargetOverlay();
  }
  send("state", { ringsVisible: config.showRings });
  return config.showRings;
}

// One overlay window per display, because a ring must be painted on the display
// that was captured rather than on the whole virtual desktop.
function overlayScreenFrames(frame) {
  if (frame?.screens?.length) return frame.screens;
  if (!frame?.displayBounds) return [];
  return [{
    displayId: frame.displayId, displayBounds: frame.displayBounds, sample: frame.sample,
    sampleWidth: frame.sampleWidth, occludedRects: frame.occludedRects,
  }];
}

function ensureOverlayWindow(displayBounds) {
  const key = JSON.stringify(displayBounds);
  const existing = overlayWindows.get(key);
  if (existing && !existing.isDestroyed()) return existing;
  const window = new BrowserWindow({
    ...displayBounds,
    show: false,
    frame: false,
    fullscreen: true,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    focusable: false,
    // skipTaskbar is a no-op for this window shape, so the fullscreen overlay
    // used to appear in the taskbar and Alt-Tab as a sibling of the coach panel
    // and hijack its taskbar group. "toolbar" is what really applies
    // WS_EX_TOOLWINDOW (verified with a Win32 ex-style probe).
    type: "toolbar",
    hasShadow: false,
    resizable: false,
    movable: false,
    webPreferences: {
      preload: path.join(root, "overlay-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.setIgnoreMouseEvents(true, { forward: true });
  // Allow PixPin and other user-initiated captures to include the guidance ring.
  window.setContentProtection(false);
  window.setAlwaysOnTop(true, "screen-saver");
  window.loadFile(path.join(root, "overlay.html"));
  overlayWindows.set(key, window);
  return window;
}

function showTargetOverlay({ targets, frame }) {
  const live = (Array.isArray(targets) ? targets : []).filter(Boolean);
  // Rings stay until the next suggestion replaces them: a screen change, a new
  // question, or an answer carrying no targets must not take them off screen.
  if (!live.length || !frame) return;
  currentTargetOverlay = { targets: live, frame };
  if (!ringsVisible()) {
    hideTargetOverlay();
    return;
  }
  hideTargetOverlay();
  const generation = overlayGeneration;
  const screens = overlayScreenFrames(frame);
  if (!screens.length) return;
  const fallback = screens[0];
  const groups = new Map();
  for (const item of live) {
    const screen = screens.find(candidate =>
      String(candidate.displayId) === String(item.displayId ?? fallback.displayId)) || fallback;
    const key = JSON.stringify(screen.displayBounds);
    if (!groups.has(key)) {
      groups.set(key, { displayBounds: screen.displayBounds, window: null, targets: [] });
    }
    groups.get(key).targets.push(item);
  }
  for (const key of [...overlayWindows.keys()]) {
    if (groups.has(key)) continue;
    overlayWindows.get(key)?.destroy();
    overlayWindows.delete(key);
  }
  for (const group of groups.values()) {
    group.window = ensureOverlayWindow(group.displayBounds);
    updateTargetOverlayWindow(group.window, group,
      () => generation === overlayGeneration && ringsVisible());
  }
  // Showing a fullscreen always-on-top overlay can leave the panel that explains
  // the rings minimized, which the user cannot undo by clicking the taskbar.
  // Paint it back without stealing focus from whatever they are doing.
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
    mainWindow.restore();
    // The restore just dropped WS_EX_TOPMOST, so put the panel back on top of the
    // fullscreen ring overlay before showing it -- otherwise the rings hide the very
    // answer that explains them.
    reassertCoachTopmost(mainWindow, panelPinned);
    mainWindow.showInactive();
  }
  if (acceptanceWindow && !acceptanceWindow.isDestroyed() && !process.argv.includes("--acceptance-sticky-overlay") && !process.argv.includes("--acceptance-all-screens") &&
    !process.argv.includes("--acceptance-follow")) {
    void saveAcceptanceOverlay(generation, [...groups.values()][0]).catch(() => {
      console.error("Synthetic overlay evidence capture failed");
    });
  }
}

async function saveAcceptanceOverlay(generation, group) {
  const window = group?.window;
  if (!window || window.isDestroyed()) return;
  await window.webContents.executeJavaScript("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
  if (generation !== overlayGeneration || window.isDestroyed() || acceptanceWindow?.isDestroyed()) return;
  const directory = path.join(root, "runtime", "acceptance");
  fs.mkdirSync(directory, { recursive: true });
  // Only the dedicated synthetic fixture and the transparent rings are saved.
  const fixtureImage = await acceptanceWindow.webContents.capturePage();
  const overlayImage = await window.webContents.capturePage();
  fs.writeFileSync(path.join(directory, "live-fixture.png"), fixtureImage.toPNG());
  fs.writeFileSync(path.join(directory, "live-overlay.png"), overlayImage.toPNG());
  fs.writeFileSync(path.join(directory, "live-overlay.json"),
    JSON.stringify({ targets: group.targets, displayBounds: group.displayBounds,
      contentBounds: window.getContentBounds(),
      fixtureSize: fixtureImage.getSize(), overlaySize: overlayImage.getSize() }, null, 2));
}

function createWindow() {
  const initialArea = [...screen.getAllDisplays()]
    .sort((a, b) => a.workArea.x - b.workArea.x)[0].workArea;
  mainWindow = new BrowserWindow({
    x: initialArea.x + 24,
    y: initialArea.y + 24,
    width: 440,
    height: 720,
    minWidth: 380,
    minHeight: 560,
    show: false,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: "#f4f6fb",
    title: "AI Screen Coach",
    webPreferences: {
      preload: path.join(root, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Same reason as the switches above: a renderer throttled because Chromium thinks
      // this window is occluded paints nothing, leaving an empty rectangle.
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  // The taskbar button is a toggle, not a "show" button: it restores a minimized
  // panel, but once the panel is active -- and every wake makes it active -- the very
  // next press minimizes it again. That is the "summon the coach, it flashes past and
  // ends up minimized" report. A wake is what the user asked for, so an OS-level
  // minimize (taskbar, Alt-Tab) is undone here; only the in-app minimize button, which
  // the user pressed on purpose, is honoured. The earlier "flurry of two minimizes"
  // heuristic reacted one press too late -- the flash had already happened -- and each
  // of its restores re-armed the toggle for the next press, so the panel ping-ponged.
  mainWindow.on("minimize", () => {
    const now = Date.now();
    if (now - lastMinimizeButtonAt < 300) return;
    // Safety valve only: a real user cannot land 20 undos in three seconds, so this
    // never fires for clicking. It exists purely to stop a runaway if the OS were to
    // re-apply the minimize after every restore.
    if (now - forcedRestoreWindowStart > 3000) {
      forcedRestoreWindowStart = now;
      forcedRestoreInWindow = 0;
    }
    forcedRestoreInWindow += 1;
    if (forcedRestoreInWindow > 20) {
      return;
    }
    // Do not restore synchronously from the minimize event. Windows can still
    // be completing the taskbar toggle; restoring in the same turn causes the
    // "flash, then minimize again" race. Wait for the shell state to settle.
    scheduleOsWake(`os-minimize #${forcedRestoreInWindow}`);
  });
  // Windows drops WS_EX_TOPMOST while restoring the window, so the panel the user just
  // clicked back from the taskbar comes up behind whatever they were working in -- the
  // "cannot summon the coach" report. Electron's alwaysOnTop flag is unaffected by that
  // drop, so neither restore()/show()/focus() nor the level-less setAlwaysOnTop(true)
  // puts it back; only an explicit level does. This fires for every OS-driven restore
  // (taskbar, Alt-Tab, an outside ShowWindow) and not for our own in-app wakes, which
  // re-assert in the same tick and would otherwise be redundant work.
  mainWindow.on("restore", () => {
    reassertCoachTopmost(mainWindow, panelPinned);
    scheduleOsWake("restore-settle", 180);
  });
  if (acceptanceWindow) mainWindow.setAlwaysOnTop(true, "screen-saver");
  mainWindow.webContents.on("did-fail-load", (_event, code, description) => {
    console.error("Coach renderer load failed", code, description);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("Coach renderer exited", details.reason);
    // The window outlives its renderer: the frame stays on screen with nothing painting
    // in it. A reload builds a fresh renderer but reuses the window's already-composited
    // surface -- measured on this machine, the screen keeps showing the last blank frame
    // even though the reloaded page renders fine (CDP screenshot showed a full panel
    // while the desktop showed white). A new BrowserWindow gets a new surface, so build
    // the replacement *before* dropping the old one and the app never has zero windows.
    // The cap stops a crash loop from spinning. It counts rebuilds inside a short
    // window rather than rebuilds in total, so a renderer that dies days later still
    // gets its panel back instead of inheriting an exhausted budget. Past the cap the
    // dead frame is left for the next wake to rebuild.
    const now = Date.now();
    if (now - lastRendererRebuildAt > 60000) rapidRendererRebuilds = 0;
    lastRendererRebuildAt = now;
    rapidRendererRebuilds += 1;
    if (rapidRendererRebuilds > 5) {
      return;
    }
    const dead = mainWindow;
    try {
      createWindow();
    } catch (error) {
      console.error("Coach window rebuild failed", error.message);
      return;
    }
    restoreCoachWindow(mainWindow, { alwaysOnTop: panelPinned });
    if (!dead.isDestroyed()) dead.destroy();
  });
  // This is a user-facing coach, not a DRM window. Capture exclusion makes
  // PixPin show the desktop underneath instead of the conversation.
  mainWindow.setContentProtection(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.loadFile(path.join(root, "index.html"));
  mainWindow.once("ready-to-show", () => {
    if (process.argv.includes("--start-hidden")) {
      console.log("Coach main window ready in background");
      return;
    }
    mainWindow.showInactive();
    console.log("Coach main window ready");
    // ready-to-show only proves that Chromium has a loaded document; with the
    // fullscreen overlay/always-on-top combination the first surface can still
    // be blank until the compositor submits a real frame. Run the same bounded
    // health check used by wake paths so a cold start never needs a second click
    // just to become visible.
    setTimeout(() => { void settleWake(0); }, 300);
  });
  mainWindow.on("closed", () => {
    for (const window of overlayWindows.values()) window?.close();
    overlayWindows.clear();
  });
}

function createTray() {
  tray = new Tray(path.join(root, "tray-icon.png"));
  tray.setToolTip("AI Screen Coach");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "唤出教练面板", click: () => wakeCoach("tray-menu") },
    { type: "separator" },
    { label: "退出", click: () => app.quit() },
  ]));
  // Not a toggle: every click brings the panel back, so a fast double click cannot
  // cancel itself out the way the taskbar button does.
  tray.on("click", () => wakeCoach("tray-click"));
}

function registerRestoreShortcut() {
  const registered = globalShortcut.register(restoreShortcut, () => wakeCoach("shortcut"));
  if (registered) {
    console.log(`Coach restore shortcut ready: ${restoreShortcut}`);
  } else {
    console.error(`Coach restore shortcut unavailable: ${restoreShortcut}`);
  }
}

async function captureCursorScreen({ preview = false, displayId, screenSelection = config.screenSelection } = {}) {
  const point = screen.getCursorScreenPoint();
  const allDisplays = screen.getAllDisplays();
  const primary = displayId != null
    ? allDisplays.find(item => String(item.id) === String(displayId))
    : acceptanceWindow && !acceptanceWindow.isDestroyed()
      ? screen.getDisplayMatching(acceptanceWindow.getBounds())
      : screen.getDisplayNearestPoint(point);
  if (!primary) throw new Error("本次截图的显示器已断开");
  // A targeted recheck/relocation remains pinned to its original display.
  // Ordinary requests include every connected display, primary/cursor first.
  const displays = displayId != null || screenSelection !== "all"
    ? [primary] : [primary, ...allDisplays.filter(item => item.id !== primary.id)];
  // Capturing directly at 96px uses a different Windows thumbnail filter than
  // shrinking the full screenshot, which can falsely look like local movement.
  const sourceWidth = preview ? 1440 : Math.max(...displays.map(display => Math.round(display.size.width * display.scaleFactor)));
  const sourceHeight = preview ? Math.max(...displays.map(display => Math.round(1440 * display.size.height / display.size.width)))
    : Math.max(...displays.map(display => Math.round(display.size.height * display.scaleFactor)));
  const capture = () => desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: sourceWidth, height: sourceHeight },
    fetchWindowIcons: false,
  });
  const coachBounds = mainWindow?.isVisible() && !mainWindow.isMinimized() ? mainWindow.getBounds() : null;
  // Only model images need an unobstructed desktop. Lightweight rechecks keep
  // windows visible and ignore their known footprint, preventing constant flash.
  // Every overlay window is excluded too, so the model never sees our own rings.
  const overlayTargets = [...overlayWindows.values()].filter(window => !window.isDestroyed());
  const sources = preview ? await capture() : await unobstructedCapture([mainWindow, ...overlayTargets], capture);
  const frames = displays.map(display => {
  const source = sources.find(
    (candidate) => candidate.display_id === String(display.id),
  );
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error(`无法捕获显示器：${display.label || display.id}；未发送缺屏截图`);
  }
  const pixelSize = source.thumbnail.getSize();
  const screenshot = source.thumbnail;
  const coachOverlapsDisplay = coachBounds && coachBounds.x < display.bounds.x + display.bounds.width &&
    coachBounds.x + coachBounds.width > display.bounds.x &&
    coachBounds.y < display.bounds.y + display.bounds.height && coachBounds.y + coachBounds.height > display.bounds.y;
  const occludedRects = coachOverlapsDisplay ? [{
    x: (coachBounds.x - display.bounds.x) / display.bounds.width * 1000,
    y: (coachBounds.y - display.bounds.y) / display.bounds.height * 1000,
    width: coachBounds.width / display.bounds.width * 1000,
    height: coachBounds.height / display.bounds.height * 1000,
  }] : [];
  const detailRect = !preview && display.id === primary.id && Math.max(pixelSize.width, pixelSize.height) > 1440
    ? cropAroundCursor(pixelSize, display.bounds, point) : null;
  const overviewScale = Math.min(1, 1440 / Math.max(pixelSize.width, pixelSize.height));
  const overview = screenshot.resize({
    width: Math.max(1, Math.round(pixelSize.width * overviewScale)),
    height: Math.max(1, Math.round(pixelSize.height * overviewScale)),
  });

  const sampleImage = overview.resize({
    width: 96,
    height: Math.round(96 * (display.size.height / display.size.width)),
  });
  const bitmap = sampleImage.toBitmap();
  const sample = new Array(bitmap.length / 4);
  for (let offset = 0, index = 0; offset < bitmap.length; offset += 4, index += 1) {
    sample[index] = Math.round(
      (bitmap[offset] + bitmap[offset + 1] + bitmap[offset + 2]) / 3,
    );
  }

  return {
    id: `${display.id}-${Date.now()}`,
    timestamp: new Date().toISOString(),
    appName: "",
    windowName: display.label || `Display ${display.id}`,
    text: "",
    displayName: display.label || `Display ${display.id}`,
    displayId: display.id,
    displayBounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
    },
    sample,
    sampleWidth: sampleImage.getSize().width,
    pixelSize,
    scaleFactor: display.scaleFactor,
    detailRect,
    occludedRects,
    // Actual encoded picture sizes, so the prompt never implies an image equals
    // the source screen (the overview is downscaled, the detail image is a crop).
    overviewSize: preview ? null : overview.getSize(),
    detailSize: detailRect ? { width: detailRect.width, height: detailRect.height } : null,
    detailImageUrl: detailRect
      ? `data:image/png;base64,${screenshot.crop(detailRect).toPNG().toString("base64")}` : null,
    imageUrl: preview
      ? null
      : `data:image/jpeg;base64,${overview.toJPEG(88).toString("base64")}`,
  };
  });
  return {
    ...frames[0],
    screens: frames,
    sceneSample: [...frames].sort((a, b) => String(a.displayId).localeCompare(String(b.displayId)))
      .flatMap(frame => frame.sample),
    displayName: frames.length > 1 ? `全部 ${frames.length} 块屏幕 · 当前 ${frames[0].displayName}` : frames[0].displayName,
  };
}

function pointInsideWindow(window, point) {
  if (!window || window.isDestroyed() || !window.isVisible() || window.isMinimized()) return false;
  const bounds = window.getBounds();
  return point.x >= bounds.x && point.x < bounds.x + bounds.width &&
    point.y >= bounds.y && point.y < bounds.y + bounds.height;
}

function loadInputHook() {
  if (inputHook) return inputHook;
  try {
    const { uIOhook } = require("uiohook-napi");
    // Read-only: only the time and the pointer position of a left press are used;
    // key codes are never read, stored or logged -- a key press only means "typing".
    uIOhook.on("mousedown", event => {
      if (event.button !== 1 || !followController) return;
      void followController.handleClick({ ...screen.getCursorScreenPoint(), at: Date.now(), source: "hook" });
    });
    uIOhook.on("keyup", () => followController?.handleTyping(Date.now()));
    inputHook = uIOhook;
  } catch (error) {
    console.error("Follow click hook unavailable, using cursor + screen change", error.message);
    inputHook = null;
  }
  return inputHook;
}

function startFollowSensing() {
  const synthetic = process.argv.includes("--acceptance-follow");
  let live = false;
  if (!synthetic) {
    const hook = loadInputHook();
    if (hook) {
      try {
        if (!inputHookRunning) hook.start();
        inputHookRunning = true;
        live = true;
      } catch (error) {
        console.error("Follow click hook failed to start", error.message);
      }
    }
  }
  followController.start({ clickSourceLive: live || synthetic });
}

function stopFollowSensing() {
  if (inputHook && inputHookRunning) {
    try {
      inputHook.stop();
    } catch (error) {
      console.error("Follow click hook failed to stop", error.message);
    }
  }
  inputHookRunning = false;
  followController?.stop();
  closeFollowSampler();
}

// Follow mode checks the screen many times per step. A desktopCapturer snapshot
// costs ~0.9 s on this machine whatever the size (it grabs every display), so
// follow keeps one hidden, low-rate stream of the guided display instead and
// samples it in milliseconds. Falls back to the snapshot path if the stream fails.
let followSampler = null;
let followSamplerFailedAt = 0;
const followSourceIds = new Map();

async function followSourceId(displayId) {
  if (followSourceIds.has(String(displayId))) return followSourceIds.get(String(displayId));
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: false });
  for (const source of sources) followSourceIds.set(String(source.display_id), source.id);
  return followSourceIds.get(String(displayId));
}

let followSamplerReady = null;

function ensureFollowSampler() {
  if (followSamplerReady && followSampler && !followSampler.isDestroyed()) return followSamplerReady;
  const window = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false, width: 64, height: 64,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  followSampler = window;
  // Single flight: every caller waits for the same page load.
  followSamplerReady = window.loadFile(path.join(root, "follow-sampler.html")).then(() => window);
  return followSamplerReady;
}

function closeFollowSampler() {
  const window = followSampler;
  followSampler = null;
  followSamplerReady = null;
  if (window && !window.isDestroyed()) window.destroy();
}

async function followPreview(displayId) {
  const allDisplays = screen.getAllDisplays();
  const display = displayId != null
    ? allDisplays.find(item => String(item.id) === String(displayId))
    : acceptanceWindow && !acceptanceWindow.isDestroyed()
      ? screen.getDisplayMatching(acceptanceWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (!display) throw new Error("本次截图的显示器已断开");
  const snapshot = () => captureCursorScreen({ preview: true, displayId: display.id, screenSelection: "cursor" });
  if (Date.now() - followSamplerFailedAt < 30000) return snapshot();
  try {
    const sourceId = await followSourceId(display.id);
    if (!sourceId) throw new Error("找不到这块屏幕的画面源");
    const sampler = await ensureFollowSampler();
    const width = 96;
    const height = Math.round(96 * (display.size.height / display.size.width));
    const shot = await sampler.webContents.executeJavaScript(
      `sampleScreen(${JSON.stringify(sourceId)}, ${width}, ${height})`);
    if (shot.paused) throw new Error("屏幕流已暂停");
    const sample = shot.sample;
    const coachBounds = mainWindow?.isVisible() && !mainWindow.isMinimized() ? mainWindow.getBounds() : null;
    const bounds = display.bounds;
    const overlaps = coachBounds && coachBounds.x < bounds.x + bounds.width && coachBounds.x + coachBounds.width > bounds.x &&
      coachBounds.y < bounds.y + bounds.height && coachBounds.y + coachBounds.height > bounds.y;
    const frame = {
      id: `${display.id}-${Date.now()}`,
      timestamp: new Date().toISOString(),
      displayId: display.id,
      displayName: display.label || `Display ${display.id}`,
      displayBounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      sample,
      sampleWidth: width,
      scaleFactor: display.scaleFactor,
      sampler: "stream",
      mediaTime: shot.mediaTime,
      occludedRects: overlaps ? [{
        x: (coachBounds.x - bounds.x) / bounds.width * 1000,
        y: (coachBounds.y - bounds.y) / bounds.height * 1000,
        width: coachBounds.width / bounds.width * 1000,
        height: coachBounds.height / bounds.height * 1000,
      }] : [],
    };
    return { ...frame, screens: [frame] };
  } catch (error) {
    console.error("Follow screen stream unavailable, using snapshots", error.message);
    followSamplerFailedAt = Date.now();
    followSourceIds.clear();
    closeFollowSampler();
    return snapshot();
  }
}

function createFollowController() {
  followController = new FollowController({
    analyze: request => service.runRequest({ source: "follow", ...request }),
    capturePreview: displayId => followPreview(displayId ?? undefined),
    showTargets: (targets, result) => send("target", { ...result.overlay, targets }),
    clearTargets: () => send("target", { target: null, clear: true }),
    emit: snapshot => send("state", { follow: snapshot }),
    note: text => send("follow-note", { text }),
    cursorPoint: () => screen.getCursorScreenPoint(),
    isOwnWindowPoint: point => pointInsideWindow(mainWindow, point),
  });
  service.follow = followController;
  service.followHost = { start: startFollowSensing, stop: stopFollowSensing };
}

function registerIpc() {
  ipcMain.handle("coach:get-state", async () => ({
    ...service.getState(),
    ...(await service.health()),
    ringsVisible: ringsVisible(),
  }));
  ipcMain.handle("coach:get-conversation", () => service.getConversation());
  ipcMain.handle("coach:new-session", () => service.newSession());
  ipcMain.handle("coach:load-session", (_event, sessionId) =>
    service.loadSession(sessionId),
  );
  ipcMain.handle("coach:ask", (_event, text) => service.ask(text));
  ipcMain.handle("coach:voice-start", () => service.startVoice());
  ipcMain.on("coach:voice-chunk", (_event, audio) => {
    try {
      service.pushVoiceChunk(audio);
    } catch (error) {
      send("status", { type: "error", message: error.message });
    }
  });
  ipcMain.handle("coach:voice-finish", () => service.finishVoice());
  ipcMain.handle("coach:analyze", () => service.analyzeCurrentScreen("manual"));
  ipcMain.handle("coach:cancel", () => service.cancelRequest());
  ipcMain.handle("coach:set-mode", (_event, mode) => service.setMode(mode));
  ipcMain.handle("coach:set-model", (_event, model) => service.setModel(model));
  ipcMain.handle("coach:set-effort", (_event, effort) => service.setEffort(effort));
  ipcMain.handle("coach:set-screen-selection", (_event, selection) => service.setScreenSelection(selection));
  ipcMain.handle("coach:set-analysis-mode", (_event, mode) => service.setAnalysisMode(mode));
  ipcMain.handle("coach:set-tts-rate", (_event, value) =>
    service.setTtsSpeechRate(value),
  );
  ipcMain.handle("coach:set-goal", (_event, goal) => service.setGoal(goal));
  ipcMain.handle("coach:set-rings", (_event, visible) => setRingsVisible(visible));
  ipcMain.handle("coach:get-upstream-models", (_event, provider) => service.getUpstreamModels(provider));
  ipcMain.handle("coach:refresh-research", (_event, query) => service.refreshResearch(query));
  ipcMain.handle("coach:add-model", (_event, modelData) => service.addModel(modelData));
  ipcMain.handle("coach:delete-model", (_event, modelId) => service.deleteModel(modelId));
  ipcMain.handle("window:set-top", (_event, enabled) => {
    panelPinned = Boolean(enabled);
    reassertCoachTopmost(mainWindow, panelPinned);
    return panelPinned;
  });
  ipcMain.on("window:minimize", (_event, where) => {
    lastMinimizeButtonAt = Date.now();
    mainWindow.minimize();
  });
  ipcMain.on("window:close", () => app.quit());
  // Backward-compatible no-op. Toggling WS_EX_NOACTIVATE while the user clicks
  // caused focus loss and made the coach difficult to restore from the taskbar.
  ipcMain.on("window:release-focus", () => {});
}

app.whenReady().then(async () => {
  // The lock check above runs before ready; without this, the instance that lost the
  // lock still creates the window, the tray and the shortcut, then dies -- see the note
  // at requestSingleInstanceLock.
  if (!gotLock) return app.exit(0);
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => callback(permission === "media"),
  );
  if (process.argv.includes("--acceptance-screen")) {
    console.log("Opening synthetic acceptance screen");
    // The replay fixture has to sit on the display the evidence was recorded on,
    // otherwise getDisplayMatching() lands on whatever display the cursor happens to
    // be over and the geometry gate below rejects a run that is actually valid. Pick
    // the recorded display when replaying; fall back to the cursor's display.
    let display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const pinned = process.argv.find(arg => arg.startsWith("--acceptance-display="))?.slice(21);
    if (pinned) {
      // Comparable runs (same layout every time) and no fixture popping up on the screen in use.
      display = screen.getAllDisplays().find(item => String(item.id) === pinned) || display;
    }
    if (process.argv.includes("--acceptance-overlay-replay")) {
      try {
        const recorded = JSON.parse(fs.readFileSync(
          path.join(root, "runtime", "acceptance", "live-overlay.json"), "utf8")).displayBounds;
        const match = screen.getAllDisplays().find(item =>
          JSON.stringify(item.bounds) === JSON.stringify(recorded));
        if (match) display = match;
      } catch {}
    }
    // --record-demo: the fixture takes the left of the display and the coach sits on the
    // right, so one 16:9 crop shows both (see test/record-demo.mjs).
    const demoLayout = process.argv.includes("--record-demo")
      ? { x: display.workArea.x, y: display.workArea.y, width: DEMO_FIXTURE_WIDTH, height: display.workArea.height }
      : null;
    acceptanceWindow = new BrowserWindow({
      ...(demoLayout || display.bounds), frame: false, fullscreen: !demoLayout, title: "Coach Acceptance - Synthetic Data",
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await acceptanceWindow.loadFile(path.join(root, "test",
      process.argv.includes("--acceptance-follow") ? "fixtures/cloud-dns.html" : "acceptance-screen.html"));
    // Follow acceptance clicks the fixture; on Windows a clicked topmost window rises above
    // the topmost ring overlay, so that fixture stays an ordinary window like a real browser.
    if (!process.argv.includes("--acceptance-follow")) acceptanceWindow.setAlwaysOnTop(true, "screen-saver");
    // Follow runs take minutes; do not take keyboard focus from whatever the user is doing.
    if (process.argv.includes("--acceptance-follow")) acceptanceWindow.showInactive();
    else acceptanceWindow.show();
    if (process.argv.includes("--acceptance-all-screens")) {
      for (const other of screen.getAllDisplays().filter(item => item.id !== display.id)) {
        const fixture = new BrowserWindow({ ...other.bounds, frame: false, fullscreen: true,
          title: "Coach Acceptance - Synthetic Data",
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
        await fixture.loadFile(path.join(root, "test", "acceptance-screen.html"));
        fixture.setAlwaysOnTop(true, "screen-saver");
        fixture.show();
        acceptanceExtraWindows.push(fixture);
      }
    }
    console.log("Synthetic acceptance screen ready");
  }
  if (process.argv.includes("--record-demo")) {
    // In memory only: saveConfig is disabled below, so coach.config.json is untouched.
    config.uiLanguage = "en";
    config.goal = "Add a DNS A record for example.test (www -> 203.0.113.10)";
    // --demo-model=<id>: follow with another configured model for this recording only.
    const demoModel = process.argv.find(arg => arg.startsWith("--demo-model="))?.slice("--demo-model=".length);
    if (demoModel) {
      if (!config.models?.some(model => model.id === demoModel)) throw new Error(`--demo-model: unknown model ${demoModel}`);
      config.followModel = demoModel;
    }
    // The panel shows the model actually called; no spoken answers in the video.
    config.model = config.followModel;
    config.effort = config.followEffort || config.effort;
    config.muteVoice = true;
  }
  createWindow();
  if (process.argv.includes("--record-demo") && acceptanceWindow) {
    const area = screen.getDisplayMatching(acceptanceWindow.getBounds()).workArea;
    mainWindow.setBounds({ x: area.x + DEMO_FIXTURE_WIDTH + 16, y: area.y + 16,
      width: DEMO_CROP_WIDTH - DEMO_FIXTURE_WIDTH - 24, height: area.height - 32 });
  }
  createTray();
  registerRestoreShortcut();
  service = new AIScreenCoachService({
    root,
    config,
    emit: send,
    captureScreen: captureCursorScreen,
  });
  if (process.argv.includes("--record-demo")) {
    // A fresh, empty session for the video: the user's own sessions never appear.
    const demoHistory = path.join(root, "runtime", "acceptance", "demo-history.json");
    fs.mkdirSync(path.dirname(demoHistory), { recursive: true });
    fs.rmSync(demoHistory, { force: true });
    service.historyPath = demoHistory;
    service.sessionStore = service.loadSessionStore();
    service.currentSessionId = service.sessionStore.currentSessionId;
    service.history = service.currentSession().messages;
    service.metricsPath = path.join(root, "runtime", "acceptance", "demo-metrics.jsonl");
    service.saveConfig = () => {};
  }
  createFollowController();
  registerIpc();
  await service.initialize();
  if (acceptanceWindow && process.argv.includes("--record-demo")) {
    const { recordDemo } = await import("./test/record-demo.mjs");
    try {
      await recordDemo({ service, controller: followController, fixture: acceptanceWindow, main: mainWindow, root,
        crop: { x: 0, y: 0, w: DEMO_CROP_WIDTH, h: screen.getDisplayMatching(acceptanceWindow.getBounds()).workArea.height } });
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
    app.exit(process.exitCode || 0);
    return;
  }
  if (acceptanceWindow && process.argv.includes("--acceptance-follow")) {
    const { verifyFollow } = await import("./test/follow-acceptance.mjs");
    try {
      await verifyFollow({ service, controller: followController, fixture: acceptanceWindow,
        main: mainWindow, root, live: process.argv.includes("--acceptance-live-model"),
        runs: Number(process.argv.find(arg => arg.startsWith("--runs="))?.slice(7) || 1) });
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
    app.exit(process.exitCode || 0);
    return;
  }
  if (acceptanceWindow && process.argv.includes("--acceptance-all-screens")) {
    const { verifyMultiScreen } = await import("./test/multiscreen-acceptance.mjs");
    await verifyMultiScreen({ capture: captureCursorScreen, main: mainWindow,
      fixtures: [acceptanceWindow, ...acceptanceExtraWindows], config,
      live: process.argv.includes("--acceptance-live-model") });
    app.quit();
    return;
  }
  if (acceptanceWindow && process.argv.includes("--acceptance-sticky-overlay")) {
    const { verifyStickyOverlay } = await import("./test/sticky-overlay-acceptance.mjs");
    await verifyStickyOverlay({
      capture: captureCursorScreen, show: showTargetOverlay, clear: hideTargetOverlay,
      isVisible: overlayIsVisible, fixture: acceptanceWindow,
    });
    app.quit();
    return;
  }
  if (acceptanceWindow && process.argv.includes("--acceptance-overlay-replay")) {
    const evidence = JSON.parse(fs.readFileSync(path.join(root, "runtime", "acceptance", "live-overlay.json"), "utf8"));
    const display = screen.getDisplayMatching(acceptanceWindow.getBounds());
    if (JSON.stringify(display.bounds) !== JSON.stringify(evidence.displayBounds)) {
      throw new Error("Synthetic replay requires the same display geometry");
    }
    const replayed = [evidence.targets?.[0] || evidence.target].filter(Boolean)
      .map(item => normalizeTarget(item, { displayBounds: display.bounds }));
    showTargetOverlay({
      targets: replayed.filter(Boolean),
      frame: { displayId: display.id, displayBounds: display.bounds,
        screens: [{ displayId: display.id, displayBounds: display.bounds }] },
    });
  }
}).catch(error => {
  console.error("Coach initialization failed", error.message);
  if (process.argv.includes("--acceptance-sticky-overlay") || process.argv.includes("--acceptance-all-screens") ||
    process.argv.includes("--acceptance-follow")) return app.exit(1);
  app.quit();
});

app.on("before-quit", () => {
  globalShortcut.unregisterAll();
  stopFollowSensing();
  hideTargetOverlay();
  service?.dispose();
  acceptanceWindow?.destroy();
  for (const fixture of acceptanceExtraWindows) fixture.destroy();
});
app.on("window-all-closed", () => app.quit());
