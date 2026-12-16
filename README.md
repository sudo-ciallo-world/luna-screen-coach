# AI Screen Coach

Windows 只读屏幕教练小窗。项目现位于 `F:\work\research-build\luna-screen-coach`，通过 Electron 捕获显示器，不控制鼠标、键盘或前台窗口。

预置 CPA `gemini-3.8-flash-high / high`（2026-11-10 起因 CPA 周额度用完，综合指导临时改用 Vertex `google/gemini-3.8-flash / high`，合成页单次整轮 24.0 秒；额度恢复后可改回）、Sub2API `gpt-5.6-luna / max` 和 `deepseek-v4.1-flash / high`。启动保留用户上次选择，切换模型恢复该模型默认 effort；不会自动换模型、降低思考或重试。输出预算上限为 8192 token，以免把高思考限制在原先的 600 token 内，回答仍要求简短。

模型旁“＋”可按 CPA/Sub2API 拉取上游模型列表并添加到下拉框。列表存在不保证上游有可用账号、支持图片或支持所选 effort。列表请求并行且 10 秒超时；HTTP 失败会显示状态。

“联网资料”中输入公开软件名、版本和设置名，再点“联网查证”：复用本机 smart-search/云服务凭据入口，获取最多四份来源正文及地址。来源在当前会话内存中复用 30 分钟，不发送截图或聊天历史给搜索服务；更换话题请重新检索，重启后需重新取得资料。这是手动资料检索，不是模型自主无限上网；来源可能非官方、版本不符，提示词要求核对身份与版本并引用编号。未取得新鲜来源时不能冒充已联网查证。

## 更快地定位下一步

只想问“下一步点哪里”时，将“任务”选为 **屏幕定位**。它使用精简提示词，不自动联网；仍使用你选定的模型和 effort，保留背景目标、最近对话、多屏坐标和最多八个圈选。需要查版本、配置原理或公开文档时，改回 **综合指导**，原有联网流程不变。

“截图”可选 **鼠标所在屏** 或 **全部屏幕**。单屏减少发送的数据，但本次测试没有证实它一定更快。旧配置仍为综合指导、全部屏幕；两个选项都会保存，请求和录音中不能切换。

2026-10-17 的同一合成页、同一 Gemini high 单次对照：综合指导三屏定位就绪 29.6 秒，屏幕定位三屏 16.8 秒，单屏 20.0 秒；有效框均圈中按钮。Flash-Lite 虽只需 6.5–8.7 秒，定位未过关，因此未替换当前模型。这些是合成单样本，不包含桌面捕获与覆盖层绘制时间，不代表真实任务的稳定速度。完整结果见 [延迟优化记录](docs/latency-optimization-20261017.md)。

当前配置 `screenSelection: "all"` 读取全部显示器，并优先排列鼠标所在屏；设为 `"cursor"` 则只读取鼠标所在屏。应用只读取坐标，不移动鼠标；小窗与红圈覆盖层从截图中排除。每屏保留最长 1440 像素整屏概览，鼠标所在高分辨率屏同时发送鼠标附近最多 960×960 原生像素的 PNG 清晰局部，所有图片来自同一次捕获。需要检查小字时，可将鼠标停在附近，再使用语音提问。截图默认不保存到磁盘。

Astra 请求携带配置的 `priority`，但这不是加速保证：界面和指标显示上游实际返回的服务层，没有返回时标为未知。

## 两种模式

- **按需**（默认）：发送文字、语音或点击“分析屏幕”时调用所选模型。
- **持续指导**：开启后先分析一次；之后只有屏幕画面发生明显变化、稳定 3 秒且距离上次分析至少 15 秒时才再次调用。

聊天回答流式显示。Gemini 支持 `minimal / low / medium / high`，Astra 支持 `low / medium / high / xhigh`。请求中“发送”变为“取消”；45 秒超时后停止等待，不自动重试。取消/超时保留已显示的部分建议，但不写入完整历史或显示圈选。无效圈选不会使有效文字整轮报废。

等待时每秒更新截图、上游连接、接收正文、联网或圈选复核阶段及已用时间。它反映实际请求阶段，不预测剩余时间；上游连接成功也不代表模型已经开始输出正文。

流式响应在收到协议定义的终止事件后立即结束并释放连接：Responses 走到 `response.completed` / `response.incomplete` / `response.failed` 即停；Chat Completions 走到带 `usage` 的末块或 `[DONE]` 即停（因此在 `[DONE]` 之前收到的 token 统计不会丢）。终止 JSON 事件会先交给调用方处理，再取消响应体；`[DONE]` 本身不交给调用方，直接结束消费。上游在终止事件后不关连接也不会再拖到 45 秒超时。

当前问题和当前截图优先于背景目标。最近最多 8 条历史、4000 字符参与请求；旧目标和历史文件不会因升级被删除。每轮固定模型、目标和会话快照，避免切换期间串写。

麦克风以 200ms PCM 分片发送到豆包 ASR 2.0；转写文字与当前截图交给所选模型。语音提问、持续指导以及 Gemini 的文字/屏幕回答保留豆包 TTS 2.0 流式播报。页脚可切换语速；新请求、重新说话和取消会停止旧播报。语音凭据不可用时仍能显示文字。发送、分析和录音开始后主动释放窗口焦点。

设置区的“新会话”按钮会创建独立对话；“会话”下拉框可切换本机历史。用户文字、语音转写和 AI 回答保存在 `runtime/conversation-history.json`。

当正文提到当前屏幕上明确可见的控件时，模型会同时返回它们的位置，正文里提到的每一处（包括只需核对的字段）各圈一个框，最多 8 个；只圈当前截图里看得见的，不圈后续页面的控件。协议优先用 `<targets>[{...}]</targets>`，也接受旧的单个 `<target>{...}</target>` 与 `<targets>[]</targets>`。数组里某个框无效只跳过该框并提示，其余照常显示；全部无效或输出被截断时不显示任何圈选，文字仍保留。多屏截图里每个框必须带 `displayId`，不确定显示器就不给框。

每个圈选独立复核：按显示器各重拍一次，逐个判断它对应的显示器画面是否还在原处；被画面变化废掉的框改由**一次**模型调用批量重定位（只在所有待重定位框属于同一显示器时锁定该屏），要求 label 与原列表完全一致，回来后逐个重新复核，因此对不上或已被挡住的框不会显示。画面上多个框按显示器分组，每个显示器一个覆盖层窗口；框紧贴模型给出的控件矩形（边框内描，仅在外部加 2px 白边），不再放大或居中偏移，多个标签会自动错开。覆盖层不接收鼠标事件、不抢焦点。

按用户要求，红圈现在会一直留在屏幕上：不再有 12 秒自动消失，显示后也不再因画面变化被撤下，只有在模型给出下一步的新圈时才被整组替换。提问、等待回答期间旧圈保持可见；没有圈的回复不会撤掉上一步的红圈。只有取消请求、新建会话和切换会话才主动撤圈。代价是页面移动后旧圈可能停在失效位置，需要靠用户重新提问来更新。`suppressChangedScreenTargets` 保持关闭：有效坐标直接显示，不做上述显示前复核和重定位。

顶部“红圈开／红圈关”可切换显示，设置会保存；重新开启会恢复本次运行中最后一组有效圈选。重启后需新回答提供定位。回答页脚显示本轮有效定位数量，区分“有定位但开关关闭”和“本轮没有有效定位”。2026-10-17 修复覆盖层加载完成后仍执行旧显示回调的竞态：关闭红圈或换到新一组后，旧回调不再把过期圈选显示回来。自动窗口恢复使用不激活路径，人工唤起仍可正常获取焦点。

红圈的准确度取决于模型对控件的定位，与覆盖层坐标换算无关（换算已被合成验收和原模型坐标回放双重验证）。2026-09-16 用同一张 2811×1914 的真实网页截图做了跨模型对照：`gemini-3.8-flash-high` 在 minimal 和 high 两档都把卡片外框量到 2 像素以内，`deepseek-flash` 和 `gpt-5.6-luna`（含 low 与 medium/high）都系统性少圈左侧约 95 像素，且放大局部图并不能纠正。合成高对比度页面上所有模型都在 5 像素以内，说明偏差来自模型对小字、浅描边卡片的识别，不是通道或裁剪问题。当前配置因此改用 `gemini-3.8-flash-high / high`。

2026-09-17 修好「最小化后唤不出来」：进程活着、窗口坐标正确、Win32 可见旗标为真，屏幕上却没有面板。根因是 Windows 在恢复最小化窗口时会摘掉 `WS_EX_TOPMOST`，而 Electron 缓存的 `alwaysOnTop` 标志不跟着变，于是 `restore()`/`show()`/`focus()` 和无 level 的 `setAlwaysOnTop(true)` 全是空操作，面板回到用户正在用的窗口**后面**。只有显式 level 才能重新写入扩展样式（本机实测：恢复后 ex `0x108`→`0x100`，`setAlwaysOnTop(true)` 仍为 `0x100`，`setAlwaysOnTop(true,"normal")` 回到 `0x108`）。修复后：恢复路径、`restore` 事件、唤醒巡检都在恢复**之后**重新置顶，并尊重用户的固定开关；Shell 恢复 5/5、唤醒 3/3 均回到置顶且已绘制（`runtime/repro/nocdp-restore-test.mjs`、`runtime/repro/wake-test.mjs`）。

2026-09-12 实际 Electron 验收还发现 Windows 任务栏工作区把覆盖层从 3840×2160 压成 3840×2100，旧版按 `innerHeight` 缩放产生纵向偏移。现已改为完整显示器覆盖层，并按原始显示器坐标与内容区偏移换算；原模型坐标回放验证覆盖层与截图均为 3840×2160。证据在 `runtime/acceptance/live-overlay.json` 与对应 PNG。成功定位的 Gemini high 实测首正文 8.141 秒、整轮 8.922 秒，未达到 3 秒目标。

2026-09-12 检查：现有豆包 ASR/TTS 凭据请求均为 HTTP 403、`requested resource not granted`。客户端已修复握手/断线错误传递和麦克风清理，但需在火山侧恢复对应资源授权才能恢复语音；未自动购买资源或修改云权限。

## 跟步模式

适合“照着一个多步配置流程点下去”：点顶部 **跟步**，用文字或语音说一次目标（例如“在 DNS 里加一条 A 记录”），之后每点一步自动圈出下一步，全部做完说“完成了”。

- 只读：读取鼠标点击位置和屏幕画面，不移动鼠标、不代点、不抢焦点。说目标时看的是**鼠标所在的那块屏**，请先把鼠标放到要操作的屏上。
- 点中红圈：等页面停稳后再给下一步；页面加载中不出圈。点在圈外且页面没变：本地直接提示“这一下没点在红圈里”，不调用模型。点在圈外但页面变了：调用一次模型重新判断。
- 在输入框里打字：等打字停下再判断这一步，不按每个字调用。
- 记住目标和已完成步骤；切回“按需”或“持续指导”即关闭跟步，原行为不变（验收中关闭后新增模型调用为 0）。
- 模型连续失败 2 次就停下等待，不再自动重试；点一下或再说一句话会重新尝试。

跟步有自己的模型设置，不影响综合指导的默认模型和 effort（`coach.config.json`）：

| 字段 | 当前值 | 说明 |
| --- | --- | --- |
| `followModel` / `followEffort` | `google/gemini-3.8-flash` / `low` | Vertex 通道 |
| `followImage` | `overview` | 只发 1440 像素整屏概览；`full` 另加鼠标附近 960×960 清晰局部，Vertex 上明显更慢 |
| `followRequestTimeoutMs` | `20000` | 跟步单次请求超时 |
| `followHedgeMs` | `8000` | Vertex 请求 8 秒没结果时并行再发一份相同请求，先回来的为准 |

2026-11-10 合成 Cloudflare DNS 页实测（真实模型，每个场景样本少，只代表当天）：

- Vertex `gemini-3.8-flash` low + overview：点击→下一圈中位 8.3 秒、最差 14.7 秒（n=5），圈中 5/6。Vertex 偶发整次卡住到超时，与本地无关（同一请求重放 3.9 / >45 / 7.9 秒）；对冲请求没有救回整体变慢的情况。
- Vertex `gemini-4-argon` low + overview：两轮合计圈中 11/11（IoU 中位 0.91 / 0.886）；点击→下一圈第一轮中位 6.7 秒（n=2），补测一轮中位 11.8 秒、最差 26.0 秒（n=7），比 3.8 flash 慢；另一轮 2 次都 20 秒超时。准度略高，速度不占优，未设为默认。
- CPA `gemini-3-flash` low + full：中位 3.4 秒、最差 14.4 秒（n=24），中心命中约 85%，常见偏上/偏下一行。速度最快，但圈不够准，没有设为默认；需要时把 `followModel` 改成 `gemini-3-flash`。
- 对比：此前综合指导 `gemini-3.8-flash-high / high` 首正文 23–40 秒。

已知限制：只有一个小转圈的加载页（无大面积骨架/闪烁）在 96 像素缩略图里几乎看不出动，可能被当成已停稳，模型会回“等页面加载”，多花一次调用；不会出错圈。虚拟显示器上见过 1 次（约 11 轮中）点击后画面流没更新导致这一步等不到，原因未查清。

验收（假模型，不调用真实模型；`--runs=3` 会检查多次结果一致）：

```text
node_modules\electron\dist\electron.exe . --acceptance-screen --acceptance-follow --acceptance-display=<显示器 id> --runs=3 --user-data-dir=<临时目录>
```

加 `--acceptance-live-model --budget=<次数>` 才调用真实跟步模型，超过预算的调用在发出前就被拒绝。

## 安装与启动

首次运行：

```powershell
npm install
.\start.ps1
```

以后只需：

```powershell
.\start.ps1
```

停止：

```powershell
.\stop.ps1
```

## Raycast 唤起

把项目目录加入 Raycast 的 Script Commands 目录后，运行：

```text
打开 AI Screen Coach
```

对应脚本是 `raycast-open-ai-screen-coach.ps1`。重复运行只会显示现有小窗，不会启动第二套教练。

开始菜单快捷方式名为 `AI Screen Coach`，Raycast 的 Root Search 或 Run 可以直接检索它。

## 配置

任务目标、模型、effort、请求服务层、超时和持续模式阈值位于 `coach.config.json`。密钥不写入项目：Astra 读取现有 Codex Sub2API 配置，Gemini 与豆包语音读取已登记的 Key 文件引用。

## 指标与验收

`runtime/request-metrics.jsonl` 保存截图耗时、首正文/前12字/首句时间、总耗时、有效定位数量 `targetCount`、token、缓存、请求标识和实际服务层，不保存截图、提示词或密钥。`analysisMode` 与 `screenSelection` 记录本轮选项；`targetReadyMs` 是本轮开始到有效坐标通过处理、即将发给覆盖层的时间，无有效框时为 null，不包含覆盖层实际绘制。实际美元扣费与估算默认均为 `null`，未查到账单时绝不填成零。Astra 可按请求标识和 `luna-screen-coach/0.6.0` user-agent 与 Sub2API 账单对账；Gemini 不按费用选型。

同一文件还记录与内容无关的阶段诊断，用于区分“上游没返回”与“协议解析把文字扣下了”。超时时 `stage` 指向被卡住的阶段：capture / stream / search / recapture / verify / relocate / done。一次提问（含联网多轮）可能开多次传输，因此每个调用各自记一条 `transports[]`，字段为 `stage`、`requestBytes`（请求体字节数）、`httpMs`（发出请求到收到响应头）、`firstEventMs`（首个 SSE 事件）、`firstRawDeltaMs`（首个原始输出文字增量）、`eventCount`、`reasoningEvents`、`lastEventType`、`lastEventMs`，各调用互不覆盖。`transports[]` 内的时间都相对该次传输开始，而 `firstTextMs` 等相对整个请求开始，两者不是同一时钟，不要直接相减。圈选重新定位用独立的 `groundingMetrics`，其耗时不在主 `transports[]` 里。这些字段只含计数、类型名和时间，不含文本、截图或凭据。

2026-09-15 的两条 `deepseek-flash` 请求以 45 秒超时结束（`firstTextMs` 为空，`totalMs` 约 45 秒）。当时的记录没有请求体大小与分段耗时，因此不能据此断定原因。之后用真实服务链路做了一次同形状的合成屏幕复现：请求体 4.07 MB、收到响应头耗时 34.8 秒、首个原始增量 38.1 秒、整轮 38.1 秒完成。该次复现说明这一负载下单次请求就会贴近 45 秒上限，但不等于历史超时的确定根因；没有据此改成分段上传、压缩截图或更换协议。

首正文不等同于完整有效建议；3 秒是目标，不是当前保证。2026-09-06 的四类合成页面 Gemini high 测试，接口首正文约 3.76–11.53 秒；模式、报错和任务切换正确，小字 `O/0` 存在误认。原始记录在 `runtime/acceptance/gemini-results.json`。新增易混字符核对约束后，小字场景复测仍误认（首正文7.43秒），记录在 `runtime/acceptance/gemini-retest-small-form.json`，未覆盖失败样本。请勿仅依靠模型核对端口、密钥或易混字符；当前版本不保证准确读取这些细节。

```text
npm run check
npm test
node_modules\electron\dist\electron.exe test/electron-smoke.mjs
node_modules\electron\dist\electron.exe test/overlay-native.mjs
node_modules\electron\dist\electron.exe test/gemini-acceptance.mjs
node_modules\electron\dist\electron.exe main.mjs --acceptance-screen --acceptance-sticky-overlay
node_modules\electron\dist\electron.exe main.mjs --acceptance-screen --acceptance-all-screens
```

验收覆盖层时若用户的小窗正在运行，加 `--user-data-dir=<临时目录>` 起独立实例，否则单例锁会让验收进程直接退出。`--acceptance-sticky-overlay` 断言红圈挨过画面移动、挨过 12 秒、被下一步的新圈替换、无圈回复不撤圈、只有主动请求才撤圈。

Electron smoke 使用隔离会话与假模型，检查真实界面、流式、取消和只读截图能力，不上传桌面。Gemini 验收默认只生成合成页面截图（离屏渲染，每页打印一行 `fixture: ok`，失败时退出码非 0）；明确添加 `--live-gemini` 才调用 CPA，最多四次，可加 `--case=small-form` 只复测一项。不含任何自动 Astra 付费测试。

`overlay-native.mjs` 在最左侧显示器创建不激活的合成按钮及透明覆盖层，检查系统截图中按钮边缘确有红色像素；只保存合成窗口区域，不调用模型。`--start-hidden` 可让主应用在后台加载，之后仍可用快捷键或启动器唤起。

迁移前源码、配置、历史和快捷方式备份在 `F:\work\research-build\.luna-screen-coach-backup-20260906`。开始菜单快捷方式已更新；如曾单独登记 Raycast Script Commands 旧目录，应将该条目录更新为新项目目录，不修改 Raycast 私有数据库。
