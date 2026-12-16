(async () => {
  const electron = process.getBuiltinModule("module")
    .createRequire(process.cwd() + "/main.mjs")("electron");
  const windows = electron.BrowserWindow.getAllWindows();
  const main = windows.find(window => window.getTitle() === "AI Screen Coach");
  if (!main) throw new Error("Coach panel not found");
  const ui = await main.webContents.executeJavaScript(`(async () => {
    const state = await window.aiScreenCoach.getState();
    return { busy: state.busy, listening: state.listening,
      model: state.model, effort: state.effort, ringsVisible: state.ringsVisible,
      screenSelection: state.screenSelection, sessionId: state.currentSessionId,
      draftLength: document.querySelector('#message-input').value.length };
  })()`);
  return { pid: process.pid, windows: windows.length, bounds: main.getNormalBounds(),
    minimized: main.isMinimized(), visible: main.isVisible(), ui };
})()
