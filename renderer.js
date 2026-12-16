const api = window.aiScreenCoach;

const elements = {
  conversation: document.querySelector("#conversation"),
  messageInput: document.querySelector("#message-input"),
  sendButton: document.querySelector("#send-button"),
  analyzeButton: document.querySelector("#analyze-button"),
  micButton: document.querySelector("#mic-button"),
  modeButtons: [...document.querySelectorAll(".mode-button")],
  modeDetail: document.querySelector("#mode-detail"),
  modelSelect: document.querySelector("#model-select"),
  effortSelect: document.querySelector("#effort-select"),
  analysisModeSelect: document.querySelector("#analysis-mode-select"),
  screenSelectionSelect: document.querySelector("#screen-selection-select"),
  sessionSelect: document.querySelector("#session-select"),
  newSessionButton: document.querySelector("#new-session-button"),
  ttsRateButton: document.querySelector("#tts-rate-button"),
  goalInput: document.querySelector("#goal-input"),
  modelLabel: document.querySelector("#model-label"),
  healthDot: document.querySelector("#health-dot"),
  healthLabel: document.querySelector("#health-label"),
  toast: document.querySelector("#toast"),
  pinButton: document.querySelector("#pin-button"),
  ringsButton: document.querySelector("#rings-button"),
  ringsLabel: document.querySelector("#rings-label"),
  minimizeButton: document.querySelector("#minimize-button"),
  closeButton: document.querySelector("#close-button"),
  manageModelsButton: document.querySelector("#manage-models-button"),
  modelModal: document.querySelector("#model-modal"),
  closeModelModalButton: document.querySelector("#close-model-modal"),
  modalModelList: document.querySelector("#modal-model-list"),
  addModelForm: document.querySelector("#add-model-form"),
  newModelProvider: document.querySelector("#new-model-provider"),
  newModelUpstreamSelect: document.querySelector("#new-model-upstream-select"),
  refreshUpstreamBtn: document.querySelector("#refresh-upstream-btn"),
  newModelCustomId: document.querySelector("#new-model-custom-id"),
  newModelLabel: document.querySelector("#new-model-label"),
  newModelEffort: document.querySelector("#new-model-effort"),
  addModelSubmit: document.querySelector("#add-model-submit"),
};

const assistantMessages = new Map();
let currentState = {
  mode: "on-demand",
  busy: false,
  captureReady: false,
  model: "gemini-3.8-flash-high",
  effort: "low",
  modelOptions: [],
  ttsSpeechRate: 0,
  ttsRateOptions: [],
  currentSessionId: "",
  sessions: [],
  serviceTier: "priority",
  targetDisplay: "",
  ringsVisible: true,
};
let toastTimer = null;
let alwaysOnTop = true;
let mediaStream = null;
let audioContext = null;
let audioSource = null;
let audioProcessor = null;
let pcmSamples = [];
let recording = false;
let playbackContext = null;
let playbackCursor = 0;
const playbackSources = new Set();

function escapeText(text) {
  const node = document.createElement("span");
  node.textContent = text;
  return node.textContent;
}

function nowLabel() {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    elements.conversation.scrollTop = elements.conversation.scrollHeight;
  });
}

function appendUserMessage(text, { pendingVoice = false } = {}) {
  const article = document.createElement("article");
  article.className = "message user-message";
  article.classList.toggle("pending-voice", pendingVoice);
  const paragraph = document.createElement("p");
  paragraph.textContent = escapeText(text);
  article.append(paragraph);
  elements.conversation.append(article);
  scrollToBottom();
  return article;
}

function appendIntroMessage() {
  const article = document.createElement("article");
  article.className = "message assistant-message intro-message";
  const heading = document.createElement("div");
  heading.className = "message-heading";
  const name = document.createElement("span");
  name.textContent = "Coach";
  const context = document.createElement("span");
  context.textContent = "只读屏幕教练";
  const paragraph = document.createElement("p");
  paragraph.textContent =
    "我不会控制鼠标、键盘或窗口。告诉我你准备做什么，或者直接分析当前屏幕。";
  heading.append(name, context);
  article.append(heading, paragraph);
  elements.conversation.append(article);
}

function createAssistantMessage(id, source, model = currentState.model) {
  const article = document.createElement("article");
  article.className = "message assistant-message";
  article.dataset.messageId = id;

  const heading = document.createElement("div");
  heading.className = "message-heading";
  const matched = (currentState.modelOptions || []).find((opt) => opt.id === model);
  const name = document.createElement("span");
  name.textContent = matched
    ? matched.label.replace(/\s*\(.*?\)$/, "")
    : model.startsWith("gemini")
      ? "Gemini"
      : model.includes("deepseek")
        ? "DeepSeek"
        : model === "gpt-6-astra"
          ? "Astra"
          : "Luna";
  const context = document.createElement("span");
  context.textContent =
    source === "follow"
      ? "跟步"
      : source === "continuous"
      ? "持续指导"
      : source === "voice"
        ? "语音"
      : source === "manual"
        ? "屏幕分析"
        : "对话";
  heading.append(name, context);

  const paragraph = document.createElement("p");
  paragraph.className = "streaming-cursor";
  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.textContent = "正在观察并思考…";
  article.append(heading, paragraph, meta);
  elements.conversation.append(article);
  assistantMessages.set(id, { article, paragraph, meta });
  scrollToBottom();
}

function appendReferences(article, references = []) {
  if (!references.length) return;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = `联网来源（${references.length}）`;
  details.append(summary);
  for (const item of references) {
    const line = document.createElement("div");
    line.textContent = `[${item.number}] ${item.title} — ${item.url}`;
    details.append(line);
  }
  article.append(details);
}

function renderConversation(messages) {
  assistantMessages.clear();
  elements.conversation.replaceChildren();
  if (!messages.length) {
    appendIntroMessage();
    return;
  }
  messages.forEach((message, index) => {
    if (message.role === "user") {
      appendUserMessage(message.text);
      return;
    }
    const id = `history-${index}`;
    createAssistantMessage(id, message.source || "chat", message.model);
    const rendered = assistantMessages.get(id);
    rendered.paragraph.classList.remove("streaming-cursor");
    rendered.paragraph.textContent = message.text;
    rendered.meta.textContent = message.createdAt
      ? `历史 · ${new Date(message.createdAt).toLocaleString("zh-CN")}`
      : "历史";
    appendReferences(rendered.article, message.references);
    assistantMessages.delete(id);
  });
  scrollToBottom();
}

function finishAssistantMessage(id, payload) {
  const message = assistantMessages.get(id);
  if (!message) return;
  message.paragraph.classList.remove("streaming-cursor");
  message.paragraph.textContent = message.paragraph.textContent.replace(
    /<\/answer>\s*$/,
    "",
  );
  const source =
    [payload.frame?.appName, payload.frame?.windowName].filter(Boolean).join(" · ") ||
    "当前屏幕";
  const metrics = payload.metrics;
  const timing = metrics?.firstTextMs != null
    ? ` · 首正文 ${(metrics.firstTextMs / 1000).toFixed(2)}s${metrics.firstTextMs > 3000 ? "（超过3秒）" : ""}${metrics.firstSentenceMs != null ? ` · 首句 ${(metrics.firstSentenceMs / 1000).toFixed(2)}s` : ""}` : "";
  const targetTiming = metrics?.targetReadyMs != null
    ? ` · 定位就绪 ${(metrics.targetReadyMs / 1000).toFixed(2)}s` : "";
  const tier = metrics?.requestedServiceTier === "priority"
    ? ` · Fast 已请求 · 上游返回 ${metrics.actualServiceTier || "未报告"}${metrics.actualServiceTier && metrics.actualServiceTier !== "priority" ? "（未确认 Fast 生效）" : ""}`
    : metrics?.actualServiceTier ? ` · 服务层 ${metrics.actualServiceTier}` : "";
  const grounding = metrics?.targetRelocation?.succeeded ? " · 圈选已按新截图重新定位"
    : metrics?.targetSuppressed ? " · 画面已变化或目标不可见，未显示旧圈"
    : metrics?.targetCount > 0
      ? currentState.ringsVisible === false ? ` · ${metrics.targetCount} 处定位，红圈开关已关闭` : ` · ${metrics.targetCount} 处圈选`
      : metrics?.targetCount === 0 ? " · 本轮没有有效定位" : "";
  message.meta.textContent = `${source} · ${nowLabel()}${timing}${targetTiming}${tier}${grounding}`;
  appendReferences(message.article, payload.references);
  assistantMessages.delete(id);
  scrollToBottom();
}

function failAssistantMessage(id, error, partial = "") {
  let message = assistantMessages.get(id);
  if (!message) {
    createAssistantMessage(id, "manual");
    message = assistantMessages.get(id);
  }
  message.article.classList.add("is-error");
  message.paragraph.classList.remove("streaming-cursor");
  message.paragraph.textContent = partial || error;
  message.meta.textContent = partial ? `${error} · 部分建议已保留，无圈选` : error;
  assistantMessages.delete(id);
  showToast(error);
  scrollToBottom();
}

function showToast(message) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  toastTimer = setTimeout(
    () => elements.toast.classList.remove("is-visible"),
    4600,
  );
}

// One short line for the follow-mode status: which step, and what the coach waits for.
function followStatusText(follow) {
  if (!follow || !follow.enabled) return "跟步 · 准备中";
  const step = follow.step ? `第${follow.step}步 · ` : "";
  const source = follow.clickSource === "cursor" ? " · 光标模式" : "";
  const phases = {
    "need-goal": "说出或输入你的目标",
    analyzing: "分析中",
    "await-click": follow.target ? `等你点「${follow.target}」` : "等你操作",
    settling: "等页面稳定",
    "waiting-page": "等页面加载",
    done: "完成了",
  };
  return `跟步 · ${step}${phases[follow.phase] || follow.phase}${source}`;
}

function appendFollowNote(text) {
  const article = document.createElement("article");
  article.className = "message assistant-message follow-note";
  const heading = document.createElement("div");
  heading.className = "message-heading";
  const name = document.createElement("span");
  name.textContent = "Coach";
  const context = document.createElement("span");
  context.textContent = "跟步 · 本地判断，未调用模型";
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  heading.append(name, context);
  article.append(heading, paragraph);
  elements.conversation.append(article);
  scrollToBottom();
}

function updateState(patch) {
  currentState = { ...currentState, ...patch };
  const isContinuous = currentState.mode === "continuous";

  for (const button of elements.modeButtons) {
    const active = button.dataset.mode === currentState.mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }

  const isFollow = currentState.mode === "follow";
  elements.modeDetail.classList.toggle("is-follow", isFollow);
  elements.modeDetail.textContent = isFollow
    ? followStatusText(currentState.follow)
    : isContinuous
      ? "稳定变化后自动分析"
      : "只在你发问时调用";

  // The ring switch mirrors the persisted config, so a hidden ring stays hidden across
  // restarts and the button never disagrees with what is actually on screen.
  const ringsOn = currentState.ringsVisible !== false;
  elements.ringsButton.classList.toggle("is-active", ringsOn);
  elements.ringsButton.setAttribute("aria-pressed", String(ringsOn));
  elements.ringsButton.setAttribute("aria-label", ringsOn ? "隐藏红圈" : "显示红圈");
  elements.ringsLabel.textContent = ringsOn ? "红圈开" : "红圈关";
  elements.ringsButton.title = ringsOn ? "红圈已开启 · 点击隐藏" : "红圈已关闭 · 点击显示";

  const modelOptions = currentState.modelOptions || [];
  if (
    elements.modelSelect.options.length !== modelOptions.length ||
    [...elements.modelSelect.options].some(
      (opt, idx) => opt.value !== modelOptions[idx].id || opt.textContent !== modelOptions[idx].label,
    )
  ) {
    elements.modelSelect.replaceChildren(
      ...modelOptions.map((option) => new Option(option.label, option.id)),
    );
  }
  elements.modelSelect.value = currentState.model;
  const currentModel = modelOptions.find((option) => option.id === currentState.model);
  const efforts = currentModel?.efforts || [];
  if (
    elements.effortSelect.options.length !== efforts.length ||
    [...elements.effortSelect.options].some(
      (option, index) => option.value !== efforts[index],
    )
  ) {
    elements.effortSelect.replaceChildren(
      ...efforts.map((effort) => new Option(effort, effort)),
    );
  }
  elements.effortSelect.value = currentState.effort;
  elements.analysisModeSelect.value = currentState.analysisMode || "full";
  elements.screenSelectionSelect.value = currentState.screenSelection || "cursor";
  elements.analysisModeSelect.disabled = Boolean(currentState.busy || currentState.listening);
  elements.screenSelectionSelect.disabled = Boolean(currentState.busy || currentState.listening);
  const researchSummary = document.querySelector(".research-panel summary");
  researchSummary.textContent = currentState.analysisMode === "locate"
    ? "屏幕定位 · 本轮不联网" : "对话自动联网 · 可手动补充资料";
  const sessions = currentState.sessions || [];
  elements.sessionSelect.replaceChildren(
    ...sessions.map((session) => {
      const time = new Date(session.updatedAt).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      return new Option(`${session.title} · ${time}`, session.id);
    }),
  );
  elements.sessionSelect.value = currentState.currentSessionId;
  elements.modelSelect.disabled = Boolean(currentState.busy);
  elements.effortSelect.disabled = Boolean(currentState.busy);
  elements.manageModelsButton.disabled = Boolean(currentState.busy);
  elements.sessionSelect.disabled =
    Boolean(currentState.busy) || Boolean(currentState.listening);
  elements.newSessionButton.disabled =
    Boolean(currentState.busy) || Boolean(currentState.listening);
  elements.ttsRateButton.disabled = Boolean(currentState.busy);
  elements.micButton.disabled = Boolean(currentState.busy) && !recording;
  elements.sendButton.disabled = false;
  elements.sendButton.querySelector("span").textContent = currentState.busy ? "取消" : "发送";
  elements.analyzeButton.disabled = Boolean(currentState.busy);
  const selectedModel = currentState.modelOptions?.find(model => model.id === currentState.model);
  elements.modelLabel.textContent = `${currentState.model} · ${currentState.effort}${selectedModel?.provider === "sub2api" && currentState.serviceTier === "priority" ? " · Fast 请求" : ""}`;
  if (elements.modelModal && !elements.modelModal.classList.contains("is-hidden")) {
    renderModalModelList();
  }
  const currentRate = currentState.ttsRateOptions.find(
    (option) => option.value === currentState.ttsSpeechRate,
  );
  elements.ttsRateButton.textContent = `语速 ${currentRate?.label || "1.0×"}`;

  elements.healthDot.classList.toggle("is-busy", Boolean(currentState.busy));
  elements.healthDot.classList.toggle(
    "is-healthy",
    Boolean(currentState.captureReady) && !currentState.busy,
  );
  elements.healthLabel.textContent = currentState.listening
    ? "豆包正在实时转写"
    : currentState.busy
    ? "AI 正在回答"
    : currentState.captureReady
      ? isContinuous
        ? `持续观察 · ${currentState.targetDisplay || "鼠标所在屏幕"}`
        : `${currentState.screenSelection === "all" ? "全屏幕读取" : "跟随鼠标"} · ${currentState.targetDisplay || "当前屏幕"}`
      : "屏幕捕获不可用";
}

async function sendMessage() {
  if (currentState.busy) {
    await api.cancel();
    return;
  }
  const text = elements.messageInput.value.trim();
  if (!text || currentState.busy) return;
  appendUserMessage(text);
  elements.messageInput.value = "";
  resizeComposer();
  await api.ask(text);
}

function setRecording(active) {
  recording = active;
  elements.micButton.classList.toggle("is-recording", active);
  elements.micButton.setAttribute(
    "aria-label",
    active ? "停止并发送语音" : "开始说话",
  );
  elements.micButton.title = active ? "停止并发送语音" : "开始说话";
}

function downsample(input, inputRate, outputRate) {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const output = new Float32Array(Math.round(input.length / ratio));
  let inputOffset = 0;
  for (let outputOffset = 0; outputOffset < output.length; outputOffset += 1) {
    const nextInputOffset = Math.round((outputOffset + 1) * ratio);
    let total = 0;
    let count = 0;
    for (
      ;
      inputOffset < nextInputOffset && inputOffset < input.length;
      inputOffset += 1
    ) {
      total += input[inputOffset];
      count += 1;
    }
    output[outputOffset] = count ? total / count : 0;
  }
  return output;
}

function queuePcm(input) {
  const samples = downsample(input, audioContext.sampleRate, 16000);
  for (const sample of samples) {
    const value = Math.max(-1, Math.min(1, sample));
    pcmSamples.push(value < 0 ? value * 0x8000 : value * 0x7fff);
  }
  while (pcmSamples.length >= 3200) {
    const chunk = Int16Array.from(pcmSamples.splice(0, 3200));
    api.pushVoiceChunk(chunk.buffer);
  }
}

async function ensurePlaybackContext() {
  if (!playbackContext) {
    playbackContext = new AudioContext({
      sampleRate: 24000,
      latencyHint: "interactive",
    });
  }
  if (playbackContext.state === "suspended") await playbackContext.resume();
}

function resetPlayback() {
  for (const source of playbackSources) {
    try {
      source.stop();
    } catch {}
  }
  playbackSources.clear();
  playbackCursor = playbackContext?.currentTime || 0;
}

async function playPcm(audioBase64, sampleRate) {
  await ensurePlaybackContext();
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const view = new DataView(bytes.buffer);
  const frameCount = Math.floor(bytes.byteLength / 2);
  const audioBuffer = playbackContext.createBuffer(1, frameCount, sampleRate);
  const channel = audioBuffer.getChannelData(0);
  for (let index = 0; index < frameCount; index += 1) {
    channel[index] = view.getInt16(index * 2, true) / 0x8000;
  }
  const source = playbackContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(playbackContext.destination);
  source.addEventListener("ended", () => playbackSources.delete(source));
  const startAt = Math.max(playbackContext.currentTime + 0.03, playbackCursor);
  source.start(startAt);
  playbackCursor = startAt + audioBuffer.duration;
  playbackSources.add(source);
}

async function startVoice() {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 16000,
      },
    });
    await api.startVoice();
    await ensurePlaybackContext();
    audioContext = new AudioContext({ latencyHint: "interactive" });
    await audioContext.resume();
    audioSource = audioContext.createMediaStreamSource(mediaStream);
    audioProcessor = audioContext.createScriptProcessor(4096, 1, 1);
    pcmSamples = [];
    audioProcessor.onaudioprocess = (event) => {
      queuePcm(event.inputBuffer.getChannelData(0));
    };
    audioSource.connect(audioProcessor);
    audioProcessor.connect(audioContext.destination);
    appendUserMessage("正在听…", { pendingVoice: true });
    setRecording(true);
  } catch (error) {
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
    showToast(`无法使用麦克风：${error.message}`);
  }
}

async function stopVoice() {
  if (!recording) return;
  setRecording(false);
  audioProcessor.onaudioprocess = null;
  audioProcessor.disconnect();
  audioSource.disconnect();
  if (pcmSamples.length) {
    api.pushVoiceChunk(Int16Array.from(pcmSamples).buffer);
    pcmSamples = [];
  }
  mediaStream.getTracks().forEach((track) => track.stop());
  mediaStream = null;
  await audioContext.close();
  audioContext = null;
  audioSource = null;
  audioProcessor = null;
  try {
    await api.finishVoice();
  } catch (error) {
    showToast(error.message);
  }
}

async function releaseFailedRecording(message) {
  setRecording(false);
  if (audioProcessor) {
    audioProcessor.onaudioprocess = null;
    audioProcessor.disconnect();
  }
  audioSource?.disconnect();
  mediaStream?.getTracks().forEach((track) => track.stop());
  mediaStream = null;
  if (audioContext) await audioContext.close().catch(() => {});
  audioContext = null;
  audioSource = null;
  audioProcessor = null;
  pcmSamples = [];
  showToast(message);
}

function resizeComposer() {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 108)}px`;
}

elements.messageInput.addEventListener("input", resizeComposer);
elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void sendMessage();
  }
});
elements.sendButton.addEventListener("click", () => void sendMessage());
elements.analyzeButton.addEventListener("click", () => {
  if (!currentState.busy) {
    void api.analyze();
  }
});
elements.micButton.addEventListener("click", () => {
  if (recording) void stopVoice();
  else if (!currentState.busy) void startVoice();
});
elements.modelSelect.addEventListener("change", () => {
  void api.setModel(elements.modelSelect.value);
});
elements.effortSelect.addEventListener("change", () => {
  void api.setEffort(elements.effortSelect.value);
});
elements.analysisModeSelect.addEventListener("change", () => {
  void api.setAnalysisMode(elements.analysisModeSelect.value).catch(error => {
    updateState(currentState);
    showToast(error.message);
  });
});
elements.screenSelectionSelect.addEventListener("change", () => {
  void api.setScreenSelection(elements.screenSelectionSelect.value).catch(error => {
    updateState(currentState);
    showToast(error.message);
  });
});
elements.ttsRateButton.addEventListener("click", () => {
  const options = currentState.ttsRateOptions;
  const index = options.findIndex(
    (option) => option.value === currentState.ttsSpeechRate,
  );
  const next = options[(index + 1) % options.length];
  void api.setTtsSpeechRate(next.value);
});
elements.newSessionButton.addEventListener("click", () => {
  void api.newSession().catch((error) => showToast(error.message));
});
elements.sessionSelect.addEventListener("change", () => {
  void api
    .loadSession(elements.sessionSelect.value)
    .catch((error) => showToast(error.message));
});

for (const button of elements.modeButtons) {
  button.addEventListener("click", () => {
    if (button.dataset.mode !== currentState.mode) {
      Promise.resolve(api.setMode(button.dataset.mode)).catch((error) =>
        showToast(String(error.message).replace(/^Error invoking remote method [^:]+: (Error: )?/, "")));
    }
  });
}

elements.goalInput.addEventListener("change", () => {
  if (elements.goalInput.value.trim()) {
    void api.setGoal(elements.goalInput.value);
  }
});

const upstreamModelsCache = new Map();
let upstreamRequestGeneration = 0;
let lastAutoModelLabel = "";

function renderModalModelList() {
  elements.modalModelList.replaceChildren();
  const models = currentState.modelOptions || [];
  if (models.length === 0) {
    const empty = document.createElement("div");
    empty.className = "modal-model-sub";
    empty.textContent = "暂无配置模型";
    elements.modalModelList.append(empty);
    return;
  }

  for (const model of models) {
    const item = document.createElement("div");
    item.className = "modal-model-item";

    const info = document.createElement("div");
    info.className = "modal-model-info";

    const title = document.createElement("div");
    title.className = "modal-model-title";
    const labelSpan = document.createElement("span");
    labelSpan.textContent = model.label;
    const badge = document.createElement("span");
    badge.className = `modal-model-badge badge-${model.provider || "sub2api"}`;
    badge.textContent = model.provider === "cpa" ? "CPA" : model.provider === "vertex" ? "Vertex" : "Sub2API";
    title.append(labelSpan, badge);

    const sub = document.createElement("div");
    sub.className = "modal-model-sub";
    sub.textContent = `${model.upstreamModel || model.id} · effort: ${model.defaultEffort || "low"}`;
    info.append(title, sub);

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "modal-model-delete-btn";
    deleteBtn.type = "button";
    deleteBtn.textContent = "删除";
    if (models.length <= 1) {
      deleteBtn.disabled = true;
      deleteBtn.title = "至少保留一个模型";
    }
    deleteBtn.addEventListener("click", async () => {
      if (deleteBtn.disabled) return;
      deleteBtn.disabled = true;
      try {
        await api.deleteModel(model.id);
        showToast(`已删除模型：${model.label}`);
        renderModalModelList();
      } catch (err) {
        showToast(`删除失败：${err.message}`);
        deleteBtn.disabled = false;
      }
    });

    item.append(info, deleteBtn);
    elements.modalModelList.append(item);
  }
}

function updateEffortOptionsForProvider(provider) {
  const effortSelect = elements.newModelEffort;
  const currentVal = effortSelect.value;
  let options = [];
  if (provider === "cpa") {
    options = ["minimal", "low", "medium", "high"];
  } else {
    options = ["none", "low", "medium", "high", "xhigh", "max"];
  }
  effortSelect.replaceChildren(
    ...options.map((opt) => new Option(opt, opt)),
  );
  if (options.includes(currentVal)) {
    effortSelect.value = currentVal;
  } else {
    effortSelect.value = options[options.length - 1];
  }
}

function syncLabelFromUpstream() {
  const selected = elements.newModelUpstreamSelect.value;
  if (!selected) return;
  if (!elements.newModelCustomId.value.trim() &&
      (!elements.newModelLabel.value.trim() || elements.newModelLabel.value === lastAutoModelLabel)) {
    elements.newModelLabel.value = selected;
    lastAutoModelLabel = selected;
  }
}

function populateUpstreamSelect(provider) {
  const select = elements.newModelUpstreamSelect;
  const catalog = upstreamModelsCache.get(provider);
  const list = catalog?.[provider] || [];
  const name = provider === "cpa" ? "CPA" : "Sub2API";
  const status = document.querySelector("#upstream-source-status");
  select.replaceChildren();
  select.disabled = !list.length;
  elements.addModelSubmit.disabled = !list.length && !elements.newModelCustomId.value.trim();
  if (!list.length) {
    const error = catalog?.errors?.[provider];
    select.append(new Option(error ? `${name}: ${error}` : `${name} 未返回模型`, ""));
    status.textContent = `${name}：${error || "返回列表为空"}；不使用其他服务或内置列表补齐。`;
    return;
  }
  const source = catalog.sources?.[provider];
  status.textContent = `${name} · ${list.length} 个模型 · ${source ? source.origin + source.path : "所选服务接口"}。仅代表服务列出，不保证实时调用成功。`;
  for (const id of list) {
    select.append(new Option(id, id));
  }
  syncLabelFromUpstream();
}

async function loadUpstreamModels(force = false) {
  const provider = elements.newModelProvider.value;
  const generation = ++upstreamRequestGeneration;
  if (upstreamModelsCache.has(provider) && !force) {
    populateUpstreamSelect(provider);
    return;
  }
  elements.newModelUpstreamSelect.replaceChildren(new Option("正在读取所选服务…", ""));
  elements.newModelUpstreamSelect.disabled = true;
  elements.addModelSubmit.disabled = true;
  document.querySelector("#upstream-source-status").textContent =
    `只向 ${provider === "cpa" ? "CPA" : "Sub2API"} 请求模型列表…`;
  elements.refreshUpstreamBtn.disabled = true;
  elements.refreshUpstreamBtn.textContent = "拉取中…";
  try {
    const catalog = await api.getUpstreamModels(provider);
    if (generation !== upstreamRequestGeneration || elements.newModelProvider.value !== provider) return;
    upstreamModelsCache.set(provider, catalog);
    populateUpstreamSelect(provider);
  } catch (err) {
    if (generation !== upstreamRequestGeneration) return;
    upstreamModelsCache.set(provider, { [provider]: [], errors: { [provider]: "读取失败，请刷新" } });
    populateUpstreamSelect(provider);
    showToast(`拉取上游模型失败：${err.message}`);
  } finally {
    if (generation === upstreamRequestGeneration) {
      elements.refreshUpstreamBtn.disabled = false;
      elements.refreshUpstreamBtn.textContent = "刷新";
    }
  }
}

function openModelModal() {
  renderModalModelList();
  elements.modelModal.classList.remove("is-hidden");
  updateEffortOptionsForProvider(elements.newModelProvider.value);
  void loadUpstreamModels(true);
}

function closeModelModal() {
  elements.modelModal.classList.add("is-hidden");
}

elements.manageModelsButton.addEventListener("click", () => {
  openModelModal();
});

elements.closeModelModalButton.addEventListener("click", () => {
  closeModelModal();
});

elements.modelModal.addEventListener("click", (e) => {
  if (e.target === elements.modelModal) {
    closeModelModal();
  }
});

elements.newModelProvider.addEventListener("change", () => {
  const provider = elements.newModelProvider.value;
  updateEffortOptionsForProvider(provider);
  elements.newModelCustomId.value = "";
  elements.newModelLabel.value = "";
  lastAutoModelLabel = "";
  void loadUpstreamModels(true);
});

elements.newModelCustomId.addEventListener("input", () => {
  elements.addModelSubmit.disabled = !elements.newModelCustomId.value.trim() &&
    !elements.newModelUpstreamSelect.value;
});

elements.newModelUpstreamSelect.addEventListener("change", () => {
  syncLabelFromUpstream();
});

elements.refreshUpstreamBtn.addEventListener("click", () => {
  void loadUpstreamModels(true);
});

elements.addModelForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const provider = elements.newModelProvider.value;
  const upstream = elements.newModelUpstreamSelect.value;
  const customId = elements.newModelCustomId.value.trim();
  const modelId = customId || upstream;
  if (!customId && !(upstreamModelsCache.get(provider)?.[provider] || []).includes(upstream)) {
    showToast("请从当前服务返回的列表中重新选择模型");
    return;
  }
  if (!modelId) {
    showToast("请选择或手动输入模型 ID");
    return;
  }
  const label = elements.newModelLabel.value.trim() || modelId;
  const defaultEffort = elements.newModelEffort.value;
  const efforts =
    provider === "cpa"
      ? ["minimal", "low", "medium", "high"]
      : defaultEffort === "none"
        ? ["none", "low", "medium", "high"]
        : ["low", "medium", "high", "xhigh", "max"];

  elements.addModelSubmit.disabled = true;
  elements.addModelSubmit.textContent = "添加中…";
  try {
    await api.addModel({
      id: modelId,
      label,
      provider,
      fromCatalog: !customId,
      upstreamModel: customId ? customId : upstream,
      efforts,
      defaultEffort,
    });
    showToast(`已添加模型：${label}`);
    elements.newModelCustomId.value = "";
    elements.newModelLabel.value = "";
    renderModalModelList();
  } catch (err) {
    showToast(`添加失败：${err.message}`);
  } finally {
    elements.addModelSubmit.disabled = false;
    elements.addModelSubmit.textContent = "添加此模型";
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && elements.modelModal && !elements.modelModal.classList.contains("is-hidden")) {
    closeModelModal();
  }
});

elements.pinButton.addEventListener("click", async () => {
  alwaysOnTop = await api.setAlwaysOnTop(!alwaysOnTop);
  elements.pinButton.classList.toggle("is-active", alwaysOnTop);
  elements.pinButton.setAttribute("aria-label", alwaysOnTop ? "取消置顶" : "窗口置顶");
});
elements.ringsButton.addEventListener("click", async () => {
  elements.ringsButton.disabled = true;
  try {
    const applied = await api.setRings(currentState.ringsVisible === false);
    updateState({ ringsVisible: applied });
    showToast(applied ? "指导红圈已开启" : "指导红圈已隐藏");
  } catch {
    showToast("红圈开关未能保存，请重试");
  } finally {
    elements.ringsButton.disabled = false;
  }
});
elements.minimizeButton.addEventListener("click", (event) => api.minimize({ x: event.screenX, y: event.screenY }));
elements.closeButton.addEventListener("click", () => api.close());

api.onEvent(({ type, payload }) => {
  if (type === "state" && "research" in payload) renderResearch(payload.research);
  if (type === "voice-error") void releaseFailedRecording(payload.message);
  if (type === "state") updateState(payload);
  if (type === "conversation-reset") renderConversation(payload.messages);
  if (type === "status" && payload.type === "error") showToast(payload.message);
  if (type === "follow-note") appendFollowNote(payload.text);
  if (type === "assistant-start") {
    createAssistantMessage(payload.id, payload.source, payload.model);
  }
  if (type === "assistant-tool") {
    const message = assistantMessages.get(payload.id);
    if (message) message.meta.textContent = payload.message;
  }
  if (type === "assistant-progress") {
    const message = assistantMessages.get(payload.id);
    if (message) {
      const stages = {
        capture: "正在截取屏幕",
        stream: payload.hasText ? "正在接收回答"
          : payload.connected ? "上游已连接，等待模型正文" : "正在等待上游响应",
        search: "正在查询公开资料",
        recapture: "正在更新屏幕截图",
        verify: "正在核对圈选位置",
        relocate: "正在重新定位控件",
      };
      message.meta.textContent = `${stages[payload.stage] || "正在处理"} · 已用时 ${Math.floor(payload.elapsedMs / 1000)} 秒`;
    }
  }
  if (type === "voice-transcript") {
    const message = [
      ...elements.conversation.querySelectorAll(".user-message.pending-voice"),
    ].at(-1);
    if (message) {
      message.querySelector("p").textContent = payload.text || "正在听…";
      if (payload.final) message.classList.remove("pending-voice");
    }
  }
  if (type === "tts-reset") resetPlayback();
  if (type === "tts-audio") {
    void playPcm(payload.audioBase64, payload.sampleRate).catch((error) =>
      showToast(`语音播放失败：${error.message}`),
    );
  }
  if (type === "assistant-delta") {
    const message = assistantMessages.get(payload.id);
    if (message) {
      message.paragraph.textContent += payload.delta;
      scrollToBottom();
    }
  }
  if (type === "assistant-end") finishAssistantMessage(payload.id, payload);
  if (type === "assistant-error") failAssistantMessage(payload.id, payload.message, payload.partial);
});

Promise.all([api.getState(), api.getConversation()]).then(
  ([state, conversation]) => {
    if (state.uiLanguage === "en") window.coachI18n?.enable();
    elements.goalInput.value = state.goal;
    updateState(state);
    renderResearch(state.research);
    renderConversation(conversation);
  },
);

function renderResearch(research) {
  const status = document.querySelector("#research-status");
  status.replaceChildren();
  if (!research) {
    status.textContent = "尚未联网查证";
    return;
  }
  status.append(document.createTextNode(`${new Date(research.fetchedAt).toLocaleTimeString()} · ${research.query}`));
  for (const item of research.sources) {
    const source = document.createElement("div");
    source.textContent = `[${item.number}] ${item.title} — ${item.url}`;
    status.append(source);
  }
}

document.querySelector("#research-button").addEventListener("click", async () => {
  const button = document.querySelector("#research-button");
  const status = document.querySelector("#research-status");
  button.disabled = true;
  status.textContent = "正在检索公开资料…";
  try {
    await api.refreshResearch(document.querySelector("#research-query").value);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
