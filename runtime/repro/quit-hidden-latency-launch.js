(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { app, BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const handoff = JSON.parse(fs.readFileSync(process.cwd() + "/runtime/latency-handoff.json", "utf8"));
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  if (!main || main.isVisible() || process.pid === handoff.previousPid) throw new Error("Hidden replacement required");
  const idle = await main.webContents.executeJavaScript(`(async () => {
    const s=await window.aiScreenCoach.getState();
    return !s.busy && !s.listening && !document.querySelector('#message-input').value.length;
  })()`);
  if (!idle) throw new Error("Coach is in use");
  setTimeout(() => app.quit(), 100);
  return { hiddenReplacementClosed: true, pid: process.pid, handoffPreserved: true };
})()
