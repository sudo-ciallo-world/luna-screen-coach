(async () => {
  const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/main.mjs");
  const { BrowserWindow, screen } = require("electron");
  const main = BrowserWindow.getAllWindows().find(window => window.getTitle() === "AI Screen Coach");
  const result = { bounds: main.getBounds(), normal: main.getNormalBounds(),
    content: main.getContentBounds(), minimum: main.getMinimumSize(),
    displays: screen.getAllDisplays().map(({ id, bounds, scaleFactor }) => ({ id, bounds, scaleFactor })),
    renderer: await main.webContents.executeJavaScript("({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})") };
  setTimeout(() => require("node:inspector").close(), 150);
  return result;
})()
