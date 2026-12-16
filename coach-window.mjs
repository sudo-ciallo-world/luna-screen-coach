// Windows drops WS_EX_TOPMOST when the shell restores a minimized window (taskbar
// button, Alt-Tab, ShowWindow), and Electron's cached alwaysOnTop flag does not
// follow, so both the plain setAlwaysOnTop(true) and the restore/show/focus calls
// are no-ops: the panel comes back *behind* whatever the user is working in. That
// is the "panel cannot be summoned" report -- process alive, window visible on
// correct coordinates, nothing on screen. Only an explicit level re-applies the
// style; the level-less form leaves (and can even clear) the live bit. Measured on
// this box: restore -> ex 0x108->0x100, setAlwaysOnTop(true) -> still 0x100,
// setAlwaysOnTop(true, "normal"|"pop-up-menu"|"screen-saver") -> 0x108.
export const COACH_TOP_LEVEL = "normal";

export function reassertCoachTopmost(window, enabled = true) {
  if (!window || window.isDestroyed()) return false;
  if (!enabled) {
    window.setAlwaysOnTop(false);
    return false;
  }
  window.setAlwaysOnTop(true, COACH_TOP_LEVEL);
  return true;
}

export function restoreCoachWindow(window, { alwaysOnTop = true, activate = true } = {}) {
  if (!window || window.isDestroyed()) return;
  if (!activate) {
    // Automatic recovery must also keep restore() from activating the HWND.
    window.setFocusable(false);
    try {
      window.restore();
      reassertCoachTopmost(window, alwaysOnTop);
      window.showInactive();
    } finally {
      window.setFocusable(true);
    }
    return;
  }
  window.setFocusable(true);
  // Restore unconditionally: if Windows minimized the window without Electron's
  // tracked state following, the isMinimized() guard silently skipped the
  // restore and the shortcut appeared to do nothing.
  window.restore();
  window.show();
  // Re-assert after the restore, not before: the shell drops the style as part of
  // restoring the window, so anything applied while it is minimized is discarded.
  reassertCoachTopmost(window, alwaysOnTop);
  window.moveTop();
  window.focus();
}

export function updateTargetOverlayWindow(window, group, canShow) {
  if (!window || window.isDestroyed()) return;
  const apply = () => {
    // Loading can finish after the user hides the rings or a newer answer
    // replaces them. Never let a delayed callback resurrect stale guidance.
    if (window.isDestroyed() || !canShow()) return;
    const contentBounds = window.getContentBounds();
    window.webContents.send("target-overlay:update", {
      targets: group.targets,
      viewport: {
        width: group.displayBounds.width, height: group.displayBounds.height,
        x: group.displayBounds.x - contentBounds.x, y: group.displayBounds.y - contentBounds.y,
      },
    });
    window.showInactive();
  };
  if (window.webContents.isLoading()) window.webContents.once("did-finish-load", apply);
  else apply();
}

// Serialize captures so overlapping health/model requests cannot restore a
// window while another capture is still excluding it. Opacity preserves focus,
// visibility, taskbar state and the user's draft (unlike hide/minimize).
export function createUnobstructedCapture() {
  let pending = Promise.resolve();
  return (windows, capture) => {
    const task = pending.then(async () => {
      const saved = windows.filter(window => window && !window.isDestroyed() && window.isVisible())
        .map(window => ({ window, opacity: window.getOpacity() }));
      let timer;
      try {
        for (const { window } of saved) window.setOpacity(0);
        if (saved.length) await new Promise(resolve => setTimeout(resolve, 60));
        return await Promise.race([
          capture(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("抓屏超时，已恢复教练窗口")), 4000); }),
        ]);
      } finally {
        clearTimeout(timer);
        for (const { window, opacity } of saved) {
          if (!window.isDestroyed()) window.setOpacity(opacity);
        }
      }
    });
    pending = task.catch(() => {});
    return task;
  };
}
