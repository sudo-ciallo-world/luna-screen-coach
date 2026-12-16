// Opt-in live calls use generated pages only, never the user's desktop.
import { app, nativeImage } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIScreenCoachService } from "../coach-service.mjs";
import { CoachOutputParser, cropAroundCursor, frameImages } from "../coach-core.mjs";
import { syntheticButtonBounds, targetIoU } from "./latency-scoring.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "runtime", "latency-20261017");
const fixtures = path.join(root, "test", "fixtures", "latency");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "coach-latency-")));
app.disableHardwareAcceleration();
const routes = [
  { id: "baseline", provider: "cpa", upstreamModel: "gemini-3.8-flash-high" },
  { id: "same-model-sub2api", provider: "sub2api", upstreamModel: "gemini-3.8-flash-high" },
  { id: "lite35", provider: "cpa", upstreamModel: "gemini-3.5-flash-lite" },
  { id: "lite31", provider: "cpa", upstreamModel: "gemini-3.1-flash-lite" },
];

app.whenReady().then(async () => {
  try {
    const source = nativeImage.createFromPath(path.join(fixtures, "fixture-1.png"));
    if (source.isEmpty()) throw new Error("Missing generated synthetic fixture");
    const size = source.getSize();
    const expected = syntheticButtonBounds(source.toBitmap(), size.width, size.height);
    const expectedSource = `Blue button pixels in ${size.width}x${size.height} fixture-1.png`;
    if (process.argv.includes("--rescore")) {
      for (const name of fs.readdirSync(out).filter(name => name.endsWith(".json"))) {
        const file = path.join(out, name);
        const report = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!Array.isArray(report.results)) continue;
        report.originalExpected ||= report.expected;
        report.expected = expected;
        report.expectedSource = expectedSource;
        report.fixtureSource = "saved synthetic pages, resized to 2400x1350 for detail crop";
        for (const result of report.results) {
          result.bestIoU = Math.max(0, ...(result.targets || []).map(target => targetIoU(target, expected)));
          result.correct = result.status === "completed" && result.bestIoU >= 0.6;
        }
        fs.writeFileSync(file, JSON.stringify(report, null, 2));
        console.log(JSON.stringify({ file: name, expected, results: report.results.map(
          ({ id, correct, bestIoU, targetReadyMs }) => ({ id, correct, bestIoU, targetReadyMs })) }));
      }
      return;
    }
    const screens = [];
    for (let index = 0; index < 3; index++) {
      const source = nativeImage.createFromPath(path.join(fixtures, `fixture-${index + 1}.png`));
      if (source.isEmpty()) throw new Error("Missing generated synthetic fixture");
      const image = source.resize({ width: 2400, height: 1350 });
      const pixelSize = image.getSize();
      const displayBounds = { x: index * 2400, y: 0, width: 2400, height: 1350 };
      const detailRect = index === 0
        ? cropAroundCursor(pixelSize, displayBounds, { x: 740, y: 318 }) : null;
      const scale = 1440 / Math.max(pixelSize.width, pixelSize.height);
      const overview = image.resize({ width: Math.round(pixelSize.width * scale),
        height: Math.round(pixelSize.height * scale) });
      screens.push({ text: "", appName: "", windowName: "Synthetic settings",
        displayId: `fixture-${index + 1}`, displayBounds, pixelSize, detailRect,
        overviewSize: overview.getSize(), detailSize: detailRect, sample: [1, 2],
        timestamp: new Date().toISOString(),
        imageUrl: `data:image/jpeg;base64,${overview.toJPEG(88).toString("base64")}`,
        detailImageUrl: detailRect
          ? `data:image/png;base64,${image.crop(detailRect).toPNG().toString("base64")}` : null });
    }
    const cursorOnly = process.argv.includes("--cursor");
    const locate = process.argv.includes("--locate");
    const frame = { ...screens[0], screens: cursorOnly ? [screens[0]] : screens };
    const config = JSON.parse(fs.readFileSync(path.join(root, "coach.config.json"), "utf8"));
    const service = Object.create(AIScreenCoachService.prototype);
    service.config = { ...config, models: routes.map(route => ({
      ...route, efforts: ["high"], defaultEffort: "high",
    })) };
    const report = { createdAt: new Date().toISOString(), synthetic: true,
      fixtureSource: "saved synthetic pages, resized to 2400x1350 for detail crop",
      expectedSource,
      analysisMode: locate ? "locate" : "full", screenSelection: cursorOnly ? "cursor" : "all",
      effort: "high", imageCount: frameImages(frame).length, expected, results: [] };
    if (!process.argv.includes("--live")) {
      console.log("Fixtures ready; --live is required for model requests.");
      return;
    }
    const selected = process.argv.find(arg => arg.startsWith("--route="))?.slice(8);
    for (const route of routes.filter(item => !selected || item.id === selected)) {
      const started = performance.now();
      const metrics = { stage: "stream" };
      const parser = new CoachOutputParser(() => {
        if (metrics.firstTextMs == null) metrics.firstTextMs = Math.round(performance.now() - started);
      });
      const result = { ...route, effort: "high", metrics };
      console.log(JSON.stringify({ starting: route.id, model: route.upstreamModel }));
      try {
        await service.streamModel({ frame, source: "chat", history: [],
          userText: "我要关闭更新设置页里的自动更新，下一步点哪里？",
          config: { ...service.config, model: route.id, effort: "high",
            analysisMode: locate ? "locate" : "full",
            goal: "只协助操作当前合成设置页", searchDisabled: true },
          onDelta: delta => parser.push(delta), signal: AbortSignal.timeout(45000), metrics });
        Object.assign(result, parser.finish(frame));
        result.bestIoU = Math.max(0, ...result.targets.map(target => targetIoU(target, expected)));
        result.correct = !metrics.incomplete && result.bestIoU >= 0.6;
        result.targetReadyMs = Math.round(performance.now() - started);
        result.status = metrics.incomplete ? "incomplete" : "completed";
      } catch (error) {
        result.status = "error";
        result.error = /^(CPA|Sub2API) HTTP \d{3}$/.test(error.message)
          ? error.message : error.name;
      }
      metrics.totalMs = Math.round(performance.now() - started);
      report.results.push(result);
      const suffix = `${locate ? "-locate" : ""}${cursorOnly ? "-cursor" : ""}`;
      fs.writeFileSync(path.join(out, `${selected || "comparison"}${suffix}.json`),
        JSON.stringify(report, null, 2));
      console.log(JSON.stringify(result));
    }
  } finally {
    app.quit();
  }
}).catch(error => {
  console.error(error.stack);
  app.exit(1);
});
