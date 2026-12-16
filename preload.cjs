const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aiScreenCoach", {
  getState: () => ipcRenderer.invoke("coach:get-state"),
  getConversation: () => ipcRenderer.invoke("coach:get-conversation"),
  newSession: () => ipcRenderer.invoke("coach:new-session"),
  loadSession: (sessionId) => ipcRenderer.invoke("coach:load-session", sessionId),
  ask: (text) => ipcRenderer.invoke("coach:ask", text),
  startVoice: () => ipcRenderer.invoke("coach:voice-start"),
  pushVoiceChunk: (audio) => ipcRenderer.send("coach:voice-chunk", audio),
  finishVoice: () => ipcRenderer.invoke("coach:voice-finish"),
  analyze: () => ipcRenderer.invoke("coach:analyze"),
  cancel: () => ipcRenderer.invoke("coach:cancel"),
  setMode: (mode) => ipcRenderer.invoke("coach:set-mode", mode),
  setModel: (model) => ipcRenderer.invoke("coach:set-model", model),
  setEffort: (effort) => ipcRenderer.invoke("coach:set-effort", effort),
  setScreenSelection: (selection) => ipcRenderer.invoke("coach:set-screen-selection", selection),
  setAnalysisMode: (mode) => ipcRenderer.invoke("coach:set-analysis-mode", mode),
  setTtsSpeechRate: (value) => ipcRenderer.invoke("coach:set-tts-rate", value),
  setGoal: (goal) => ipcRenderer.invoke("coach:set-goal", goal),
  getUpstreamModels: (provider) => ipcRenderer.invoke("coach:get-upstream-models", provider),
  refreshResearch: (query) => ipcRenderer.invoke("coach:refresh-research", query),
  addModel: (modelData) => ipcRenderer.invoke("coach:add-model", modelData),
  deleteModel: (modelId) => ipcRenderer.invoke("coach:delete-model", modelId),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke("window:set-top", enabled),
  setRings: (visible) => ipcRenderer.invoke("coach:set-rings", visible),
  minimize: (where) => ipcRenderer.send("window:minimize", where),
  close: () => ipcRenderer.send("window:close"),
  releaseFocus: () => ipcRenderer.send("window:release-focus"),
  onEvent: (listener) => {
    const wrapped = (_event, message) => listener(message);
    ipcRenderer.on("coach:event", wrapped);
    return () => ipcRenderer.removeListener("coach:event", wrapped);
  },
});
