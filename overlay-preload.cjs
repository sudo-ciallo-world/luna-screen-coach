const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("targetOverlay", {
  onTarget: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on("target-overlay:update", wrapped);
    return () => ipcRenderer.removeListener("target-overlay:update", wrapped);
  },
});
