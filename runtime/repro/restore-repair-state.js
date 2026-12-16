(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const handoff = JSON.parse(fs.readFileSync(process.cwd() + "/runtime/repair-handoff.json", "utf8"));
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  if (!main) throw new Error("Coach panel not found");
  // The new panel has stayed hidden. Restore only this app's saved geometry.
  main.setBounds(handoff.bounds);
  // Moving between monitors with different scaling can schedule a DPI resize.
  // Apply the saved logical size once the destination monitor has taken effect.
  await new Promise(resolve => setTimeout(resolve, 200));
  main.setBounds(handoff.bounds);
  await new Promise(resolve => setTimeout(resolve, 200));
  const state = await main.webContents.executeJavaScript(`(async () => {
    await window.aiScreenCoach.setAlwaysOnTop(${handoff.pinned});
    const s=await window.aiScreenCoach.getState();
    return {model:s.model,effort:s.effort,ringsVisible:s.ringsVisible,
      screenSelection:s.screenSelection,sessionId:s.currentSessionId,
      ringLabel:document.querySelector('#rings-label').textContent};
  })()`);
  if (state.sessionId !== handoff.sessionId) throw new Error("Session identity changed");
  if (handoff.minimized) {
    await main.webContents.executeJavaScript("window.aiScreenCoach.minimize({})");
  } else if (handoff.visible) {
    main.showInactive();
  }
  const result = { result: "PASS", pid: process.pid, previousPid: handoff.previousPid,
    bounds: main.getNormalBounds(), minimized: main.isMinimized(), visible: main.isVisible(), focused: main.isFocused(), state };
  fs.writeFileSync(process.cwd() + "/runtime/repair-loaded-20261017.json", JSON.stringify(result, null, 2));
  // The temporary debugger is no longer needed after this readback.
  setTimeout(() => require("node:inspector").close(), 150);
  return result;
})()
