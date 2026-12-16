# 屏幕教练源码比较与修复记录

核验日期：2026-10-17。选择条件：Windows、接自己的模型或兼容 API、在真实桌面显示红色定位框，并且实现成熟度足以抵消迁移成本。

## 决定：保留并修复现有工程

本次核验的三个候选里，没有发现值得直接替换现有工程的方案。Skilly 的实时语音结构值得参考，但其 Windows 模型通道仍需改造；另外两个项目的适配缺口更大。这是对已查候选与当前需求的判断，置信度中高。

仓库指标由 GitHub API 当次读取，保存于 `runtime/alternatives-metadata-20261017.json`。

| 候选及源码 | Stars / forks | 语言、许可证、最近推送 | 已核实的实现与缺口 | 适配成本与结论 |
|---|---:|---|---|---|
| [Skilly](https://github.com/tryskilly/skilly) | 31 / 1 | TypeScript；Windows 外壳使用 Rust/Tauri；Apache-2.0；2026-10-12 | 有 Windows 捕获、语音与透明指示层。[Windows 实时客户端](https://github.com/tryskilly/skilly/blob/main/apps/windows-shell-gui/src/realtime_client.rs) 把 WebSocket 地址固定为 OpenAI Realtime；能填自己的 OpenAI key，并不等于可接任意兼容模型。[Windows 运行验证记录](https://github.com/tryskilly/skilly/blob/main/docs/architecture/windows-runtime-validation-2026-08-13.md) 记载当次未登录、真实语音回合未验收。 | 高：需要修改模型协议、端点与工具事件适配，再验证 Windows 全链路。保留为架构参考，不迁移。 |
| [ScreenProf](https://github.com/Rhema-dev/ScreenProf) | 0 / 0 | TypeScript / Electron / React；未识别到许可证；2026-09-14 | [模型后端](https://github.com/Rhema-dev/ScreenProf/blob/main/supabase/functions/gemini-tutor/index.ts) 绑定 Supabase 与 Google Gemini Interactions，使用 high 思考，等待完整 JSON，单次超时 90 秒，并包含重试及模型回退。[Overlay](https://github.com/Rhema-dev/ScreenProf/blob/main/src/Overlay.tsx) 是普通单框绘制；未见超过本工程多屏、多目标与裁剪坐标换算的实现证据。 | 高：重做可配置模型后端、流式与多屏定位。没有可证实的延迟或成熟度优势，不迁移。 |
| [highlight-chat](https://github.com/tokaa1/highlight-chat) | 1 / 0 | TypeScript / Electron；MIT；2025-04-29 | [主进程](https://github.com/tokaa1/highlight-chat/blob/main/electron/main/index.ts) 的 `takeScreenshot()` 对非 macOS 直接报错，调用 macOS `screencapture -i`。已读设置上下文只见 API key 字段，未提供任意 base URL 与模型配置的证据。 | 高：至少需要重新实现 Windows 捕获及其交互。当前代码不适合作为现成 Windows 替代。 |

未实测这三个项目的端到端模型响应速度，也未据其演示推断比当前工程更快。LinuxDo 仅取得站外索引线索，未成功读取原帖，不据此作帖子级结论。

## 当前故障与修复

运行实例和配置文件都读到 `showRings=false`；这是本次不显示红圈的直接原因。修复后运行实例读到 `ringsVisible=true`，顶部显示“红圈开”。

- 开关使用可见文字和状态提示，保存失败也会反馈。
- 覆盖层延迟加载后核对请求代次与开关，防止旧回调重新显示已隐藏或被替换的目标。
- 回答页脚显示本轮有效定位数量，区分开关关闭和没有有效坐标。
- 等待时每秒报告截图、上游响应、接收正文、搜索或位置复核阶段与耗时。
- 渲染健康巡检使用不激活窗口的恢复路径；保留人工唤起行为。

保留当前 Gemini high、全部三屏读取和现有 CPA/Sub2API 接入。未自动重试或改用其他模型。

## 延迟判断

三个最近的完整请求：

| 请求开始时间（UTC） | 截图 | 首正文 | 总耗时 |
|---|---:|---:|---:|
| 2026-10-16 22:23:27 | 1.017 秒 | 23.729 秒 | 23.978 秒 |
| 2026-10-16 22:48:49 | 0.941 秒 | 23.037 秒 | 23.310 秒 |
| 2026-10-16 22:51:51 | 1.167 秒 | 40.677 秒 | 40.925 秒 |

以上对应本地 10 月 17 日凌晨，取自 `runtime/request-metrics.jsonl`。记录显示主要等待在上游响应与推理阶段。本轮修复改善红圈状态与等待反馈，尚无缩短该模型首正文时间的证据。

## 验收

- `npm run check`：通过。
- `npm test`：52 / 52 通过，包含异步旧圈回调、非激活恢复及等待阶段回归。
- Electron smoke：真实 renderer 的开关文字、IPC、等待提示、取消、历史、模型列表及圈选坐标检查通过；440 与 380 宽度实际渲染已检查。
- Windows 原生覆盖层：在最左屏创建不激活的合成按钮和透明圈层，系统截图检测到按钮边缘 924 个红色像素。证据为 `runtime/acceptance/native-ring-20261017.png` 和同名 JSON；仅保存合成窗口区域，模型调用数为 0。
- 新运行实例：PID 27972，会话身份相同，Gemini high、三屏读取、红圈已开启，恢复到最小化且未获取焦点。运行回执在 `runtime/repair-loaded-20261017.json`。

本轮未重新调用模型核验真实页面定位准确度，也未复测上游响应延迟。
