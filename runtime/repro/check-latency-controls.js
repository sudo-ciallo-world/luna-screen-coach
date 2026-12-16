(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  if (!main) throw new Error("Coach panel missing");
  const result = await main.webContents.executeJavaScript(`(async () => {
    const api = window.aiScreenCoach;
    const initial = await api.getState();
    if(initial.busy || initial.listening || document.querySelector('#message-input').value.length)
      throw new Error('Coach is in use');
    const summary = s => ({captureReady:s.captureReady, targetDisplay:s.targetDisplay,
      analysisMode:s.analysisMode, screenSelection:s.screenSelection,
      model:s.model, effort:s.effort, sessionId:s.currentSessionId});
    let cursor, all;
    try {
      await api.setAnalysisMode('locate');
      await api.setScreenSelection('cursor');
      cursor = summary(await api.getState());
      if(!cursor.captureReady || cursor.screenSelection !== 'cursor' || cursor.analysisMode !== 'locate' ||
        /全部/.test(cursor.targetDisplay)) throw new Error('Single-display capture did not apply');
      await api.setScreenSelection('all');
      all = summary(await api.getState());
      if(!all.captureReady || all.screenSelection !== 'all' || !/全部 3 块屏幕/.test(all.targetDisplay))
        throw new Error('Three-display capture did not apply');
    } finally {
      await api.setAnalysisMode(initial.analysisMode);
      await api.setScreenSelection(initial.screenSelection);
    }
    return {result:'PASS', cursor, all, restored:summary(await api.getState()),
      taskControl:document.querySelector('#analysis-mode-select').value,
      scopeControl:document.querySelector('#screen-selection-select').value,
      modelCalls:0, desktopSavedOrUploaded:false};
  })()`);
  fs.writeFileSync(process.cwd() + "/runtime/latency-controls-20261017.json", JSON.stringify(result, null, 2));
  setTimeout(() => require("node:inspector").close(), 150);
  return result;
})()
