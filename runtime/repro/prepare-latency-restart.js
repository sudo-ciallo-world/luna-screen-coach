(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { app, BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  if (!main) throw new Error("Coach panel not found");
  const state = await main.webContents.executeJavaScript(`(async () => {
    const s = await window.aiScreenCoach.getState();
    return { busy:s.busy, listening:s.listening, sessionId:s.currentSessionId,
      model:s.model, effort:s.effort, screenSelection:s.screenSelection,
      ringsVisible:s.ringsVisible, analysisMode:s.analysisMode || "full",
      draftLength:document.querySelector('#message-input').value.length };
  })()`);
  if (state.busy || state.listening || state.draftLength) throw new Error("Coach is in use; preserve it");
  const handoff = { previousPid:process.pid, state, bounds:main.getNormalBounds(),
    minimized:main.isMinimized(), visible:main.isVisible(), pinned:main.isAlwaysOnTop(),
    createdAt:new Date().toISOString() };
  fs.writeFileSync(process.cwd() + "/runtime/latency-handoff.json", JSON.stringify(handoff, null, 2));
  setTimeout(() => app.quit(), 200);
  return { prepared:true, previousPid:process.pid, state };
})()
