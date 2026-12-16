// English display layer, used only when coach.config.json has "uiLanguage": "en".
// The app keeps producing its Chinese strings; this layer rewrites what is shown
// (text nodes and title/aria-label/placeholder) so the default Chinese UI and all
// logic stay untouched. Unknown Chinese text is left as is.
(() => {
  // Whole strings first (exact match after trim).
  const exact = new Map(Object.entries({
    "正在连接屏幕": "Connecting to screen",
    "红圈开": "Rings on",
    "红圈关": "Rings off",
    "按需": "On demand",
    "持续指导": "Continuous",
    "跟步": "Follow",
    "只在你发问时调用": "Runs only when you ask",
    "稳定变化后自动分析": "Analyzes after the screen settles",
    "会话": "Session",
    "新会话": "New session",
    "模型": "Model",
    "任务": "Task",
    "综合指导": "Full guidance",
    "屏幕定位": "Locate only",
    "截图": "Capture",
    "全部屏幕": "All screens",
    "鼠标所在屏": "Screen under cursor",
    "当前目标": "Current goal",
    "对话自动联网 · 可手动补充资料": "Web lookup on · add sources manually",
    "屏幕定位 · 本轮不联网": "Locate only · no web lookup",
    "只填公开软件名、版本和设置名；不发送截图或聊天历史": "Public product, version and setting names only; no screenshots or chat are sent",
    "联网查证": "Look up",
    "尚未联网查证": "No web lookup yet",
    "正在检索公开资料…": "Searching public sources…",
    "只读屏幕教练": "Read-only screen coach",
    "我不会控制鼠标、键盘或窗口。告诉我你准备做什么，或者直接分析当前屏幕。":
      "I never control your mouse, keyboard or windows. Tell me what you want to do, or analyze the current screen.",
    "分析屏幕": "Analyze screen",
    "发送": "Send",
    "取消": "Cancel",
    "模型管理与配置": "Models and settings",
    "已配置模型": "Configured models",
    "添加新模型": "Add a model",
    "接入服务": "Service",
    "从所选服务返回的列表中选择模型": "Pick a model from the service's list",
    "刷新": "Refresh",
    "或手动输入模型 ID": "or type a model ID",
    "显示名称": "Display name",
    "默认 Effort": "Default effort",
    "添加此模型": "Add model",
    "取消置顶": "Unpin",
    "窗口置顶": "Keep on top",
    "隐藏红圈": "Hide rings",
    "显示红圈": "Show rings",
    "显示/隐藏指导红圈": "Show/hide guidance rings",
    "红圈已开启 · 点击隐藏": "Rings on · click to hide",
    "红圈已关闭 · 点击显示": "Rings off · click to show",
    "最小化": "Minimize",
    "关闭": "Close",
    "教练设置": "Coach settings",
    "指导模式": "Guidance mode",
    "说一次目标，之后每点一步自动给下一步（只读点击位置）":
      "State the goal once; after each click the next step appears (reads click positions only)",
    "对话历史": "Conversation history",
    "推理强度": "Reasoning effort",
    "管理模型 (添加/删除)": "Manage models (add/remove)",
    "管理模型": "Manage models",
    "分析任务": "Analysis task",
    "截图范围": "Capture scope",
    "当前指导目标": "Current guidance goal",
    "公开资料查询": "Public source lookup",
    "告诉 AI Coach 你准备做什么…": "Tell AI Coach what you want to do…",
    "发送给 AI Screen Coach 的消息": "Message to AI Screen Coach",
    "开始说话": "Start speaking",
    "停止并发送语音": "Stop and send voice",
    "调整豆包语速": "Speech rate",
    "点击切换豆包语速": "Click to change speech rate",
    "模型管理": "Models",
    "刷新上游模型": "Refresh upstream models",
    "留空则使用上方选中的模型 ID": "Leave empty to use the model ID above",
    "如 Luna Max": "e.g. Luna Max",
    "对话": "Chat",
    "语音": "Voice",
    "屏幕分析": "Screen analysis",
    "正在观察并思考…": "Looking and thinking…",
    "历史": "History",
    "当前屏幕": "Current screen",
    "正在听…": "Listening…",
    "豆包正在实时转写": "Transcribing",
    "AI 正在回答": "AI is answering",
    "屏幕捕获不可用": "Screen capture unavailable",
    "暂无配置模型": "No models configured",
    "删除": "Delete",
    "跟步 · 准备中": "Follow · getting ready",
    "跟步 · 本地判断，未调用模型": "Follow · checked locally, no model call",
    "这一步分析没完成；再点一次红圈或说一句话重试。": "This step could not be analyzed; click the ring again or say something to retry.",
    "教练正忙，稍后再点一次。": "The coach is busy; click again in a moment.",
    "建议已保留；圈选缺失或无效，未显示圈选": "Answer kept; no valid ring to show",
    "点这里": "Click here",
  }));

  // Phrases inside longer, generated strings (status line, metrics, notes).
  const phrases = [
    [/这一下没点在红圈里，请点「(.+?)」。/g, 'That click missed the ring. Please click "$1".'],
    [/第(\d+)步 · /g, "Step $1 · "],
    [/等你点「(.+?)」/g, 'Waiting for you to click "$1"'],
    [/「(.+?)」/g, '"$1"'],
    [/说出或输入你的目标/g, "Say or type your goal"],
    [/分析中/g, "Analyzing"],
    [/等你操作/g, "Waiting for you"],
    [/等页面稳定/g, "Waiting for the page to settle"],
    [/等页面加载/g, "Waiting for the page to load"],
    [/完成了/g, "Done"],
    [/光标模式/g, "cursor mode"],
    [/^跟步 · /g, "Follow · "],
    [/持续观察/g, "Watching"],
    [/全屏幕读取/g, "All screens"],
    [/跟随鼠标/g, "Following cursor"],
    [/鼠标所在屏幕/g, "screen under cursor"],
    [/首正文 /g, "first text "],
    [/（超过3秒）/g, " (over 3 s)"],
    [/首句 /g, "first sentence "],
    [/定位就绪 /g, "ring ready "],
    [/(\d+) 处圈选/g, "$1 ring(s)"],
    [/(\d+) 处定位，红圈开关已关闭/g, "$1 ring(s), rings switched off"],
    [/本轮没有有效定位/g, "no valid ring this turn"],
    [/圈选已按新截图重新定位/g, "rings relocated on a new capture"],
    [/画面已变化或目标不可见，未显示旧圈/g, "screen changed or target hidden, old ring not shown"],
    [/部分建议已保留，无圈选/g, "partial answer kept, no ring"],
    [/正在截取屏幕/g, "Capturing screen"],
    [/正在接收回答/g, "Receiving answer"],
    [/上游已连接，等待模型正文/g, "Connected, waiting for the model"],
    [/正在等待上游响应/g, "Waiting for the model"],
    [/正在查询公开资料/g, "Searching public sources"],
    [/正在更新屏幕截图/g, "Updating capture"],
    [/正在核对圈选位置/g, "Checking ring positions"],
    [/正在重新定位控件/g, "Relocating control"],
    [/正在处理/g, "Working"],
    [/已用时 (\d+) 秒/g, "$1 s elapsed"],
    [/语速 /g, "Rate "],
    [/全部 (\d+) 块屏幕 · 当前 /g, "All $1 screens · current "],
    [/^历史 · /g, "History · "],
    [/跟步备用/g, "follow backup"],
    [/跟步/g, "Follow"],
  ];

  const CJK = /[一-鿿]/;
  const ATTRS = ["title", "aria-label", "placeholder"];

  function translate(text) {
    if (!text || !CJK.test(text)) return text;
    const trimmed = text.trim();
    if (exact.has(trimmed)) return text.replace(trimmed, exact.get(trimmed));
    let out = text;
    for (const [pattern, replacement] of phrases) out = out.replace(pattern, replacement);
    return out;
  }

  function translateNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const next = translate(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    for (const name of ATTRS) {
      const value = node.getAttribute(name);
      const next = translate(value);
      if (value && next !== value) node.setAttribute(name, next);
    }
    if (node.tagName === "OPTION") {
      const next = translate(node.textContent);
      if (next !== node.textContent) node.textContent = next;
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) {
        const next = translate(current.nodeValue);
        if (next !== current.nodeValue) current.nodeValue = next;
      } else {
        for (const name of ATTRS) {
          const value = current.getAttribute(name);
          const next = translate(value);
          if (value && next !== value) current.setAttribute(name, next);
        }
      }
      current = walker.nextNode();
    }
  }

  let observer = null;
  window.coachI18n = {
    translate,
    enable() {
      if (observer) return;
      document.documentElement.lang = "en";
      translateNode(document.body);
      if (document.title) document.title = translate(document.title);
      observer = new MutationObserver(records => {
        for (const record of records) {
          if (record.type === "characterData") translateNode(record.target);
          else if (record.type === "attributes") translateNode(record.target);
          else record.addedNodes.forEach(translateNode);
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ATTRS });
    },
  };
})();
