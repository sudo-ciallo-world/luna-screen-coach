const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("dbg", { step: (op) => ipcRenderer.invoke("step", op) });
