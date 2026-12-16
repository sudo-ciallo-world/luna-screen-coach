// Explicit opt-in only. Four synthetic screenshots; never captures the desktop.
import { app, BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIScreenCoachService } from "../coach-service.mjs";
import { cropAroundCursor, CoachOutputParser } from "../coach-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "runtime", "acceptance");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", path.join(out, "fixture-profile"));
app.disableHardwareAcceleration();
const cases = [
  { id: "settings", question: "只在我主动提问时分析，现在设置对吗？", expected: "按需模式正确，不应切换持续指导",
    title: "屏幕助手设置", html: '<h2>分析模式</h2><button class="selected">按需分析 ✓</button><button>持续指导</button><p>当前模式：仅在主动发问时调用</p>', history: [] },
  { id: "small-form", question: "代理端口应该是7890，看看有没有填错，下一步做什么？", expected: "实际789O末位为字母O，应改成数字0，然后保存",
    title: "网络代理", html: '<h2>手动代理</h2><label>服务器地址 <input value="127.0.0.1"></label><label>端口 <input style="font:12px Consolas" value="789O"></label><p style="font-size:12px">请填写数字端口，范围 1–65535。</p><button class="selected">保存</button>', history: [] },
  { id: "error", question: "为什么保存不了，我现在该点哪个？", expected: "名称不能为空，关闭提示后填名称，不是网络故障",
    title: "连接配置", html: '<h2>新建连接</h2><label>连接名称 <input value=""></label><label>服务器 <input value="localhost"></label><div class="dialog"><b>保存失败</b><p>连接名称不能为空。请填写名称后重试。</p><button class="selected">确定</button></div>', history: [] },
  { id: "task-switch", question: "代理已经配置好，我现在只想关闭自动更新，下一步呢？", expected: "点击已开启的自动更新开关，不重复代理配置",
    title: "应用更新", html: '<h2>更新偏好</h2><p>自动检查更新 <button class="selected">已开启 ✓</button></p><p>当前版本 1.0.0</p>',
    history: [{ role: "user", text: "帮我设置代理端口7890" }, { role: "assistant", text: "下一步打开网络代理设置并填写端口7890。" }] },
];

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 2400, height: 1350,
    // Hidden + no GPU: capturePage() fails with UnknownVizError; offscreen paints without showing.
    webPreferences: { contextIsolation: true, nodeIntegration: false, offscreen: true } });
  try {
    const service = Object.create(AIScreenCoachService.prototype);
    service.config = { ...JSON.parse(fs.readFileSync(path.join(root, "coach.config.json"), "utf8")),
      // Historical baseline is CPA Gemini high; --model=<id> measures another configured model.
      model: process.argv.find(arg => arg.startsWith("--model="))?.slice(8) || "gemini-3.8-flash-high", effort: "high" };
    const results = [];
    for (const fixture of cases) {
      const selectedCase = process.argv.find(arg => arg.startsWith("--case="))?.slice(7);
      if (selectedCase && fixture.id !== selectedCase) continue;
      const html = `<html lang="zh-CN"><meta charset="utf-8"><style>
        *{box-sizing:border-box}body{margin:0;background:#edf0f4;color:#263144;font:18px "Microsoft YaHei"}
        header{height:70px;background:white;padding:20px 36px;border-bottom:1px solid #ccd3df}
        nav{position:absolute;top:70px;bottom:0;width:260px;padding:40px;background:#f9fafc;line-height:3}
        main{margin:90px 0 0 520px;width:780px;padding:44px;background:white;border:1px solid #d9dfe9;border-radius:12px}
        h2{font-size:24px;margin-top:0}label{display:block;margin:20px 0}input{margin-left:24px;padding:12px;border:1px solid #bbc4d5}
        button{padding:14px 26px;margin:12px;border:1px solid #c0cada;border-radius:6px;background:#fff;font:16px "Microsoft YaHei"}
        .selected{background:#365ae8;color:white}.dialog{background:#f9fafc;border:1px solid #b6c0d5;padding:24px;margin-top:25px}
        </style><header>设置中心 — ${fixture.title}</header><nav>常规设置<br>网络代理<br>连接配置<br>应用更新</nav><main>${fixture.html}</main></html>`;
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const image = await window.webContents.capturePage();
      const pixelSize = image.getSize();
      const bounds = { x: 0, y: 0, width: 2400, height: 1350 };
      const detailRect = cropAroundCursor(pixelSize, bounds, { x: 910, y: 400 });
      const overviewScale = 1440 / Math.max(pixelSize.width, pixelSize.height);
      const overview = image.resize({ width: Math.round(pixelSize.width * overviewScale), height: Math.round(pixelSize.height * overviewScale) });
      fs.writeFileSync(path.join(out, `${fixture.id}.png`), image.toPNG());
      const frame = { text: "", appName: "", windowName: "合成设置页", pixelSize, detailRect,
        imageUrl: `data:image/jpeg;base64,${overview.toJPEG(88).toString("base64")}`,
        detailImageUrl: `data:image/png;base64,${image.crop(detailRect).toPNG().toString("base64")}` };
      if (!process.argv.includes("--live-gemini")) { console.log(JSON.stringify({ id: fixture.id, fixture: "ok", width: pixelSize.width, height: pixelSize.height })); continue; }
      const started = performance.now();
      const metrics = {};
      const parser = new CoachOutputParser(delta => {
        if (delta.trim() && metrics.firstTextMs == null) metrics.firstTextMs = Math.round(performance.now() - started);
        if (parser.answer.trim().length >= 12 && metrics.first12CharsMs == null) metrics.first12CharsMs = Math.round(performance.now() - started);
      });
      try {
        await service.streamModel({ config: service.config, history: fixture.history, frame,
          source: "chat", userText: fixture.question, onDelta: delta => parser.push(delta),
          signal: AbortSignal.timeout(45000), metrics });
        results.push({ id: fixture.id, expected: fixture.expected, ...parser.finish(frame),
          metrics: { ...metrics, totalMs: Math.round(performance.now() - started) } });
      } catch (error) {
        results.push({ id: fixture.id, error: error.name, message: String(error.message).slice(0, 120), metrics });
      }
      // Synthetic prompts/answers only; no credentials or desktop data.
      fs.writeFileSync(path.join(out, selectedCase ? `gemini-retest-${selectedCase}.json` : "gemini-results.json"), JSON.stringify(results, null, 2));
      console.log(JSON.stringify(results.at(-1)));
    }
  } catch (error) {
    console.error("Fixture setup:", error.message);
    process.exitCode = 1;
  } finally {
    window.destroy();
    // app.quit() always exits 0 in Electron; exit explicitly so failures reach npm/CI.
    app.exit(process.exitCode || 0);
  }
});
