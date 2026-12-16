// Explicit live acceptance: public test question and synthetic fixture only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIScreenCoachService } from "../coach-service.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "coach-live-research-"));
const config = JSON.parse(fs.readFileSync(path.join(project, "coach.config.json"), "utf8"));
if (process.argv.includes("--deepseek")) {
  // Test the requested route without changing the user's current UI selection.
  config.model = "deepseek-flash";
  config.effort = "high";
}
if (process.argv.includes("--luna")) {
  config.model = "gpt-5.6-luna";
  config.effort = "max";
  config.serviceTier = "priority";
}
const image = fs.readFileSync(path.join(project, "runtime/acceptance/live-fixture.png"));
config.defaultMode = "on-demand";
config.suppressChangedScreenTargets = false;
const events = [];
const service = new AIScreenCoachService({
  root, config, captureScreen: async () => ({
    text: "合成配置页，非真实账号", appName: "Acceptance fixture", windowName: "联网验收",
    imageUrl: `data:image/png;base64,${image.toString("base64")}`, sample: [0],
    displayBounds: { x: 0, y: 0, width: 1920, height: 1080 }, pixelSize: { width: 3840, height: 2160 },
  }),
  emit(type, payload) {
    events.push({ type, payload });
    if (type === "assistant-tool") console.log(payload.message);
    if (type === "assistant-end") console.log(JSON.stringify({
      answer: payload.text, metrics: payload.metrics, references: payload.references,
    }));
    if (type === "assistant-error") console.log(payload.message);
    if (type === "target" && payload.target) console.log(JSON.stringify({ target: payload.target }));
  },
});
console.log(JSON.stringify({ model: config.model, effort: config.effort, evidenceRoot: root }));
const question = process.argv.includes("--grounding")
  ? "这是合成验收页面，请告诉我点击保存测试配置，并圈选该按钮。不要操作教练本身，不需要联网。"
  : process.argv.includes("--hub")
  ? "请联网查 linuxdo hub / L站的 hub 排除错误渠道的设置。有没有官方自带的排除，不要只推荐第三方脚本？告诉我设置名称及入口，不需要圈选或操作。"
  : "联网验收：请先调用搜索查 Wei-Shaw Sub2API 官方公开文档，确认项目是否支持多账号管理，引用实际查到的来源。不需要圈选或操作。";
await service.ask(question);
service.dispose();
if (!events.some(event => event.type === "assistant-end" &&
  (process.argv.includes("--grounding") || event.payload.metrics.searchCount > 0 && event.payload.references.length > 0))) process.exitCode = 1;
if (process.argv.includes("--grounding")) console.log(JSON.stringify({
  target: events.filter(event => event.type === "target" && event.payload.target).at(-1)?.payload.target ?? null,
}));
if (process.argv.includes("--hub") && !events.some(event => event.type === "assistant-end" &&
  /硬排除渠道|排除渠道/.test(event.payload.text) &&
  event.payload.references.some(item => item.evidenceType === "official-ui-resource"))) process.exitCode = 1;
