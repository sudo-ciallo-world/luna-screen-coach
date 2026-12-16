(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const handoff = JSON.parse(fs.readFileSync(process.cwd() + "/runtime/latency-handoff.json", "utf8"));
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  if (!main || process.pid === handoff.previousPid) throw new Error("New coach process required");
  main.setBounds(handoff.bounds);
  await new Promise(resolve => setTimeout(resolve, 250));
  main.setBounds(handoff.bounds);
  const state = await main.webContents.executeJavaScript(`(async () => {
    await window.aiScreenCoach.setAlwaysOnTop(${handoff.pinned});
    const s = await window.aiScreenCoach.getState();
    return { sessionId:s.currentSessionId, model:s.model, effort:s.effort,
      screenSelection:s.screenSelection, ringsVisible:s.ringsVisible, analysisMode:s.analysisMode,
      taskControl:document.querySelector('#analysis-mode-select').value,
      scopeControl:document.querySelector('#screen-selection-select').value,
      ringLabel:document.querySelector('#rings-label').textContent };
  })()`);
  for (const key of ["sessionId","model","effort","screenSelection","ringsVisible","analysisMode"]) {
    if (state[key] !== handoff.state[key]) throw new Error("Coach state changed: " + key);
  }
  if (handoff.minimized) await main.webContents.executeJavaScript("window.aiScreenCoach.minimize({})");
  else if (handoff.visible) main.showInactive();
  const image = await main.webContents.capturePage(undefined, { stayHidden:true });
  fs.writeFileSync(process.cwd() + "/runtime/acceptance/latency-loaded.png", image.toPNG());
  const result = { result:"PASS", pid:process.pid, previousPid:handoff.previousPid,
    bounds:main.getNormalBounds(), minimized:main.isMinimized(), visible:main.isVisible(),
    focused:main.isFocused(), state };
  fs.writeFileSync(process.cwd() + "/runtime/latency-loaded-20261017.json", JSON.stringify(result, null, 2));
  setTimeout(() => require("node:inspector").close(), 150);
  return result;
})()
