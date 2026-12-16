(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { BrowserWindow } = require("electron");
  const fs = require("node:fs");
  const handoff = JSON.parse(fs.readFileSync(process.cwd() + "/runtime/repair-handoff.json", "utf8"));
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Windows ignores SetBounds on this minimized HWND. Restore it fully transparent
  // and nonfocusable, set its normal rectangle, then return it to the minimized state.
  main.setOpacity(0);
  main.setFocusable(false);
  try {
    main.restore();
    main.showInactive();
    await wait(250);
    main.setBounds(handoff.bounds);
    await wait(250);
    const normal = main.getBounds();
    if (Math.abs(normal.width - handoff.bounds.width) > 2 ||
        Math.abs(normal.height - handoff.bounds.height) > 2) throw new Error("Window size was not restored");
    if (handoff.minimized) {
      await main.webContents.executeJavaScript("window.aiScreenCoach.minimize({})");
      await wait(200);
    }
    const result = { normal, minimized: main.isMinimized(), focused: main.isFocused() };
    const outputPath = process.cwd() + "/runtime/repair-loaded-20261017.json";
    const loaded = JSON.parse(fs.readFileSync(outputPath, "utf8"));
    loaded.bounds = normal;
    loaded.minimized = result.minimized;
    loaded.focused = result.focused;
    fs.writeFileSync(outputPath, JSON.stringify(loaded, null, 2));
    return result;
  } finally {
    main.setOpacity(1);
    main.setFocusable(true);
    setTimeout(() => require("node:inspector").close(), 150);
  }
})()
